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

function parseSeeds(s) {
  const text = `${s.name || ""}\n${s.title || ""}`;
  const m = text.match(/\u{1F464}\s*(\d+)/u);
  return m ? Number(m[1]) : null; // null = unknown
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

  const seeds = parseSeeds(s);
  if (seeds !== null) score += Math.min(25, Math.floor(seeds / 5));
  if (seeds === 0) score -= 80; // dead torrent ? likely never loads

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

function buildConfigPrefix(debrid) {
  if (!debrid || !debrid.key || !debrid.service) return "";
  const svc = String(debrid.service).toLowerCase().trim();
  const key = encodeURIComponent(String(debrid.key).trim());
  const allowed = new Set(["realdebrid", "alldebrid", "premiumize", "debridlink", "torbox", "offcloud", "easydebrid", "putio"]);
  if (!allowed.has(svc) || !key) return "";
  return `/${svc}=${key}`;
}

async function sourceTorrentio({ type, imdbId, season, episode, debrid }) {
  const path = buildPath(type, imdbId, season, episode);
  if (!path) return [];
  const cfg = buildConfigPrefix(debrid);
  const base = `${BASE}${cfg}`;

  // BR/PT providers first (best chance dublado/dual)
  const brProviders = `${base}/providers=comando,bludv,micoleaodublado${path}`;
  // PT language filter
  const ptLang = `${base}/language=portuguese-brazil|portuguese${path}`;
  // PT language + seeders sort (more likely to actually play)
  const ptSeeded = `${base}/language=portuguese-brazil|portuguese,sort=seeders${path}`;
  // general fallback (healthy first)
  const allSeeded = `${base}/sort=seeders${path}`;
  const all = `${base}${path}`;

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
  await addFrom(ptLang, "PT-BR/PT", 120);
  await addFrom(ptSeeded, "PT-BR/PT seeded", 140);
  // global fallback only to fill gaps
  await addFrom(allSeeded, "seeded", 180);
  await addFrom(all, "", 220);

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

  // Within each bucket: alive seeded first, unknown next, dead (0 seeds) last.
  function sortBucket(arr) {
    const alive = [];
    const unknown = [];
    const dead = [];
    for (const s of sortStreams(arr)) {
      const seeds = parseSeeds(s);
      if (seeds === 0) dead.push(s);
      else if (seeds === null) unknown.push(s);
      else alive.push(s);
    }
    // unknown seeds can be stale metadata; don't let them dominate top slots
    const topUnknown = unknown.slice(0, 3);
    const restUnknown = unknown.slice(3);
    return [...alive, ...topUnknown, ...restUnknown, ...dead];
  }

  const ordered = [...sortBucket(dubbed), ...sortBucket(dualPt), ...sortBucket(ptOther), ...sortBucket(rest)];
  return ordered.slice(0, 80);
}

module.exports = { sourceTorrentio };
