const BASE = process.env.TORRENTIO_URL || "https://torrentio.strem.fun";

function buildUrl(type, imdbId, season, episode) {
  const id = String(imdbId || "").trim();
  if (!/^tt\d+$/i.test(id)) return null;
  if (type === "series") {
    const s = Number(season);
    const e = Number(episode);
    if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
    return `${BASE}/stream/series/${id}:${s}:${e}.json`;
  }
  return `${BASE}/stream/movie/${id}.json`;
}

function normalize(item) {
  if (!item || typeof item !== "object") return null;
  const infoHash = typeof item.infoHash === "string" && /^[a-f0-9]{40}$/i.test(item.infoHash)
    ? item.infoHash.toLowerCase()
    : null;
  const url = typeof item.url === "string" && /^https?:\/\//i.test(item.url) ? item.url : null;
  if (!infoHash && !url) return null;

  const nameRaw = typeof item.name === "string" ? item.name.trim() : "";
  const titleRaw = typeof item.title === "string" ? item.title.trim() : "";
  // Keep Torrentio's rich labels, but ensure source is identifiable.
  const name = nameRaw
    ? (nameRaw.toLowerCase().includes("torrentio") ? nameRaw : `[Torrentio]\n${nameRaw}`)
    : "[Torrentio]";

  const out = { name, title: titleRaw || undefined };
  if (url) out.url = url;
  if (infoHash) out.infoHash = infoHash;
  if (item.fileIdx !== undefined && Number.isFinite(Number(item.fileIdx))) out.fileIdx = Number(item.fileIdx);
  if (Array.isArray(item.sources)) out.sources = item.sources;
  const bh = item.behaviorHints && typeof item.behaviorHints === "object" ? { ...item.behaviorHints } : {};
  if (!bh.bingeGroup) bh.bingeGroup = "vyracine-torrentio";
  out.behaviorHints = bh;
  return out;
}

async function sourceTorrentio({ type, imdbId, season, episode }) {
  const url = buildUrl(type, imdbId, season, episode);
  if (!url) return [];

  const res = await fetch(url, {
    headers: { "User-Agent": "VyraCine-Addon/2.0" },
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error(`Torrentio HTTP ${res.status}`);
  const data = await res.json();
  const streams = Array.isArray(data && data.streams) ? data.streams : [];
  return streams.map(normalize).filter(Boolean).slice(0, 40);
}

module.exports = { sourceTorrentio };
