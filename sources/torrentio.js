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
  const name = q ? `[${label} P2P]\n${q.toUpperCase()}` : `[${label} P2P]`;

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
  // PT audio/dub (BR ou PT). "legendado" N?O conta como ?udio PT.
  return /dublad|\bpt-?br\b|ptbr|portugu[e\u00ea]s|audio[ _.-]?portugu[e\u00ea]s|dublagem|\bnacional\b|brazilian|\bdual\b.*\b(pt|por)\b|\b(pt|por)\b.*\bdual\b|\u{1F1E7}\u{1F1F7}|\u{1F1F5}\u{1F1F9}/iu.test(text);
}
function hasPtBrAudio(text) {
  return /dublad|\bpt-?br\b|ptbr|portugu[e\u00ea]s[ ._-]*(br|brasil)|portugues[ ._-]*do[ ._-]*brasil|dublagem|\bnacional\b|brazilian|\u{1F1E7}\u{1F1F7}/iu.test(text);
}

function isEnglishAudio(text) {
  return /\b(eng|english|ingles|ingl[e\u00ea]s)\b|\u{1F1EC}\u{1F1E7}|\u{1F1FA}\u{1F1F8}/iu.test(text);
}

function isLikelyNonPtForeign(text) {
  // strong non-PT language markers common in torrent names
  return /\b(hindi|tamil|telugu|russian|russo|french|franc[e\u00ea]s|german|alem[a\u00e3]o|italian|italiano|spanish|espanhol|castellano|latino|japanese|japon[e\u00ea]s|korean|coreano|chinese|chin[e\u00ea]s|polish|polon[e\u00ea]s|turkish|turco|arabic|[a\u00e1]rabe)\b|\u{1F1EE}\u{1F1F3}|\u{1F1F7}\u{1F1FA}|\u{1F1EB}\u{1F1F7}|\u{1F1E9}\u{1F1EA}|\u{1F1EE}\u{1F1F9}|\u{1F1EA}\u{1F1F8}|\u{1F1F2}\u{1F1FD}|\u{1F1EF}\u{1F1F5}|\u{1F1F0}\u{1F1F7}|\u{1F1E8}\u{1F1F3}|\u{1F1F5}\u{1F1F1}|\u{1F1F9}\u{1F1F7}|\u{1F1F8}\u{1F1E6}/iu.test(text);
}

function hasNonPtDubOnly(text) {
  const hasDub = /dublad|dual[ ._-]?audio|\bdual\b|multi[ ._-]?audio/i.test(text);
  return hasDub && !hasPtAudio(text);
}

function preferredAudio(stream) {
  const text = streamText(stream);
  const pt = hasPtAudio(text);
  const en = isEnglishAudio(text);
  const foreign = isLikelyNonPtForeign(text);
  if (pt) return "pt";
  // allow english when no PT; user accepted EN + PT subs option
  if (en && !foreign) return "en";
  if (!pt && !foreign) return "unknown";
  return "bad";
}

function parseSeeds(s) {
  const text = `${s.name || ""}\n${s.title || ""}`;
  const m = text.match(/\u{1F464}\s*(\d+)/u);
  return m ? Number(m[1]) : null; // null = unknown
}

