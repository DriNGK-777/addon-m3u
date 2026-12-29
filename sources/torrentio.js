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
  const baseName = nameRaw.replace(/torrentio/ig, "").trim();
  // Nome por qualidade (pedido: separado 480p/720p)
  const qMatch = `${nameRaw}\n${titleRaw}`.match(/\b(480p|720p|1080p|2160p|4k)\b/i);
  const q = qMatch ? qMatch[1].toLowerCase().replace("2160p", "4k") : "";
  const label = sourceLabel || "VyraCine BR";
  const name = q ? `[${label}]\n${q.toUpperCase()}` : `[${label}]`;

  // Keep sourceLabel out of title to avoid polluting PT detection.
  const out = { name, title: titleRaw || undefined };
  if (url) out.url = url;
  if (infoHash) out.infoHash = infoHash;
  if (item.fileIdx !== undefined && Number.isFinite(Number(item.fileIdx))) out.fileIdx = Number(item.fileIdx);
  if (Array.isArray(item.sources)) out.sources = item.sources;
  const bh = item.behaviorHints && typeof item.behaviorHints === "object" ? { ...item.behaviorHints } : {};
  const bg = String(sourceLabel || "vyracine-br").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  if (!bh.bingeGroup) bh.bingeGroup = `vyracine-${bg}`;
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

  // Resolution: pedido do usu?rio = 480p e 720p.
  if (/\b(2160p|4k)\b/i.test(text)) score -= 160;
  if (/\b1080p\b/i.test(text)) score -= 40;
  if (/\b720p\b/i.test(text)) score += 45;
  if (/\b480p\b/i.test(text)) score += 35;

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

async function sourceTorrentio({ type, imdbId, season, episode, debrid, quality }) {
  const path = buildPath(type, imdbId, season, episode);
  if (!path) return [];
  const cfg = buildConfigPrefix(debrid);
  const base = `${BASE}${cfg}`;

  // Excluir tudo menos a qualidade pedida. (pipe = separador de config no Torrentio)
  // Para 720p: exclui 480p + HD alto + lixo. Para 480p: exclui 720p + HD alto + lixo.
  const only720 = "qualityfilter=480p,1080p,2160p,4k,brremux,hdrall,dolbyvision,dv,threed,other,scr,cam,unknown";
  const only480 = "qualityfilter=720p,1080p,2160p,4k,brremux,hdrall,dolbyvision,dv,threed,other,scr,cam,unknown";
  const want = quality === "480p" ? "480p" : "720p";
  const q = want === "480p" ? only480 : only720;
  const tag = `VyraCine ${want}`;

  // BR/PT dublado + seeders primeiro (mais chance de tocar em PT-BR)
  const brSeeded = `${base}/providers=comando,bludv,micoleaodublado|sort=seeders|${q}${path}`;
  const ptBrSeeded = `${base}/language=portuguese-brazil|sort=seeders|${q}${path}`;
  const globalSeeded = `${base}/sort=seeders|${q}${path}`;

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

  await addFrom(brSeeded, tag, 30);
  await addFrom(ptBrSeeded, tag, 70);
  await addFrom(globalSeeded, tag, 120);

  function isAllowedQuality(s) {
    const text = streamText(s);
    // pedido: s? 480p/720p.
    if (/\b(2160p|4k|uhd|1080p)\b/i.test(text)) return false;
    if (/\b(cam|hdcam|camrip|telesync|\bts\b|tc|screener|scr|dvdscr)\b/i.test(text)) return false;
    return /\b(480p|720p)\b/i.test(text);
  }

  const filteredOut = out.filter(isAllowedQuality);
  const baseList = filteredOut.length ? filteredOut : out; // fallback se filtro ficar vazio

  const dubbed = [];
  const dualPt = [];
  const ptOther = [];
  const rest = [];
  for (const s of baseList) {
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
  return ordered.slice(0, 60);
}

module.exports = { sourceTorrentio };
