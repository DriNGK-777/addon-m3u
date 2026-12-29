const { sourceTorrentio } = require("./torrentio");
const { sourcePeerflix } = require("./peerflix");
const { sourceMicoLeao } = require("./micoleao");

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
    const key = s.infoHash
      ? `ih:${s.infoHash.toLowerCase()}:${s.fileIdx ?? ""}`
      : `url:${s.url}`;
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
  const { type, imdbId, season, episode, httpOnly, debrid } = opts;
  const timeoutMs = 12000;
  const tasks = [];

  // 4 fontes gr?tis, separadas por nome no player (pedido: 480p/720p, PT-BR/dublado).
  // 1) VyraCine 720p  (Torrentio BR/PT seeders, s? 720p)
  tasks.push(
    runSource("VyraCine 720p", () => sourceTorrentio({ type, imdbId, season, episode, debrid, quality: "720p" }), timeoutMs)
  );
  // 2) VyraCine 480p  (Torrentio BR/PT seeders, s? 480p)
  tasks.push(
    runSource("VyraCine 480p", () => sourceTorrentio({ type, imdbId, season, episode, debrid, quality: "480p" }), timeoutMs)
  );
  // 3) VyraCine Dublado (Mico-Le?o BR dublado, P2P gr?tis)
  tasks.push(
    runSource("VyraCine Dublado", () => sourceMicoLeao({ type, imdbId, season, episode }), timeoutMs)
  );
  // 4) VyraCine Reserva (Peerflix, fallback gr?tis)
  tasks.push(
    runSource("VyraCine Reserva", () => sourcePeerflix({ type, imdbId, season, episode }), timeoutMs)
  );

  // Filtro final: s? 480p/720p (pedido do usu?rio).
  function is480_720(stream) {
    const text = `${stream?.name || ""}\n${stream?.title || ""}`.toLowerCase();
    if (/\b(2160p|4k|uhd|1080p)\b/.test(text)) return false;
    if (/\b(cam|hdcam|camrip|telesync|\bts\b|tc|screener|\bscr\b|dvdscr)\b/.test(text)) return false;
    if (/\b(480p|720p)\b/.test(text)) return true;
    // allow direct mp4/web URLs with no resolution tag
    if (stream?.url && /\.mp4(\?|$)/i.test(stream.url)) return true;
    return false;
  }

  const results = await Promise.allSettled(tasks);
  const flat = [];
  for (const r of results) {
    if (r.status === "fulfilled" && Array.isArray(r.value)) flat.push(...r.value);
  }

  const normalized = flat.map(normalizeStream).filter(Boolean);
  // Prefer 480p/720p only (user request: stable/free). Fallback if filter empties.
  const qualityFiltered = normalized.filter(is480_720);
  const baseList = qualityFiltered.length ? qualityFiltered : normalized;

  // httpOnly: prefer direct HTTP URLs. If none exist, fall back to full list
  // (torrents) instead of returning empty ? better than "nothing loads".
  if (httpOnly) {
    const httpOnlyList = baseList.filter((s) => !!s.url && !s.infoHash);
    if (httpOnlyList.length > 0) return dedupe(httpOnlyList);
    console.warn("[sources] httpOnly ativo mas sem URLs HTTP diretas; retornando lista normal como fallback");
  }
  return dedupe(baseList);
}

module.exports = { resolveStreams };
