const BASE = process.env.MICOLEAO_URL || "https://27a5b2bfe3c0-stremio-brazilian-addon.baby-beamup.club";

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

function qualityFromTitle(title) {
  const t = String(title || "").toLowerCase();
  if (/\b2160p\b|\b4k\b|\buhd\b/.test(t)) return "4K";
  if (/\b1080p\b/.test(t)) return "1080p";
  if (/\b720p\b/.test(t)) return "720p";
  if (/\b480p\b/.test(t)) return "480p";
  return "";
}

function isAllowedQuality(title) {
  const t = String(title || "").toLowerCase();
  if (/\b(2160p|4k|uhd|cam|hdcam|camrip|telesync|\bts\b|tc|screener|scr|dvdscr)\b/.test(t)) return false;
  const q = qualityFromTitle(t);
  // pedido: s? 480p/720p.
  if (q === "480p" || q === "720p") return true;
  return false;
}

function normalize(item) {
  if (!item || typeof item !== "object") return null;
  const infoHash = typeof item.infoHash === "string" && /^[a-f0-9]{40}$/i.test(item.infoHash)
    ? item.infoHash.toLowerCase()
    : null;
  const url = typeof item.url === "string" && /^https?:\/\//i.test(item.url) ? item.url : null;
  if (!infoHash && !url) return null;

  const rawTitle = typeof item.title === "string" ? item.title.trim() : (typeof item.name === "string" ? item.name.trim() : "");
  if (rawTitle && !isAllowedQuality(rawTitle)) return null;

  const q = qualityFromTitle(rawTitle);
  // Fonte dublada BR separada (nome fixo).
  const tag = "VyraCine Dublado";
  const name = q ? `[${tag} P2P]\n${q.toUpperCase()} PT-BR` : `[${tag} P2P]\nPT-BR`;
  const title = rawTitle || "Dublado PT-BR";

  const out = { name, title };
  if (url) out.url = url;
  if (infoHash) out.infoHash = infoHash;
  if (item.fileIdx !== undefined && Number.isFinite(Number(item.fileIdx))) out.fileIdx = Number(item.fileIdx);
  if (Array.isArray(item.sources)) out.sources = item.sources;
  const bh = item.behaviorHints && typeof item.behaviorHints === "object" ? { ...item.behaviorHints } : {};
  if (!bh.bingeGroup) bh.bingeGroup = "vyracine-micoleao";
  out.behaviorHints = bh;
  return out;
}

async function sourceMicoLeao({ type, imdbId, season, episode }) {
  const url = buildUrl(type, imdbId, season, episode);
  if (!url) return [];
  const res = await fetch(url, {
    headers: { "User-Agent": "VyraCine-Addon/2.0", "Accept": "application/json" },
    signal: AbortSignal.timeout(12000)
  });
  if (!res.ok) throw new Error(`MicoLeao HTTP ${res.status}`);
  const data = await res.json();
  const streams = Array.isArray(data && data.streams) ? data.streams : [];
  const normalized = streams.map(normalize).filter(Boolean);
  // if filter removed everything, keep only non-1080p/4k unknowns
  if (!normalized.length && streams.length) {
    return streams.map((item) => {
      const ih = typeof item.infoHash === "string" && /^[a-f0-9]{40}$/i.test(item.infoHash) ? item.infoHash.toLowerCase() : null;
      const u = typeof item.url === "string" && /^https?:\/\//i.test(item.url) ? item.url : null;
      if (!ih && !u) return null;
      const rawTitle = typeof item.title === "string" ? item.title.trim() : "";
      if (/\b(1080p|2160p|4k|uhd)\b/i.test(rawTitle)) return null;
      const out = { name: "[VyraCine Dublado]\nPT-BR", title: rawTitle || undefined };
      if (u) out.url = u; if (ih) out.infoHash = ih;
      out.behaviorHints = { bingeGroup: "vyracine-micoleao" };
      return out;
    }).filter(Boolean).slice(0, 20);
  }
  return normalized.slice(0, 20);
}

module.exports = { sourceMicoLeao };
