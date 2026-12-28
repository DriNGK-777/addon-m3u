const { normImdbId } = require("../utils/metadata");

const API = "https://yts.mx/api/v2/list_movies.json";

function qualityRank(q) {
  const s = String(q || "").toLowerCase();
  if (s.includes("2160") || s.includes("4k")) return 4;
  if (s.includes("1080")) return 3;
  if (s.includes("720")) return 2;
  if (s.includes("480")) return 1;
  return 0;
}

async function sourceYts({ type, imdbId }) {
  if (type !== "movie") return [];
  const id = normImdbId(imdbId);
  if (!id) return [];

  const url = `${API}?query_term=${encodeURIComponent(id)}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "VyraCine-Addon/2.0" },
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) throw new Error(`YTS HTTP ${res.status}`);
  const data = await res.json();
  const movie = data && data.data && Array.isArray(data.data.movies) && data.data.movies[0];
  if (!movie || !Array.isArray(movie.torrents)) return [];

  return movie.torrents
    .filter((t) => t && t.hash)
    .map((t) => {
      const quality = t.quality || "Torrent";
      const seeds = Number(t.seeds || 0);
      const size = t.size || (t.size_bytes ? `${(t.size_bytes / 1073741824).toFixed(2)} GB` : "");
      return {
        name: `[YTS]\n${quality}`,
        title: `${movie.title_long || movie.title || id}\n?? ${size}${seeds ? ` ? ?? ${seeds} seeds` : ""}`,
        infoHash: String(t.hash).toLowerCase(),
        behaviorHints: { bingeGroup: `vyracine-yts-${quality}` },
        _source: "yts",
        _qualityRank: qualityRank(quality),
        _seeds: seeds
      };
    })
    .sort((a, b) => b._qualityRank - a._qualityRank || b._seeds - a._seeds);
}

module.exports = { sourceYts };
