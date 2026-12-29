const BASE = process.env.PEERFLIX_URL || "https://peerflix.mov";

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

function hasPt(text) {
  return /dublad|\bpt-?br\b|ptbr|portugu[e\u00ea]s|portugues[ _.-]*do[ _.-]*brasil|brazilian|dublagem|\bnacional\b|\u{1F1E7}\u{1F1F7}/iu.test(text);
}
function isEnglish(text) {
  return /\b(eng|english|ingles|ingl[e\u00ea]s)\b|\u{1F1EC}\u{1F1E7}|\u{1F1FA}\u{1F1F8}/iu.test(text);
}
function isForeignNonPt(text) {
  return /\b(hindi|tamil|telugu|russian|russo|french|franc[e\u00ea]s|german|alem[a\u00e3]o|italian|italiano|spanish|espanhol|castellano|latino|japanese|japon[e\u00ea]s|korean|coreano|chinese|chin[e\u00ea]s|polish|polon[e\u00ea]s|turkish|turco|arabic|[a\u00e1]rabe)\b|\u{1F1EE}\u{1F1F3}|\u{1F1F7}\u{1F1FA}|\u{1F1EB}\u{1F1F7}|\u{1F1E9}\u{1F1EA}|\u{1F1EE}\u{1F1F9}|\u{1F1EA}\u{1F1F8}|\u{1F1F2}\u{1F1FD}|\u{1F1EF}\u{1F1F5}|\u{1F1F0}\u{1F1F7}|\u{1F1E8}\u{1F1F3}|\u{1F1F5}\u{1F1F1}|\u{1F1F9}\u{1F1F7}|\u{1F1F8}\u{1F1E6}/iu.test(text);
}

function normalize(item) {
  if (!item || typeof item !== "object") return null;
  const infoHash = typeof item.infoHash === "string" && /^[a-f0-9]{40}$/i.test(item.infoHash)
    ? item.infoHash.toLowerCase()
    : null;
  const url = typeof item.url === "string" && /^https?:\/\//i.test(item.url) ? item.url : null;
  if (!infoHash && !url) return null;

  const nameRaw = typeof item.name === "string" ? item.name.trim() : "";
  const titleRaw = typeof item.title === "string" ? item.title.trim()
    : (typeof item.description === "string" ? item.description.trim() : "");
  const text = `${nameRaw}\n${titleRaw}`;

  const pt = hasPt(text);
  const en = isEnglish(text);
  const foreign = isForeignNonPt(text);
  // regra: PT-BR sempre; se n?o tiver PT, aceitar s? EN (legenda PT no player); remover outras l?nguas
  if (!pt) {
    if (!(en && !foreign)) return null;
  }

  const q = /\b480p\b/i.test(text) ? "480p" : (/\b720p\b/i.test(text) ? "720p" : "");
  const tag = "VyraCine Reserva";
  const detail = q ? `${q.toUpperCase()}${pt ? " PT-BR" : " EN (use legenda PT)"}` : (pt ? "PT-BR" : "EN (use legenda PT)");
  const name = `[${tag} P2P]\n${detail}`;
  const title = titleRaw || undefined;

  const out = { name, title };
  if (url) out.url = url;
  if (infoHash) out.infoHash = infoHash;
  if (item.fileIdx !== undefined && Number.isFinite(Number(item.fileIdx))) out.fileIdx = Number(item.fileIdx);
  if (Array.isArray(item.sources)) out.sources = item.sources;
  const bh = item.behaviorHints && typeof item.behaviorHints === "object" ? { ...item.behaviorHints } : {};
  if (!bh.bingeGroup) bh.bingeGroup = "vyracine-peerflix";
  out.behaviorHints = bh;
  return out;
}

function isAllowedQuality(item) {
  const text = `${item?.name || ""}\n${item?.title || item?.description || ""}`.toLowerCase();
  if (/\b(2160p|4k|uhd)\b/i.test(text)) return false;
  if (/\b(cam|hdcam|camrip|telesync|\bts\b|tc|screener|scr|dvdscr)\b/i.test(text)) return false;
  return /\b(720p|1080p)\b/i.test(text);
}

async function sourcePeerflix({ type, imdbId, season, episode }) {
  const path = buildPath(type, imdbId, season, episode);
  if (!path) return [];
  const res = await fetch(`${BASE}${path}`, {
    headers: { "User-Agent": "VyraCine-Addon/2.0", "Accept": "application/json" },
    signal: AbortSignal.timeout(12000)
  });
  if (!res.ok) throw new Error(`Peerflix HTTP ${res.status}`);
  const data = await res.json();
  const streams = Array.isArray(data && data.streams) ? data.streams : [];
  const normalized = streams.filter(isAllowedQuality).map(normalize).filter(Boolean);
  const fallback = streams.map(normalize).filter(Boolean);
  return (normalized.length ? normalized : fallback).slice(0, 25);
}

module.exports = { sourcePeerflix };
