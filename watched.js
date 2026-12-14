const { unzlibSync, zlibSync } = require("./fflate.js");
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decode(text) {
  if (text.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) {
    throw new Error("Invalid watched history encoding.");
  }
  const bytes = [];
  for (let index = 0; index < text.length; index += 4) {
    const a = alphabet.indexOf(text[index]);
    const b = alphabet.indexOf(text[index + 1]);
    const c = alphabet.indexOf(text[index + 2]);
    const d = alphabet.indexOf(text[index + 3]);
    bytes.push((a << 2) | (b >> 4));
    if (c >= 0) bytes.push(((b & 15) << 4) | (c >> 2));
    if (d >= 0) bytes.push(((c & 3) << 6) | d);
  }
  return Uint8Array.from(bytes);
}

function encode(bytes) {
  let text = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const b = bytes[index + 1] || 0;
    const c = bytes[index + 2] || 0;
    text += alphabet[a >> 2] + alphabet[((a & 3) << 4) | (b >> 4)];
    text += index + 1 < bytes.length ? alphabet[((b & 15) << 2) | (c >> 6)] : "=";
    text += index + 2 < bytes.length ? alphabet[c & 63] : "=";
  }
  return text;
}

async function seriesDetails(itemId) {
  const response = await iina.http.get(
    "https://v3-cinemeta.strem.io/meta/series/" + encodeURIComponent(itemId) + ".json"
  );
  const body = response.data || JSON.parse(response.text);
  if (body.meta?.id !== itemId || !Array.isArray(body.meta.videos)) throw new Error("Series metadata unavailable.");
  return body.meta;
}

async function episodeIds(itemId) {
  const meta = await seriesDetails(itemId);
  return meta.videos.slice().sort((a, b) =>
    (a.season ?? -1) - (b.season ?? -1) ||
    (a.episode ?? -1) - (b.episode ?? -1) ||
    String(a.released || "").localeCompare(String(b.released || ""))
  ).map(video => video.id);
}

// Stremio stores low-bit-first episode flags, anchored to the last marked video ID.
function markEpisode(previous, ids, videoId) {
  const current = ids.indexOf(videoId);
  if (current < 0) throw new Error("The episode is missing from the catalog.");
  const bits = new Uint8Array(Math.ceil(ids.length / 8));
  if (previous) {
    const parts = previous.split(":");
    const old = unzlibSync(decode(parts.pop()));
    const count = Number(parts.pop());
    const anchor = ids.indexOf(parts.join(":"));
    if (old.some(Boolean)) {
      if (anchor < 0 || !Number.isInteger(count) || count < 1) {
        throw new Error("Could not align existing episode history.");
      }
      const offset = count - anchor - 1;
      for (let index = 0; index < ids.length; index += 1) {
        const oldIndex = index + offset;
        if (oldIndex >= 0 && (old[oldIndex >> 3] & (1 << (oldIndex & 7)))) {
          bits[index >> 3] |= 1 << (index & 7);
        }
      }
    }
  }

  bits[current >> 3] |= 1 << (current & 7);
  let last = ids.length - 1;
  while (!(bits[last >> 3] & (1 << (last & 7)))) last -= 1;
  return ids[last] + ":" + (last + 1) + ":" + encode(zlibSync(bits));
}

module.exports = { episodeIds, seriesDetails, markEpisode };