function scoreStream(s) {
  const text = `${s.name || ""}\n${s.title || ""}`.toLowerCase();
  let score = 0;

  if (hasPtAudio(text)) score += 220; // PT-BR first
  if (/dublad/.test(text)) score += 80;
  if (/dual[ ._-]?audio|\bdual\b/.test(text) && hasPtAudio(text)) score += 40;
  if (/multi[ ._-]?audio/.test(text) && hasPtAudio(text)) score += 10;
  if (hasNonPtDubOnly(text)) score -= 120;

  // English fallback is allowed, but below PT-BR
  if (!hasPtAudio(text) && isEnglishAudio(text) && !isLikelyNonPtForeign(text)) score += 40;

  // Resolution: 480p/720p only
  if (/\b(2160p|4k)\b/i.test(text)) score -= 160;
  if (/\b1080p\b/i.test(text)) score -= 40;
  if (/\b720p\b/i.test(text)) score += 45;
  if (/\b480p\b/i.test(text)) score += 35;

  const seeds = parseSeeds(s);
  if (seeds !== null) score += Math.min(25, Math.floor(seeds / 5));
  if (seeds === 0) score -= 80;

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

  // Prioridade: dublado/?udio PT-BR (brazilian). Depois PT geral. Sem outras l?nguas.
  const brDubSeeded = `${base}/language=brazilian|sort=seeders|${q}${path}`;
  const brProvidersSeeded = `${base}/providers=comando,bludv,micoleaodublado|language=brazilian|sort=seeders|${q}${path}`;
  const ptBrSeeded = `${base}/language=portuguese-brazil|sort=seeders|${q}${path}`;

  const out = [];
  const seen = new Set();

  async function addFrom(url, label, limit, opts = {}) {
    try {
      const list = await fetchList(url, label);
      for (const s of list) {
        const key = s.infoHash ? `ih:${s.infoHash}:${s.fileIdx ?? ""}` : `url:${s.url}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (opts.ptSource) s._ptSource = true;
        out.push(s);
        if (out.length >= limit) return;
      }
    } catch (err) {
      console.error(`[sources] Torrentio ${label || "ALL"} falhou: ${err.message || err}`);
    }
  }

  await addFrom(brProvidersSeeded, tag, 30, { ptSource: true });
  await addFrom(brDubSeeded, tag, 70, { ptSource: true });
  await addFrom(ptBrSeeded, tag, 110, { ptSource: true });

  // Fallback EN s? se n?o achou nada PT-BR (pedido: EN + legenda PT quando n?o tiver BR)
  function isAllowedQuality(s) {
    const text = streamText(s);
    // pedido: s? 480p/720p.
    if (/\b(2160p|4k|uhd|1080p)\b/i.test(text)) return false;
    if (/\b(cam|hdcam|camrip|telesync|\bts\b|tc|screener|scr|dvdscr)\b/i.test(text)) return false;
    return /\b(480p|720p)\b/i.test(text);
  }

  const hasPtSoFar = out.some((s) => hasPtAudio(streamText(s)));
  if (!hasPtSoFar) {
    // Sem PT-BR: pegar op??es EN (usu?rio pode ligar legenda PT no player).
    const enSeeded = `${base}/language=english|sort=seeders|${q}${path}`;
    try {
      const list = await fetchList(enSeeded, tag);
      for (const s of list) {
        const key = s.infoHash ? `ih:${s.infoHash}:${s.fileIdx ?? ""}` : `url:${s.url}`;
        if (seen.has(key)) continue;
        if (!isAllowedQuality(s)) continue;
        const t = streamText(s);
        if (hasPtAudio(t) || isLikelyNonPtForeign(t)) continue;
        seen.add(key);
        s._enFallback = true;
        s.title = `${s.title || ""}${s.title ? "\n" : ""}Sem audio BR. Audio EN - ative legenda PT no player.`.trim();
        s.name = `[VyraCine EN P2P]\n${/\b480p\b/i.test(t) ? "480p" : "720p"} | Legenda PT`;
        out.push(s);
        if (out.filter((x) => x._enFallback).length >= 2) break;
      }
    } catch (err) {
      console.error(`[sources] Torrentio EN fallback falhou: ${err.message || err}`);
    }
  }

  const filteredOut = out.filter(isAllowedQuality);
  const baseList = filteredOut.length ? filteredOut : out; // fallback se filtro ficar vazio

  const ptBr = [];
  const enFallback = [];
  const unknownNeutral = [];
  for (const s of baseList) {
    const p = preferredAudio(s);
    const t = streamText(s);
    if (p === "pt") ptBr.push(s);
    else if (s._ptSource && hasPtBrAudio(t)) ptBr.push(s); // veio de busca BR/pt-br
    else if (p === "en" || s._enFallback) {
      if (!hasPtAudio(t) && !isLikelyNonPtForeign(t)) enFallback.push(s);
    } else if (p === "unknown") {
      // unknown s? entra se veio de fonte BR/pt-br e n?o tem marcador estrangeiro
      if (s._ptSource && !hasPtAudio(t) && !isLikelyNonPtForeign(t)) unknownNeutral.push(s);
    }
    // foreign "bad" dropped
  }

  // Sem PT-BR: aceitar EN/unknown-neutro como fallback (usu?rio pode usar legenda PT).
  const fallbackList = (enFallback.length ? enFallback : unknownNeutral).slice(0, 2).map((s) => {
    const outS = { ...s, _enFallback: true };
    const t = streamText(s);
    outS.name = `[VyraCine EN P2P]\n${/\b480p\b/i.test(t) ? "480p" : "720p"} | Legenda PT`;
    outS.title = `${outS.title || ""}${outS.title ? "\n" : ""}Sem audio BR. Audio EN - ative legenda PT no player.`.trim();
    return outS;
  });

  const safeBase = ptBr.length ? null : out.filter((s) => hasPtAudio(streamText(s)));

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
    const topUnknown = unknown.slice(0, 3);
    const restUnknown = unknown.slice(3);
    return [...alive, ...topUnknown, ...restUnknown, ...dead];
  }

  const ordered = [...sortBucket(ptBr), ...(ptBr.length ? [] : sortBucket(fallbackList)), ...sortBucket(safeBase || [])];
  return ordered.slice(0, 60);
}

module.exports = { sourceTorrentio };
