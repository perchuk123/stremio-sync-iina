const { menu, standaloneWindow, utils, global, preferences, console: log } = iina;
const { api, library, session, storeToken, identify, episodeOptions, confirmedEpisode, movieOptions, confirmedMovie } = require("./stremio.js");
const { episodeIds, markEpisode } = require("./watched.js");
let accountWindowLoaded = false;
let accountBusy = false;
const queueKey = "offline-progress-v1";
const queue = new Map(JSON.parse(preferences.get(queueKey) || "[]"));
const activeFiles = new Set();
let flushing = false;
let reviewing = null;

function persistQueue() {
  preferences.set(queueKey, JSON.stringify(Array.from(queue)));
  preferences.sync();
}

function resetQueue() {
  queue.clear();
  activeFiles.clear();
  reviewing = null;
  persistQueue();
}

function showState(message) {
  standaloneWindow.postMessage("account-state", { connected: Boolean(session()), message });
}

function registerAccountMessages() {
  standaloneWindow.onMessage("ready", () => showState(""));
  standaloneWindow.onMessage("sign-in", async credentials => {
    if (accountBusy) return;
    accountBusy = true;
    try {
      const email = String(credentials.email || "").trim();
      const password = credentials.password;
      if (!email || typeof password !== "string" || !password) throw new Error();
      const result = await api("login", { email, password });
      if (!result || typeof result.authKey !== "string" || !result.authKey) throw new Error();
      if (result.authKey !== session()) resetQueue();
      storeToken(result.authKey);
      global.postMessage(null, "account-changed", null);
      showState("Connected to Stremio.");
    } catch (_) {
      showState("Could not sign in. Check your Stremio email, password, and connection.");
    } finally {
      accountBusy = false;
    }
  });
  standaloneWindow.onMessage("sign-out", () => {
    if (accountBusy) return;
    try {
      storeToken("");
      resetQueue();
      global.postMessage(null, "account-changed", null);
      showState("Signed out.");
    } catch (_) {
      showState("Could not update the macOS Keychain.");
    }
  });
}

menu.addItem(menu.item("Stremio Account…", () => {
  reviewing = null;
  if (!accountWindowLoaded) {
    standaloneWindow.loadFile("account.html");
    registerAccountMessages();
    standaloneWindow.setProperty({ title: "Stremio Watch Sync", resizable: false });
    standaloneWindow.setFrame(440, 285, null, null);
    accountWindowLoaded = true;
  }
  standaloneWindow.open();
}));
menu.addItem(menu.item("Open Copied Stream", async () => {
  try {
    const result = await utils.exec("/usr/bin/pbpaste", []);
    const url = result.stdout.trim();
    if (result.status !== 0 || !/^https?:\/\/[^\s]+$/i.test(url)) {
      utils.ask("Copy an HTTP or HTTPS stream link, then try again.");
      return;
    }
    global.createPlayerInstance({ url, enablePlugins: true });
  } catch (_) {
    utils.ask("IINA could not open the copied stream.");
  }
}));

async function writeProgress(authKey, snapshot, stillCurrent) {
  const itemId = snapshot.item._id;
  const items = await library(authKey);
  if (!stillCurrent()) return;
  const item = items.find(entry => entry._id === itemId) || snapshot.item;
  const state = item.state || {};
  const duration = Math.round(snapshot.duration * 1000);
  const position = Math.round(Math.min(snapshot.position, snapshot.duration) * 1000);
  if (!(duration > 0 && position >= 1000)) return;
  const finished = position >= duration * 0.90;
  const series = item.type === "series";
  const newerBookmark = Date.parse(state.lastWatched) > snapshot.capturedAt;
  if (newerBookmark && (!series || !finished)) return;
  if (!series && state.video_id === snapshot.videoId && state.flaggedWatched === 1 && finished) return;

  item.state = newerBookmark ? { ...state } : Object.assign({}, state, {
    video_id: snapshot.videoId, timeOffset: position, duration,
    lastWatched: new Date(snapshot.capturedAt).toISOString()
  });
  if (series) {
    if (!newerBookmark) {
      item.state.season = snapshot.season;
      item.state.episode = snapshot.episode;
      item.state.flaggedWatched = 0;
    }
    if (finished) {
      try {
        const ids = await episodeIds(itemId);
        item.state.watched = markEpisode(state.watched, ids, snapshot.videoId);
        if (!newerBookmark) item.state.timeOffset = 0;
      } catch (error) {
        if (snapshot.localKey) throw error;
        log.log("Could not safely mark the episode watched. Keeping its playback position.");
      }
    }
  } else {
    item.state.timeOffset = finished ? 0 : position;
    item.state.flaggedWatched = finished ? 1 : 0;
    item.state.timesWatched = Number(state.timesWatched || 0) + (finished ? 1 : 0);
  }
  if (!stillCurrent()) return;
  item.removed = false;
  item._mtime = new Date().toISOString();
  await api("datastorePut", { authKey, collection: "libraryItem", changes: [item] });
  log.log("Saved watch progress to Stremio.");
}

