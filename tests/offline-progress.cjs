const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const zlib = require("node:zlib");

const seriesId = "tt43613803";
const episodes = Array.from({ length: 12 }, (_, i) => ({
  id: seriesId + ":1:" + (i + 1), season: 1, episode: i + 1
}));
const episode7 = episodes[6].id;
const episode8 = episodes[7].id;
const tick = () => new Promise(resolve => setImmediate(resolve));
let disk = {};
let online = false;
let rejectWrite = false;
let position = 0;
let title = "Fool_Night_Season_1_EP7_1920_1080_audio_Japanese";
let cloud = {
  _id: seriesId, type: "series", name: "Fool Night",
  state: { watched: episodes[5].id + ":6:" + zlib.deflateSync(Buffer.from([63, 0])).toString("base64") }
};
let writes = 0;
let pathOverride = "";
const remake = { id: "tt0096754", name: "Always", releaseInfo: "1989" };
const earlierMovie = { id: "tt0036834", name: "Always", releaseInfo: "1944" };
const movie = { _id: remake.id, type: "movie", name: remake.name,
  state: { video_id: remake.id, timeOffset: 120000 } };
let lastMovieWrite;
let seekAttempts = 0;
let clock = Date.now();
class TestDate extends Date {
  static now() { return clock; }
}

function startIINA() {
  const prefs = structuredClone(disk);
  const handlers = {};
  const events = {};
  const menus = {};
  const messages = {};
  const timers = {};
  const web = {};
  const api = {
    core: { osd() {} },
    preferences: { get: key => prefs[key], set: (key, value) => { prefs[key] = value; },
      sync: () => { disk = structuredClone(prefs); } },
    utils: { keychainRead: () => "fixture-account" },
    http: {
      async post(url, { data }) {
        if (!online) throw new Error("Offline");
        if (url.endsWith("/datastoreGet")) return { data: { result: [structuredClone(cloud), structuredClone(movie)] } };
        assert.ok(url.endsWith("/datastorePut"));
        if (rejectWrite) throw new Error("Connection lost");
        const change = structuredClone(data.changes[0]);
        if (change.type === "movie") lastMovieWrite = change;
        else cloud = change;
        writes += 1;
        return { data: { result: {} } };
      },
      async get(url) {
        if (!online) throw new Error("Offline");
        if (url.includes("/meta/series/")) return { data: { meta: { id: seriesId, videos: episodes } } };
        return { data: { metas: url.endsWith("/search=Always.json") && url.includes("/movie/") ? [remake, earlierMovie] : [] } };
      }
    },
    event: { on: (name, fn) => { events[name] = fn; } },
    mpv: {
      getString: key => key === "path" ? (pathOverride || "/Downloads/" + title + ".mkv") : title,
      getNumber: key => key === "duration" ? 1440 : position,
      getFlag: key => key === "seekable",
      command: () => { seekAttempts += 1; }
    },
    menu: { item: (name, run) => ({ name, run }), addItem: ({ name, run }) => { menus[name] = run; } },
    standaloneWindow: {
      loadFile() {}, setFrame() {}, setProperty() {}, open() {}, close() {}, postMessage(name, value) { web[name] = value; },
      onMessage: (name, run) => { messages[name] = run; }
    },
    console: { log() {} }
  };
  function run(file, iina) {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(new URL("../" + file, "file://" + __filename), "utf8"), {
      Date: TestDate, iina, module, require: name => run(name, iina),
      setInterval: (fn, delay) => { timers[delay] = fn; return delay; },
      clearInterval: delay => { delete timers[delay]; }
    }, { filename: file });
    return module.exports;
  }
  run("global.js", { ...api, global: { onMessage: (name, fn) => { handlers[name] = fn; } } });
  run("player.js", { ...api, global: { onMessage() {}, postMessage: (name, data) => handlers[name](data) } });
  return { events, timers, menus, messages, web };
}

