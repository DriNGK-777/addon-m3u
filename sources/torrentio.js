const BASE = process.env.TORRENTIO_URL || "https://torrentio.strem.fun";

function buildPath(type, imdbId, season, episode) {
  const id = String(imdbId || "").trim();
  if (!/^tt\d+$/i.test(id)) return null;
  if (type === "series") {
    const s = Number(season);
    const e = Number(episode);
    if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
    return `/stream/series/${id}:${s}:${e}.json`;
  }
  return `/stream/movie/${id}.json`;
}

function normalize(item, sourceLabel) {
  if (!item || typeof item !== "object") return null;
  const infoHash = typeof item.infoHash === "string" && /^[a-f0-9]{40}$/i.test(item.infoHash)
    ? item.infoHash.toLowerCase()
    : null;
  const url = typeof item.url === "string" && /^https?:\/\//i.test(item.url) ? item.url : null;
  if (!infoHash && !url) return null;

  const nameRaw = typeof item.name === "string" ? item.name.trim() : "";
  const titleRaw = typeof item.title === "string" ? item.title.trim() : "";
  const name = nameRaw
    ? (nameRaw.toLowerCase().includes("torrentio") ? nameRaw : `[Torrentio]\n${nameRaw}`)
    : "[Torrentio]";

  // Keep sourceLabel out of title to avoid polluting PT detection.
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

async function fetchList(url, sourceLabel) {
  const res = await fetch(url, {
    headers: { "User-Agent": "VyraCine-Addon/2.0" },
    signal: AbortSignal.timeout(12000)
  });
  if (!res.ok) throw new Error(`Torrentio HTTP ${res.status}`);
  const data = await res.json();
  const streams = Array.isArray(data && data.streams) ? data.streams : [];
  return streams.map((s) => normalize(s, sourceLabel)).filter(Boolean);
}

function hasPtAudio(text) {
  return /dublad|\u{1F1E7}\u{1F1F7}|\u{1F1F5}\u{1F1F9}|\bpt-?br\b|ptbr|portugu[e\u00ea]s|portuguese|audio[ _.-]?portugu|legendado|nacional|brazil|brasil/iu.test(text);
}

function hasNonPtDubOnly(text) {
  // dual/multi-audio but no PT marker -> less useful for this user request
  const hasDub = /dublad|dual[ ._-]?audio|\bdual\b|multi[ ._-]?audio/i.test(text);
  return hasDub && !hasPtAudio(text);
}

function scoreStream(s) {
  const text = `${s.name || ""}\n${s.title || ""}`.toLowerCase();
  let score = 0;

  if (hasPtAudio(text)) score += 160;
  if (/dublad/.test(text)) score += 60;
  if (/dual[ ._-]?audio|\bdual\b/.test(text) && hasPtAudio(text)) score += 35;
  if (/multi[ ._-]?audio/.test(text) && hasPtAudio(text)) score += 15;
  if (hasNonPtDubOnly(text)) score -= 30; // hindi/latino dual etc. below PT

  // Resolution: prefer 1080p/720p over 4K (user complained mostly 4K)
  if (/\b(2160p|4k)\b/i.test(text)) score -= 10;
  if (/\b1080p\b/i.test(text)) score += 35;
  if (/\b720p\b/i.test(text)) score += 30;
  if (/\b480p\b/i.test(text)) score += 10;

  const seedMatch = text.match(/\u{1F464}\s*(\d+)/u);
  if (seedMatch) score += Math.min(20, Math.floor(Number(seedMatch[1]) / 10));

  return score;
}

function sortStreams(streams) {
  return streams
    .map((s, i) => ({ s, i, score: scoreStream(s) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.s);
}

function streamText(s) {
  return `${s.name || ""}\n${s.title || ""}`.toLowerCase();
}

function isPtOrDub(s) {
  const text = streamText(s);
  return hasPtAudio(text);
}

function isDubbed(s) {
  const text = streamText(s);
  return /dublad|dublado|audio[ _.-]?portugu[e\u00ea]s|portuguese[ _.-]?dub/iu.test(text);
}

function isDualPt(s) {
  const text = streamText(s);
  return hasPtAudio(text) && /dual[ ._-]?audio|\bdual\b|multi[ ._-]?audio/iu.test(text);
}

async function sourceTorrentio({ type, imdbId, season, episode }) {
  const path = buildPath(type, imdbId, season, episode);
  if (!path) return [];

  // BR/PT providers first (best chance dublado/dual)
  const brProviders = `${BASE}/providers=comando,bludv,micoleaodublado${path}`;
  // PT language filter
  const ptLang = `${BASE}/language=portuguese-brazil|portuguese${path}`;
  // general fallback
  const all = `${BASE}${path}`;

  const out = [];
  const seen = new Set();

  async function addFrom(url, label, limit) {
    try {
      const list = await fetchList(url, label);
      for (const s of list) {
        const key = s.infoHash ? `ih:${s.infoHash}:${s.fileIdx ?? ""}` : `url:${s.url}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(s);
        if (out.length >= limit) return;
      }
    } catch (err) {
      console.error(`[sources] Torrentio ${label || "ALL"} falhou: ${err.message || err}`);
    }
  }

  await addFrom(brProviders, "PT-BR/Dublado", 80);
  await addFrom(ptLang, "PT-BR/PT", 100);
  // global fallback only to fill gaps
  await addFrom(all, "", 140);

  const dubbed = [];
  const dualPt = [];
  const ptOther = [];
  const rest = [];
  for (const s of out) {
    if (isDubbed(s)) dubbed.push(s);
    else if (isDualPt(s)) dualPt.push(s);
    else if (isPtOrDub(s)) ptOther.push(s);
    else rest.push(s);
  }

  // Prefer PT dublado/dual first; then other PT; then global fallback.
  const ordered = [...sortStreams(dubbed), ...sortStreams(dualPt), ...sortStreams(ptOther), ...sortStreams(rest)];
  return ordered.slice(0, 60);
}

module.exports = { sourceTorrentio };
