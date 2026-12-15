const { core, event, mpv, global, menu, standaloneWindow, console: log } = iina;
const { identify, session, episodeFilename, episodeOptions, confirmedEpisode, streamName, movieOptions, confirmedMovie, movieIdFromStream } = require("./stremio.js");
let playing = null;
let choice = null;
let pickerLoaded = false;

function sendChoices(resetMovies = false) {
  if (!choice) return;
  standaloneWindow.postMessage("choices", {
    allowMovies: true, resetMovies,
    entries: choice.options.map(({ id, label }) => ({ id, label })),
    message: choice.loading ? "Looking up possible episodes…" :
      choice.options.length ? "Choose an episode or search for a movie." :
      "Search for the movie or enter the episode you watched."
  });
}

function closePicker() {
  choice = null;
  standaloneWindow.close();
}

async function chooseEpisode(playback) {
  if (choice?.playback === playback) {
    standaloneWindow.open();
    return;
  }
  playback.prompted = true;
  const pending = { playback, options: [], movies: [], search: 0, loading: true, confirming: false };
  choice = pending;
  if (!pickerLoaded) {
    standaloneWindow.loadFile("episode-picker.html");
    standaloneWindow.onMessage("ready", () => sendChoices(true));
    standaloneWindow.onMessage("skip", () => {
      if (choice) {
        choice.playback.skipSync = true;
        if (choice.playback.localKey) global.postMessage("discard-local-progress", choice.playback.localKey);
      }
      closePicker();
    });
    standaloneWindow.onMessage("search-movies", async ({ query }) => {
      const current = choice;
      if (!current || current.confirming || typeof query !== "string") return;
      const request = ++current.search;
      current.movies = [];
      try {
        const options = await movieOptions(current.playback.authKey, query);
        if (choice !== current || request !== current.search) return;
        current.movies = options;
        standaloneWindow.postMessage("movies", { entries: options.map(({ id, label }) => ({ id, label })) });
      } catch (_) {
        if (choice === current && request === current.search) {
          standaloneWindow.postMessage("movies", { entries: [], error: "Could not search Stremio. Try again." });
        }
      }
    });
    standaloneWindow.onMessage("confirm", async ({ id, manual, movie, movieLink }) => {
      const current = choice;
      if (!current || current.confirming) return;
      current.confirming = true;
      try {
        const match = movieLink ? await confirmedMovie(current.playback.authKey, movieLink) : movie ? current.movies.find(option => option.id === id)?.match : manual
          ? await confirmedEpisode(current.playback.authKey, manual)
          : current.options.find(option => option.id === id)?.match;
        if (current !== choice) return;
        if (!match || current.playback.authKey !== session()) {
          standaloneWindow.postMessage("error", movieLink ? "Could not verify that Stremio movie link or IMDb ID." : movie ? "Choose a movie from the search results." : "Stremio could not verify that episode. Check the title and episode number.");
          return;
        }
        current.playback.skipSync = false;
        current.playback.savedAt = null;
        if (playing === current.playback) {
          capture(current.playback);
          const hasMovieProgress = (movie || movieLink) && current.playback.position >= 5;
          setMatch(current.playback, match);
          if (hasMovieProgress) current.playback.blockSave = false;
          save(current.playback);
          update(current.playback);
        } else {
          current.playback.match = match;
          current.playback.blockSave = false;
          save(current.playback);
        }
        closePicker();
      } catch (_) {
        if (current === choice) standaloneWindow.postMessage("error", "Could not verify the selection. Try again.");
      } finally {
        current.confirming = false;
      }
    });
    standaloneWindow.setProperty({ title: "Match Stremio Playback" });
    standaloneWindow.setFrame(510, 460, null, null);
    pickerLoaded = true;
  }
  standaloneWindow.open();
  sendChoices(true);
  try {
    const path = playing === playback ? mpv.getString("path") : "";
    const hints = playback.titles || (path
      ? [mpv.getString("media-title"), mpv.getString("filename"), path, streamName(path)]
      : []);
    pending.options = await episodeOptions(playback.authKey, hints);
  } catch (_) {
    pending.options = [];
  }
  pending.loading = false;
  if (choice === pending && !pending.confirming) sendChoices();
}

menu.addItem(menu.item("Match Stremio Playback…", () => {
  if (playing) chooseEpisode(playing);
}));

function capture(playback) {
  const pos = mpv.getNumber("time-pos");
  const duration = mpv.getNumber("duration");
  if (typeof pos === "number" && pos >= 0 && duration > 0) {
    playback.position = pos;
    playback.duration = duration;
  }
}

function save(playback) {
  if (!playback || !playback.match || playback.skipSync || playback.blockSave || playback.position < 5 ||
      session() !== playback.authKey ||
      !playback.duration || playback.savedAt === Math.floor(playback.position)) return;
  playback.savedAt = Math.floor(playback.position);
  global.postMessage("save-progress", {
    item: playback.match.item,
    videoId: playback.match.videoId,
    season: playback.match.season,
    episode: playback.match.episode,
    duration: playback.duration,
    position: playback.position,
    localKey: playback.localKey
  });
}

function checkpointLocal(playback, finished = false) {
  if (!playback.localKey || playback.skipSync || playback.match || playback.position < 5 ||
      playback.duration <= 60 || session() !== playback.authKey) return;
  const position = Math.floor(playback.position);
  if (!finished && playback.localCheckpoint === position) return;
  playback.localCheckpoint = position;
  global.postMessage("local-progress", {
    key: playback.localKey, titles: playback.localTitles, position: playback.position,
    duration: playback.duration, capturedAt: Date.now(), finished
  });
}