async function flushQueue() {
  const authKey = session();
  if (flushing || !authKey) return;
  flushing = true;
  try {
    for (const [key, entry] of Array.from(queue).sort((a, b) => a[1].capturedAt - b[1].capturedAt)) {
      const current = () => authKey === session() && queue.get(key) === entry;
      if (!current() || activeFiles.has(key) || reviewing?.entry === entry) continue;
      try {
        const match = entry.item ? entry : await identify(authKey, entry.titles);
        // Deferred episode progress requires an episode identity or explicit confirmation.
        if (!match || (!entry.item && match.item.type !== "series")) continue;
        if (!current()) continue;
        await writeProgress(authKey, { ...entry, ...match }, current);
        if (current()) {
          queue.delete(key);
          persistQueue();
        }
      } catch (_) {
        log.log("Stremio progress is queued for another attempt.");
      }
    }
  } finally {
    flushing = false;
  }
}

global.onMessage("local-progress", ({ key, finished, ...snapshot }) => {
  if (!session()) return;
  if (finished) activeFiles.delete(key);
  else activeFiles.add(key);
  queue.set(key, { ...snapshot, localKey: key });
  persistQueue();
  if (finished) flushQueue();
});

global.onMessage("discard-local-progress", key => {
  activeFiles.delete(key);
  if (queue.delete(key)) persistQueue();
});

global.onMessage("save-progress", snapshot => {
  if (!session() || !snapshot?.item?._id) return;
  if (snapshot.localKey) {
    activeFiles.delete(snapshot.localKey);
    queue.delete(snapshot.localKey);
  }
  queue.set(snapshot.videoId, { ...snapshot, capturedAt: Date.now() });
  persistQueue();
  flushQueue();
});

menu.addItem(menu.item("Review Offline Progress…", async () => {
  const authKey = session();
  const pending = Array.from(queue.values()).find(entry => !entry.item && !activeFiles.has(entry.localKey));
  if (!authKey || !pending) {
    utils.ask("There is no offline episode waiting for confirmation.");
    return;
  }
  const review = { entry: pending, options: [], movies: [], search: 0 };
  reviewing = review;
  accountWindowLoaded = false;
  standaloneWindow.loadFile("episode-picker.html");
  standaloneWindow.setProperty({ title: "Review Offline Progress" });
  standaloneWindow.setFrame(510, 460, null, null);
  const show = (resetMovies = false) => standaloneWindow.postMessage("choices", {
    allowMovies: true, resetMovies,
    entries: review.options.map(({ id, label }) => ({ id, label })),
    message: "Confirm the movie or episode for " + pending.titles[pending.titles.length - 1]
  });
  const close = () => {
    reviewing = null;
    standaloneWindow.close();
  };
  standaloneWindow.onMessage("ready", () => show(true));
  standaloneWindow.onMessage("skip", () => {
    if (queue.get(pending.localKey) === pending) queue.delete(pending.localKey);
    persistQueue();
    close();
  });
  standaloneWindow.onMessage("search-movies", async ({ query }) => {
    if (reviewing !== review || typeof query !== "string") return;
    const request = ++review.search;
    review.movies = [];
    try {
      const options = await movieOptions(authKey, query);
      if (reviewing !== review || request !== review.search) return;
      review.movies = options;
      standaloneWindow.postMessage("movies", { entries: options.map(({ id, label }) => ({ id, label })) });
    } catch (_) {
      if (reviewing === review && request === review.search) {
        standaloneWindow.postMessage("movies", { entries: [], error: "Could not search Stremio. Try again." });
      }
    }
  });
  standaloneWindow.onMessage("confirm", async ({ id, manual, movie, movieLink }) => {
    try {
      const match = movieLink ? await confirmedMovie(authKey, movieLink) : movie ? review.movies.find(option => option.id === id)?.match :
        manual ? await confirmedEpisode(authKey, manual) :
        review.options.find(option => option.id === id)?.match;
      if (reviewing !== review || authKey !== session()) return;
      if (!match || queue.get(pending.localKey) !== pending) throw new Error();
      queue.set(pending.localKey, { ...pending, ...match, titles: undefined });
      persistQueue();
      close();
      flushQueue();
    } catch (_) {
      if (reviewing === review) standaloneWindow.postMessage("error", "Could not verify the selection. Try again.");
    }
  });
  standaloneWindow.open();
  try { review.options = await episodeOptions(authKey, pending.titles); }
  catch (_) { /* Manual confirmation is available after reconnecting. */ }
  if (reviewing === review) show();
}));

setInterval(flushQueue, 30000);
if (queue.size) flushQueue();
