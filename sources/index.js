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
  if (s._enFallback) out._enFallback = true;
  // Deixa P2P expl?cito no Stremio (pedido do usu?rio)
  if (hasHash) {
    const t = out.title || "";
    if (!/\bP2P\b/i.test(`${out.name}\n${t}`)) out.title = (t ? t + "\n" : "") + "? P2P torrent (precisa de seeds)";
    if (!/\bP2P\b/i.test(out.name || "")) {
      const nm = String(out.name || "[Fonte]");
      out.name = nm.includes("]") ? nm.replace(/\]/, " P2P]") : `[P2P] ${nm}`;
    }
  }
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

  function hasPt(text) {
    return /dublad|\bpt-?br\b|ptbr|portugu[e\u00ea]s|brazilian|dublagem|\bnacional\b|\u{1F1E7}\u{1F1F7}|\u{1F1F5}\u{1F1F9}/iu.test(text);
  }
  function isEnglish(text) {
    return /\b(eng|english|ingles|ingl[e\u00ea]s)\b|\u{1F1EC}\u{1F1E7}|\u{1F1FA}\u{1F1F8}/iu.test(text) || /audio EN|ative legenda PT/i.test(text);
  }
  function isForeignNonPt(text) {
    return /\b(hindi|tamil|telugu|russian|russo|french|franc[e\u00ea]s|german|alem[a\u00e3]o|italian|italiano|spanish|espanhol|castellano|latino|japanese|japon[e\u00ea]s|korean|coreano|chinese|chin[e\u00ea]s|polish|polon[e\u00ea]s|turkish|turco|arabic|[a\u00e1]rabe)\b|\u{1F1EE}\u{1F1F3}|\u{1F1F7}\u{1F1FA}|\u{1F1EB}\u{1F1F7}|\u{1F1E9}\u{1F1EA}|\u{1F1EE}\u{1F1F9}|\u{1F1EA}\u{1F1F8}|\u{1F1F2}\u{1F1FD}|\u{1F1EF}\u{1F1F5}|\u{1F1F0}\u{1F1F7}|\u{1F1E8}\u{1F1F3}|\u{1F1F5}\u{1F1F1}|\u{1F1F9}\u{1F1F7}|\u{1F1F8}\u{1F1E6}/iu.test(text);
  }

  // Filtro final: s? 480p/720p + idioma. PT-BR sempre. EN s? fallback.
  function isAllowedStream(stream) {
    const text = `${stream?.name || ""}\n${stream?.title || ""}`.toLowerCase();
    if (/\b(2160p|4k|uhd|1080p)\b/.test(text)) return false;
    if (/\b(cam|hdcam|camrip|telesync|\bts\b|tc|screener|\bscr\b|dvdscr)\b/.test(text)) return false;
    const qualityOk = /\b(480p|720p)\b/.test(text) || (stream?.url && /\.mp4(\?|$)/i.test(stream.url));
    if (!qualityOk) return false;

    const pt = hasPt(text);
    const en = isEnglish(text);
    const foreign = isForeignNonPt(text);
    if (pt) return true;
    // EN fallback only from explicit EN-labeled sources (not random unlabeled PT packs)
    if (en && !foreign) return true;
    if (!foreign && /\[vyracine dublado\]/i.test(stream?.name || "")) return true;
    return false;
  }

  const results = await Promise.allSettled(tasks);
  const flat = [];
  for (const r of results) {
    if (r.status === "fulfilled" && Array.isArray(r.value)) flat.push(...r.value);
  }

  const normalized = flat.map(normalizeStream).filter(Boolean);
  // S? 480p/720p + idioma. PT-BR preferido. EN s? fallback quando n?o houver PT-BR.
  const filtered = normalized.filter((s) => {
    if (isAllowedStream(s)) return true;
    // fallback EN marcado pela fonte
    const t = `${s?.name || ""}\n${s?.title || ""}`;
    if (s?._enFallback && !hasPt(t) && !isForeignNonPt(t)) return true;
    if (!hasPt(t) && !isForeignNonPt(t) && /audio EN|ative legenda PT|EN \(legenda PT\)/i.test(t)) return true;
    return false;
  });

  // PT-BR primeiro. EN s? se N?O tiver PT-BR (m?x 1, com aviso de legenda).
  const pt = [];
  const en = [];
  for (const s of filtered) {
    const text = `${s.name || ""}\n${s.title || ""}`;
    const isPt = hasPt(text) || /\[vyracine dublado\]/i.test(s.name || "");
    if (isPt && !s._enFallback) pt.push(s);
    else if (!isPt && !isForeignNonPt(text)) en.push(s);
  }
  let baseList = [];
  if (pt.length > 0) {
    baseList = pt;
  } else if (en.length > 0) {
    const pick = { ...en[0] };
    const t = `${pick.title || ""}`;
    if (!/legenda/i.test(t)) pick.title = (t ? t + "\n" : "") + "Sem audio BR. Audio EN - ative legenda PT no player.";
    const q = /\b480p\b/i.test(`${pick.name}\n${pick.title}`) ? "480p" : "720p";
    pick.name = `[VyraCine EN P2P]\n${q.toUpperCase()} | Legenda PT`;
    baseList = [pick];
  }

  // httpOnly: prefer direct HTTP URLs. If none exist, fall back to torrent list.
  if (httpOnly) {
    const httpOnlyList = baseList.filter((s) => !!s.url && !s.infoHash);
    if (httpOnlyList.length > 0) return dedupe(httpOnlyList);
    if (baseList.length > 0) {
      console.warn("[sources] httpOnly ativo mas sem URLs HTTP diretas; retornando torrents PT/EN como fallback");
      return dedupe(baseList);
    }
    return [];
  }
  return dedupe(baseList);
}

module.exports = { resolveStreams };
ts = { resolveStreams };
