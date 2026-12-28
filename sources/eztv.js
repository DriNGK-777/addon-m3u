const { normImdbId } = require("../utils/metadata");

const API = "https://eztvx.to/api/get-torrents";

function fmtBytes(bytes) {
  const n = Number(bytes || 0);
  if (!n) return "";
  return `${(n / 1073741824).toFixed(2)} GB`;
}

async function sourceEztv({ type, imdbId, season, episode }) {
  if (type !== "series") return [];
  const id = normImdbId(imdbId);
  const sNum = Number(season);
  const eNum = Number(episode);
  if (!id || !Number.isFinite(sNum) || !Number.isFinite(eNum)) return [];

  const numeric = id.replace(/^tt/, "");
  const url = `${API}?imdb_id=${encodeURIComponent(numeric)}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "VyraCine-Addon/2.0" },
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) throw new Error(`EZTV HTTP ${res.status}`);
  const data = await res.json();
  const torrents = Array.isArray(data && data.torrents) ? data.torrents : [];
  if (!torrents.length) return [];

  return torrents
    .filter((t) => Number(t.season) === sNum && Number(t.episode) === eNum && t.hash)
    .map((t) => {
      const seeds = Number(t.seeds || 0);
      const size = fmtBytes(t.size_bytes);
      const quality = /2160p|1080p|720p|480p/i.exec(String(t.title || ""));
      const q = quality ? quality[0].toUpperCase() : "Torrent";
      return {
        name: `[EZTV]\n${q}`,
        title: `${t.title || `${id} S${sNum}E${eNum}`}\n?? ${size}${seeds ? ` ? ?? ${seeds} seeds` : ""}`.trim(),
        infoHash: String(t.hash).toLowerCase(),
        behaviorHints: { bingeGroup: `vyracine-eztv-s${sNum}e${eNum}` },
        _source: "eztv",
        _seeds: seeds
      };
    })
    .sort((a, b) => b._seeds - a._seeds)
    .slice(0, 20);
}

module.exports = { sourceEztv };