function finish() {
  if (!playing) return;
  save(playing);
  checkpointLocal(playing, true);
  if (!playing.localKey && !playing.match && !playing.prompted && playing.position >= 8 && playing.duration > 60) {
    chooseEpisode(playing);
  }
  clearInterval(playing.timer);
  playing = null;
}

function update(playback) {
  if (playing !== playback) return;
  capture(playback);
  if (!playback.match) {
    if (mpv.getFlag("pause") || Date.now() >= playback.nextLocalSave) {
      checkpointLocal(playback);
      playback.nextLocalSave = Date.now() + 5000;
    }
    if (playback.needsChoice && !playback.prompted && playback.duration > 60 &&
        (playback.position >= 12 || (playback.position >= 1 && mpv.getFlag("pause")))) {
      chooseEpisode(playback);
    } else if (!playback.needsChoice && !playback.skipSync) {
      resolve(playback);
    }
    return;
  }

  if (playback.blockSave) {
    const offset = playback.match.offset;
    const nearOffset = playback.position >= offset - 1 && playback.position <= offset + 4;
    if (nearOffset) {
      if (playback.attempts) core.osd("Resumed from Stremio");
      playback.blockSave = false;
    } else if (Date.now() > playback.seekUntil) {
      if (!playback.seekExpired) log.log("Could not verify the Stremio resume position.");
      playback.seekExpired = true;
      // Keep the cloud bookmark when a stream cannot seek to it.
      if (playback.position >= offset) playback.blockSave = false;
    } else if (playback.duration && mpv.getFlag("seekable") &&
               playback.attempts < 3 && Date.now() >= playback.nextSeek) {
      playback.attempts += 1;
      playback.nextSeek = Date.now() + 7000;
      mpv.command("seek", [String(offset), "absolute+exact"]);
    }
  }

  if (mpv.getFlag("pause") || Date.now() >= playback.nextSave) {
    save(playback);
    playback.nextSave = Date.now() + 30000;
  }
}

function setMatch(playback, match) {
  playback.match = match;
  if (playback.localKey) global.postMessage("discard-local-progress", playback.localKey);
  const hasOffset = match.offset >= 1 && match.offset < playback.duration * 0.90;
  const withinStartup = Date.now() < playback.startedAt + 60000;
  const nearOffset = playback.position >= match.offset - 1 && playback.position <= match.offset + 4;
  playback.blockSave = hasOffset && !nearOffset && (withinStartup || playback.position < match.offset);
  playback.seekUntil = withinStartup ? Date.now() + 30000 : Date.now();
  playback.attempts = 0;
  playback.nextSeek = 0;
  playback.seekExpired = false;
}

async function resolve(playback) {
  if (playback.resolving || playback.lookups >= 3 || Date.now() < playback.nextLookup) return;
  if (playback.duration <= 60) return;
  playback.resolving = true;
  playback.lookups += 1;
  try {
    const path = mpv.getString("path");
    const movieId = movieIdFromStream(path);
    if (movieId) {
      const exact = await confirmedMovie(playback.authKey, movieId);
      if (playing !== playback) return;
      if (exact) {
        if (!playback.skipSync && !playback.match && choice?.playback !== playback) setMatch(playback, exact);
        return;
      }
    }
    const titles = [mpv.getString("media-title"), mpv.getString("filename"), path, streamName(path)];
    playback.titles = titles;
    if (!playback.episodeName && path && (!playback.filenameChecked || playback.lookups === 3)) {
      playback.episodeName = await episodeFilename(path, titles);
      playback.filenameChecked = true;
      if (playing !== playback) return;
    }
    const match = await identify(playback.authKey, [playback.episodeName, ...titles]);
    if (playing !== playback) return;
    if (!match) {
      playback.needsChoice = playback.lookups >= 3;
      return;
    }
    if (!playback.skipSync && !playback.match && choice?.playback !== playback) setMatch(playback, match);
  } catch (_) {
    if (playback.lookups >= 3 && playback.localKey) {
      playback.lookups = 0;
      playback.nextLookup = Date.now() + 30000;
    } else if (playback.lookups >= 3) {
      playback.needsChoice = true;
      log.log("Could not verify the Stremio episode automatically.");
    }
  } finally {
    playback.resolving = false;
    playback.nextLookup = Math.max(playback.nextLookup, Date.now() + 2000);
  }
}

function begin() {
  finish();
  const authKey = session();
  if (!authKey) return;
  const startedAt = Date.now();
  const path = mpv.getString("path") || "";
  const filename = mpv.getString("filename") || "";
  const local = path.startsWith("file://") || (path && !/^[a-z][a-z0-9+.-]*:/i.test(path));
  const playback = {
    authKey, startedAt, position: 0, duration: 0, nextSave: startedAt + 30000,
    attempts: 0, nextSeek: 0, lookups: 0, nextLookup: 0, nextLocalSave: startedAt,
    localKey: local ? path : null,
    localTitles: local ? [mpv.getString("media-title"), filename || path.split("/").pop()].filter(Boolean) : []
  };
  playing = playback;
  playback.timer = setInterval(() => update(playback), 500);
  update(playback);
}

event.on("mpv.start-file", finish);
event.on("mpv.file-loaded", begin);
event.on("mpv.end-file", finish);
event.on("iina.window-will-close", () => {
  if (playing) capture(playing);
  finish();
});
event.on("mpv.pause.changed", paused => {
  if (!paused || !playing) return;
  capture(playing);
  checkpointLocal(playing);
  update(playing);
});
global.onMessage("account-changed", () => {
  if (choice) closePicker();
  if (playing) {
    clearInterval(playing.timer);
    playing = null;
  }
  if (!mpv.getFlag("idle-active") && mpv.getNumber("duration") > 0) begin();
});
