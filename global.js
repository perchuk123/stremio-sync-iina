const { menu, standaloneWindow, utils, global, console: log } = iina;
const { api, library, session, storeToken } = require("./stremio.js");
const { episodeIds, markEpisode } = require("./watched.js");
let accountWindowLoaded = false;
let accountBusy = false;
let writes = Promise.resolve();
const latest = new Map();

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
      global.postMessage(null, "account-changed", null);
      showState("Signed out.");
    } catch (_) {
      showState("Could not update the macOS Keychain.");
    }
  });
}

menu.addItem(menu.item("Stremio Account…", () => {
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

global.onMessage("save-progress", snapshot => {
  const authKey = session();
  if (!authKey || !snapshot || !snapshot.item || !snapshot.item._id) return;
  const itemId = snapshot.item._id;
  const saveKey = snapshot.videoId;
  latest.set(saveKey, snapshot);
  writes = writes.then(async () => {
    if (latest.get(saveKey) !== snapshot) return;
    try {
      if (authKey !== session()) return;
      const items = await library(authKey);
      if (authKey !== session() || latest.get(saveKey) !== snapshot) return;
      const item = items.find(entry => entry._id === itemId) || snapshot.item;
      const state = item.state || {};
      const duration = Math.round(snapshot.duration * 1000);
      const position = Math.round(Math.min(snapshot.position, snapshot.duration) * 1000);
      if (!(duration > 0 && position >= 1000)) return;
      const finished = position >= duration * 0.90;
      const series = item.type === "series";
      if (!series && state.video_id === snapshot.videoId && state.flaggedWatched === 1 && finished) return;
      item.state = Object.assign({}, state, {
        video_id: snapshot.videoId,
        timeOffset: position,
        duration,
        lastWatched: new Date().toISOString()
      });
      if (series) {
        item.state.season = snapshot.season;
        item.state.episode = snapshot.episode;
        item.state.flaggedWatched = 0;
        if (finished) {
          try {
            const ids = await episodeIds(itemId);
            item.state.watched = markEpisode(state.watched, ids, snapshot.videoId);
            item.state.timeOffset = 0;
          } catch (_) {
            log.log("Could not safely mark the episode watched. Keeping its playback position.");
          }
        }
      } else {
        item.state.timeOffset = finished ? 0 : position;
        item.state.flaggedWatched = finished ? 1 : 0;
        item.state.timesWatched = Number(state.timesWatched || 0) + (finished ? 1 : 0);
      }
      if (authKey !== session() || latest.get(saveKey) !== snapshot) return;
      item.removed = false;
      item._mtime = item.state.lastWatched;
      await api("datastorePut", { authKey, collection: "libraryItem", changes: [item] });
      log.log("Saved watch progress to Stremio.");
    } catch (_) {
      log.log("Could not save watch progress to Stremio.");
    } finally {
      if (latest.get(saveKey) === snapshot) latest.delete(saveKey);
    }
  });
});