(async () => {
  let iina = startIINA();
  iina.events["mpv.file-loaded"]();
  await tick();
  position = 420;
  iina.events["mpv.pause.changed"](true);
  assert.match(JSON.stringify(disk), /420/);
  position = 512;
  iina.events["iina.window-will-close"]();
  await tick();
  assert.equal(writes, 0);
  assert.match(JSON.stringify(disk), /512/);

  iina = startIINA();
  await tick();
  assert.equal(writes, 0);
  online = true;
  rejectWrite = true;
  await iina.timers[30000]();
  assert.match(JSON.stringify(disk), /512/);
  rejectWrite = false;
  await iina.timers[30000]();
  assert.equal(cloud.state.video_id, episode7);
  assert.equal(cloud.state.timeOffset, 512000);
  assert.equal(cloud.state.flaggedWatched, 0);
  assert.equal(writes, 1);
  await iina.timers[30000]();
  assert.equal(writes, 1);

  online = false;
  position = 0;
  iina.events["mpv.file-loaded"]();
  await tick();
  position = 1390;
  iina.events["iina.window-will-close"]();
  await tick();
  cloud.state = { ...cloud.state, video_id: episode8, timeOffset: 230000,
    lastWatched: new Date(Date.now() + 60000).toISOString() };
  online = true;
  iina = startIINA();
  await tick();
  assert.equal(writes, 2);
  assert.equal(cloud.state.video_id, episode8);
  assert.equal(cloud.state.timeOffset, 230000);
  const bits = zlib.inflateSync(Buffer.from(cloud.state.watched.split(":").at(-1), "base64"));
  assert.deepEqual([...bits], [127, 0]);

  online = false;
  position = 0;
  title = "Fool Night";
  iina.events["mpv.file-loaded"]();
  await tick();
  position = 321;
  iina.events["iina.window-will-close"]();
  await tick();
  delete cloud.state.lastWatched;
  online = true;
  iina = startIINA();
  await tick();
  assert.equal(writes, 2);
  await iina.menus["Review Offline Progress…"]();
  await iina.messages.confirm({ manual: episode8 });
  await tick();
  assert.equal(writes, 3);
  assert.equal(cloud.state.video_id, episode8);
  assert.equal(cloud.state.timeOffset, 321000);
  assert.equal(Object.values(disk)[0], "[]");
  title = "opaque movie filename";
  pathOverride = "https://example.test/opaque";
  position = 0;
  iina = startIINA();
  iina.events["mpv.file-loaded"]();
  await tick();
  position = 384;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    clock += 3000;
    iina.timers[500]();
    await tick();
  }
  assert.equal(iina.web.choices.allowMovies, true);
  await iina.messages["search-movies"]({ query: "Always" });
  assert.deepEqual(Array.from(iina.web.movies.entries, entry => entry.label), ["Always (1989)", "Always (1944)"]);
  assert.equal(writes, 3);
  await iina.messages.confirm({ movie: true, id: "tt123456" });
  assert.equal(writes, 3);
  await iina.messages.confirm({ movie: true, id: remake.id });
  await tick();
  assert.equal(lastMovieWrite._id, remake.id);
  assert.equal(lastMovieWrite.state.timeOffset, 384000);
  assert.equal(lastMovieWrite.state.flaggedWatched, 0);
  assert.equal(seekAttempts, 0);

  position = 0;
  iina.events["mpv.file-loaded"]();
  await tick();
  position = 450;
  iina.events["iina.window-will-close"]();
  await tick();
  await iina.messages["search-movies"]({ query: "Always" });
  await iina.messages.confirm({ movie: true, id: earlierMovie.id });
  await tick();
  assert.equal(lastMovieWrite._id, earlierMovie.id);
  assert.equal(lastMovieWrite.state.timeOffset, 450000);
  position = 0;
  pathOverride = "https://example.test/opaque#stremio-id=" + remake.id;
  iina = startIINA();
  iina.events["mpv.file-loaded"]();
  await tick();
  iina.timers[500]();
  assert.equal(seekAttempts, 1, "An explicit movie ID restores its saved position");
  position = 120;
  iina.timers[500]();
  position = 245;
  iina.events["iina.window-will-close"]();
  await tick();
  assert.equal(lastMovieWrite._id, remake.id);
  assert.equal(lastMovieWrite.state.timeOffset, 245000);
  assert.equal(iina.web.choices, undefined);

  pathOverride = "https://example.test/opaque";
  iina = startIINA();
  position = 0;
  iina.events["mpv.file-loaded"]();
  await tick();
  position = 246;
  iina.menus["Match Stremio Playback…"]();
  await iina.messages.confirm({ movieLink: "https://web.stremio.com/#/detail/movie/" + remake.id });
  await tick();
  assert.equal(lastMovieWrite.state.timeOffset, 246000);
  console.log("Exact stream ID resume and pasted Stremio link save passed.");

  console.log("Movie search, remake selection, active playback save, and save after closing playback passed.");
  console.log("Offline checkpoint, restart, retry, episode completion, newer bookmark, and manual verification passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });
