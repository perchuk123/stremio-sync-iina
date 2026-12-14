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

function startIINA() {
  const prefs = structuredClone(disk);
  const handlers = {};
  const events = {};
  const menus = {};
  const messages = {};
  const timers = {};
  const api = {
    preferences: { get: key => prefs[key], set: (key, value) => { prefs[key] = value; },
      sync: () => { disk = structuredClone(prefs); } },
    utils: { keychainRead: () => "fixture-account" },
    http: {
      async post(url, { data }) {
        if (!online) throw new Error("Offline");
        if (url.endsWith("/datastoreGet")) return { data: { result: [structuredClone(cloud)] } };
        assert.ok(url.endsWith("/datastorePut"));
        if (rejectWrite) throw new Error("Connection lost");
        cloud = structuredClone(data.changes[0]);
        writes += 1;
        return { data: { result: {} } };
      },
      async get(url) {
        if (!online) throw new Error("Offline");
        if (url.includes("/meta/series/")) return { data: { meta: { id: seriesId, videos: episodes } } };
        return { data: { metas: [] } };
      }
    },
    event: { on: (name, fn) => { events[name] = fn; } },
    mpv: {
      getString: key => key === "path" ? "/Downloads/" + title + ".mkv" : title,
      getNumber: key => key === "duration" ? 1440 : position,
      getFlag: () => false
    },
    menu: { item: (name, run) => ({ name, run }), addItem: ({ name, run }) => { menus[name] = run; } },
    standaloneWindow: {
      loadFile() {}, setFrame() {}, setProperty() {}, open() {}, close() {}, postMessage() {},
      onMessage: (name, run) => { messages[name] = run; }
    },
    console: { log() {} }
  };
  function run(file, iina) {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(new URL("../" + file, "file://" + __filename), "utf8"), {
      iina, module, require: name => run(name, iina),
      setInterval: (fn, delay) => { timers[delay] = fn; return delay; },
      clearInterval: delay => { delete timers[delay]; }
    }, { filename: file });
    return module.exports;
  }
  run("global.js", { ...api, global: { onMessage: (name, fn) => { handlers[name] = fn; } } });
  run("player.js", { ...api, global: { onMessage() {}, postMessage: (name, data) => handlers[name](data) } });
  return { events, timers, menus, messages };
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
  console.log("Offline checkpoint, restart, retry, episode completion, newer bookmark, and manual verification passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });
