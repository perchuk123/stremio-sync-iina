const { http, utils } = iina;
const { seriesDetails } = require("./watched.js");
const service = "Stremio Watch Sync";
const account = "session";

function token() {
  return utils.keychainRead(service, account) || "";
}

function storeToken(value) {
  if (utils.keychainWrite(service, account, value || "signed-out") !== true) {
    throw new Error("Could not update the macOS Keychain.");
  }
}

function session() {
  const value = token();
  return value === "signed-out" ? "" : value;
}

async function api(method, data) {
  const response = await http.post("https://api.strem.io/api/" + method, {
    headers: { "Content-Type": "application/json" },
    data
  });
  const body = response.data || JSON.parse(response.text);
  if (!body || body.error != null || !("result" in body)) {
    throw new Error("Stremio rejected " + method + ".");
  }
  return body.result;
}

async function library(authKey) {
  const result = await api("datastoreGet", { authKey, collection: "libraryItem", all: true });
  if (!Array.isArray(result)) throw new Error("Unexpected Stremio library response.");
  return result;
}

function normalize(text) {
  return String(text || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function parseTitle(raw) {
  if (!raw) return null;
  let value = raw;
  if (/^https?:\/\//i.test(value)) {
    value = value.split(/[?#]/, 1)[0].split("/").pop();
  }
  try { value = decodeURIComponent(value); } catch (_) {}
  value = value.replace(/^www\.[a-z0-9.-]+\.[a-z]{2,}\s*[-–]\s*/i, "");
  value = value.replace(/^(?:\s*\[[^\]\r\n]+\]\s*[-–—]?\s*)+(?=\S)/, "");
  value = value.replace(/\.(mkv|mp4|avi|mov|m3u8|ts|webm)$/i, "").replace(/[._]/g, " ");
  const episode = value.match(/\b(?:S|Season\s+)(\d{1,2})\s*E(?:pisode\s*|P\s*|\s*)(\d{1,3})(?!\d)/i) ||
                  value.match(/\b(\d{1,2})x(\d{1,3})(?!\d)/i);
  const release = /\b(2160p|1080p|720p|4k|uhd|blu[ -]?ray|remux|web[ -]?dl|webrip|hdr\d*|hevc|x26[45])\b/i.exec(value);
  const end = episode ? episode.index : release ? release.index : value.length;
  const label = value.slice(0, end).replace(/[\s()[\]-]+$/g, "").trim();
  const dated = label.match(/^(.+?)\s+\(?(19\d{2}|20\d{2})\)?$/) ||
    (!episode && (release || /\((19\d{2}|20\d{2})\)/.test(label))
      ? label.match(/^(.+?)\s+\(?(19\d{2}|20\d{2})\)?(?=\s|$)/)
      : null);
  return {
    name: dated ? dated[1] : label,
    year: dated ? dated[2] : "",
    type: episode ? "series" : "movie",
    season: episode ? Number(episode[1]) : null,
    episode: episode ? Number(episode[2]) : null,
    id: (value.match(/\btt\d{5,}\b/) || [])[0]
  };
}

function episodeFromFilename(value) {
  return parseTitle(value)?.type === "series" ? value : null;
}

function queryFilename(url) {
  const field = /[?&]filename=([^&#]*)/i.exec(url);
  if (!field) return null;
  try { return decodeURIComponent(field[1].replace(/\+/g, " ")); }
  catch (_) { return null; }
}

async function episodeFilename(path, titles) {
  const local = titles.find(episodeFromFilename);
  if (local) return local;
  const host = /^https:\/\/([a-z0-9.-]+)(?=[:/?#]|$)/i.exec(path || "")?.[1].toLowerCase();
  if (!host || (host !== "aiostreams.elfhosted.com" && !host.endsWith(".tb-cdn.io"))) return null;
  const embedded = episodeFromFilename(queryFilename(path));
  if (embedded) return embedded;
  try {
    const response = await utils.exec("/usr/bin/curl", [
      "--disable", "--silent", "--show-error", "--fail", "--head", "--location",
      "--max-redirs", "5", "--max-time", "4", "--proto", "=https", "--proto-redir", "=https",
      "--write-out", "\n%{url_effective}", "--", path
    ]);
    if (response.status !== 0) return null;
    const lines = response.stdout.trimEnd().split(/\r?\n/);
    const finalUrl = lines.pop() || "";
    const disposition = lines.reverse().find(line => /^content-disposition:/i.test(line));
    if (disposition) {
      const encoded = /(?:^|;)\s*filename\*=utf-8'[^']*'([^;]+)/i.exec(disposition);
      const plain = /(?:^|;)\s*filename=(?:"([^"]+)"|([^;]+))/i.exec(disposition);
      let filename = plain && (plain[1] || plain[2].trim());
      if (encoded) {
        try { filename = decodeURIComponent(encoded[1].trim()); } catch (_) {}
      }
      if (episodeFromFilename(filename)) return filename;
    }
    return episodeFromFilename(queryFilename(finalUrl));
  } catch (_) {
    return null;
  }
}

function titleCandidates(names) {
  return names.map(parseTitle).filter(value => value && normalize(value.name));
}

function streamName(path) {
  const field = /[?&]name=([^&#]*)/i.exec(path || "");
  if (!field) return null;
  try { return decodeURIComponent(field[1].replace(/\+/g, " ")); }
  catch (_) { return null; }
}

function playbackMatch(item, videoId, season, episode) {
  const state = item.state || {};
  const sameVideo = item.type === "movie" || (state.video_id
    ? state.video_id === videoId
    : String(state.season) === String(season) && String(state.episode) === String(episode));
  return { item, videoId, season, episode, offset: sameVideo ? Number(state.timeOffset) / 1000 : 0 };
}

function createSeries(meta) {
  return {
    _id: meta.id, name: meta.name, type: "series", poster: meta.poster || "",
    posterShape: "poster", removed: false, temp: false,
    _ctime: new Date().toISOString(), state: {}
  };
}

function movieIdFromLink(value) {
  const input = String(value || "").trim();
  const direct = /^(tt\d+)$/i.exec(input);
  const details = /^(?:stremio:\/\/\/|https:\/\/web\.stremio\.com\/(?:#\/)?)(?:detail|details)\/movie\/(tt\d+)(?=[/?#]|$)/i.exec(input);
  return (direct || details)?.[1].toLowerCase() || null;
}

function movieIdFromStream(path) {
  const context = /#stremio-id=(tt\d+)$/i.exec(path || "");
  return /^https?:\/\//i.test(path || "") && context ? context[1].toLowerCase() : null;
}

async function confirmedMovie(authKey, value) {
  const id = movieIdFromLink(value);
  if (!id) return null;
  const items = await library(authKey);
  const saved = items.find(item => item._id === id && item.type === "movie");
  if (saved) return playbackMatch(saved, id);
  let meta;
  try {
    const response = await http.get("https://v3-cinemeta.strem.io/meta/movie/" + id + ".json");
    meta = (response.data || JSON.parse(response.text)).meta;
  } catch (_) {
    return null;
  }
  if (meta?.id !== id || meta.type !== "movie" || !meta.name) return null;
  return playbackMatch({
    _id: id, name: meta.name, type: "movie", poster: meta.poster || "", posterShape: "poster",
    removed: false, temp: false, _ctime: new Date().toISOString(), state: {}
  }, id);
}

async function identify(authKey, names) {
  const candidates = titleCandidates(names);
  candidates.sort((a, b) => Number(b.type === "series") - Number(a.type === "series"));
  if (!candidates.length) return null;
  const items = await library(authKey);
  const tried = new Set();
  const episodes = candidates.filter(candidate => candidate.type === "series");
  if (new Set(episodes.map(candidate => [candidate.season, candidate.episode].join(":"))).size > 1) {
    return null;
  }
  const verified = new Map();
  const catalogs = new Map();
  for (const candidate of candidates) {
    const { name, year, type, season, episode, id } = candidate;
    if (candidates[0].type === "series" && type !== "series") break;
    const key = JSON.stringify(candidate);
    if (tried.has(key)) continue;
    tried.add(key);

    if (type === "movie" && !year && items.some(item =>
      item.type === "series" && normalize(item.name) === normalize(name))) continue;
    const matching = items.filter(item => item.type === type && (
      id ? item._id === id : normalize(item.name) === normalize(name)
    ));
    let item = matching.length === 1 && !year ? matching[0] : null;
    if (!item) {
      try {
        const response = await http.get(
          "https://v3-cinemeta.strem.io/catalog/" + type +
          "/top/search=" + encodeURIComponent(name) + ".json"
        );
        const body = response.data || JSON.parse(response.text);
        const matches = (body.metas || []).filter(meta =>
          (id ? meta.id === id : normalize(meta.name) === normalize(name)) &&
          (!year || String(meta.releaseInfo || meta.year || "").slice(0, 4) === year)
        );
        if (matches.length === 1) {
          const meta = matches[0];
          item = items.find(entry => entry._id === meta.id) || {
            _id: meta.id, name: meta.name, type, poster: meta.poster || "",
            posterShape: "poster", removed: false, temp: false,
            _ctime: new Date().toISOString(), state: {}
          };
        }
      } catch (_) {
        // An unavailable metadata lookup does not invalidate other title candidates.
      }
    }
    if (!item) continue;
    const videoId = type === "series" ? [item._id, season, episode].join(":") : item._id;
    if (type === "movie") return playbackMatch(item, videoId, season, episode);
    if (!catalogs.has(item._id)) catalogs.set(item._id, await seriesDetails(item._id));
    if (catalogs.get(item._id).videos.some(video => video.id === videoId &&
        Number(video.season) === season && Number(video.episode) === episode)) {
      verified.set(videoId, playbackMatch(item, videoId, season, episode));
    }
  }
  return verified.size === 1 ? verified.values().next().value : null;
}

async function episodeOptions(authKey, titles) {
  const candidates = titleCandidates(titles);
  const names = [...new Set(candidates.map(candidate => normalize(candidate.name)))];
  const items = await library(authKey);
  const preferred = candidates.find(candidate => candidate.type === "series");
  const series = items.filter(item => item.type === "series" &&
    names.some(name => name === normalize(item.name))).slice(0, 4);

  if (!series.length) {
    const hint = preferred || candidates.find(candidate => /\s/.test(candidate.name));
    if (hint) {
      const response = await http.get("https://v3-cinemeta.strem.io/catalog/series/top/search=" +
        encodeURIComponent(hint.name) + ".json");
      const body = response.data || JSON.parse(response.text);
      series.push(...(body.metas || []).filter(meta => normalize(meta.name) === normalize(hint.name))
        .slice(0, 3).map(createSeries));
    }
  }

  const results = await Promise.allSettled(series.map(async item => {
    const meta = await seriesDetails(item._id);
    const anchor = preferred?.season || Number(item.state?.season) || 1;
    return meta.videos.filter(video => video.id && video.season != null && video.episode != null)
      .sort((a, b) => Math.abs(a.season - anchor) - Math.abs(b.season - anchor) ||
        a.season - b.season || a.episode - b.episode)
      .slice(0, 60).map(video => ({
        id: video.id,
        label: item.name + " S" + String(video.season).padStart(2, "0") +
          "E" + String(video.episode).padStart(2, "0") + (video.title || video.name ? " · " + (video.title || video.name) : ""),
        match: playbackMatch(item, video.id, Number(video.season), Number(video.episode))
      }));
  }));
  return results.flatMap(result => result.status === "fulfilled" ? result.value : []);
}

async function confirmedEpisode(authKey, value) {
  const explicit = /^(tt\d+):(\d+):(\d+)$/.exec(value.trim());
  if (!explicit) {
    if (parseTitle(value)?.type !== "series") return null;
    return identify(authKey, [value]);
  }
  const [, seriesId, season, episode] = explicit;
  const [items, meta] = await Promise.all([library(authKey), seriesDetails(seriesId)]);
  const video = meta.videos.find(entry => entry.id === value.trim());
  if (!video || Number(video.season) !== Number(season) || Number(video.episode) !== Number(episode)) return null;
  const item = items.find(entry => entry._id === seriesId && entry.type === "series") || createSeries(meta);
  return playbackMatch(item, video.id, Number(season), Number(episode));
}

async function movieOptions(authKey, query) {
  const term = query.trim();
  if (term.length < 2 || term.length > 160) return [];
  const [items, response] = await Promise.allSettled([
    library(authKey),
    http.get("https://v3-cinemeta.strem.io/catalog/movie/top/search=" +
      encodeURIComponent(term) + ".json")
  ]);
  if (items.status !== "fulfilled" && response.status !== "fulfilled") throw items.reason;
  const saved = items.status === "fulfilled" ? items.value : [];
  const result = response.status === "fulfilled" ? response.value : null;
  const catalog = result ? (result.data || JSON.parse(result.text)).metas || [] : [];
  const needle = normalize(term);
  const candidates = new Map();
  for (const meta of catalog) {
    if (!/^tt\d+$/.test(meta.id) || !meta.name) continue;
    const item = saved.find(entry => entry._id === meta.id && entry.type === "movie") || {
      _id: meta.id, name: meta.name, type: "movie", poster: meta.poster || "",
      posterShape: "poster", removed: false, temp: false, _ctime: new Date().toISOString(), state: {}
    };
    const year = meta.releaseInfo || meta.year;
    candidates.set(meta.id, { id: meta.id, label: year ? item.name + " (" + year + ")" : item.name,
      match: playbackMatch(item, meta.id) });
  }
  for (const item of saved) {
    if (item.type !== "movie" || candidates.has(item._id) || !needle ||
        !normalize(item.name).includes(needle)) continue;
    candidates.set(item._id, { id: item._id, label: item.name + " · Stremio library",
      match: playbackMatch(item, item._id) });
  }
  return Array.from(candidates.values()).slice(0, 30);
}

module.exports = { api, library, identify, session, storeToken, episodeFilename, episodeOptions, confirmedEpisode, streamName, movieOptions, confirmedMovie, movieIdFromStream };
