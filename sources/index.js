const { sourceYts } = require("./yts");
const { sourceEztv } = require("./eztv");
const { sourceArchive } = require("./archive");
const { sourceTorrentsCsv } = require("./torrentscsv");

/**
 * Run a source with timeout and return [] on failure.
 */
async function runSource(name, fn, timeoutMs) {
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${name} timeout`)), timeoutMs);
    });
    const result = await Promise.race([Promise.resolve().then(fn), timeout]);
    return Array.isArray(result) ? result : [];
  } catch (err) {
    console.error(`[sources] ${name} falhou: ${err.message || err}`);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function normalizeStream(s) {
  if (!s || typeof s !== "object") return null;
  const hasHttp = typeof s.url === "string" && /^https?:\/\//i.test(s.url);
  const hasHash = typeof s.infoHash === "string" && /^[a-f0-9]{40}$/i.test(s.infoHash);
  if (!hasHttp && !hasHash) return null;

  const out = {
    name: String(s.name || "[Fonte]").slice(0, 120),
    title: s.title ? String(s.title).slice(0, 500) : undefined
  };
  if (hasHttp) out.url = s.url;
  if (hasHash) out.infoHash = s.infoHash.toLowerCase();
  if (s.fileIdx !== undefined && Number.isFinite(Number(s.fileIdx))) out.fileIdx = Number(s.fileIdx);
  if (s.behaviorHints && typeof s.behaviorHints === "object") out.behaviorHints = s.behaviorHints;
  if (Array.isArray(s.sources)) out.sources = s.sources;
  return out;
}

function dedupe(streams) {
  const seen = new Set();
  const out = [];
  for (const s of streams) {
    const key = s.infoHash ? `ih:${s.infoHash.toLowerCase()}` : `url:${s.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/**
 * Resolve streams from all applicable sources.
 * @param {object} opts
 * @param {"movie"|"series"} opts.type
 * @param {string} opts.imdbId
 * @param {number|null} opts.season
 * @param {number|null} opts.episode
 * @param {{name:string,year:number|null}|null} opts.meta
 * @param {boolean} opts.httpOnly
 * @returns {Promise<Array<object>>}
 */
async function resolveStreams(opts) {
  const { type, imdbId, season, episode, meta, httpOnly } = opts;
  const timeoutMs = 5000;
  const tasks = [];

  // HTTP-direct source
  tasks.push(runSource("Archive.org", () => sourceArchive({ type, imdbId, meta, season, episode }), timeoutMs));

  // Torrent sources
  if (!httpOnly) {
    if (type === "movie") {
      tasks.push(runSource("YTS", () => sourceYts({ type, imdbId }), timeoutMs));
    } else if (type === "series") {
      tasks.push(runSource("EZTV", () => sourceEztv({ type, imdbId, season, episode }), timeoutMs));
    }
    tasks.push(runSource("Torrents-CSV", () => sourceTorrentsCsv({ type, imdbId, meta, season, episode }), timeoutMs));
  }

  const results = await Promise.allSettled(tasks);
  const flat = [];
  for (const r of results) {
    if (r.status === "fulfilled" && Array.isArray(r.value)) flat.push(...r.value);
  }

  // Keep source separation order: Archive, YTS, EZTV, Torrents-CSV (already by tasks order)
  const normalized = flat.map(normalizeStream).filter(Boolean);
  const filtered = httpOnly ? normalized.filter((s) => !!s.url && !s.infoHash) : normalized;
  return dedupe(filtered);
}

module.exports = { resolveStreams };
