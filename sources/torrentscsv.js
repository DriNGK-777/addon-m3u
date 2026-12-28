const API = "https://torrents-csv.com/service/search";

function qualityFromName(name) {
  const s = String(name || "");
  const m = s.match(/2160p|1080p|720p|480p/i);
  return m ? m[0].toUpperCase() : "Torrent";
}

function fmtBytes(bytes) {
  const n = Number(bytes || 0);
  if (!n) return "";
  if (n >= 1073741824) return `${(n / 1073741824).toFixed(2)} GB`;
  return `${(n / 1048576).toFixed(0)} MB`;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

async function sourceTorrentsCsv({ type, meta, season, episode }) {
  if (!meta || !meta.name) return [];

  let q;
  if (type === "series") {
    const sNum = Number(season);
    const eNum = Number(episode);
    if (!Number.isFinite(sNum) || !Number.isFinite(eNum)) return [];
    q = `${meta.name} S${pad2(sNum)}E${pad2(eNum)}`;
  } else {
    q = meta.year ? `${meta.name} ${meta.year}` : meta.name;
  }

  const params = new URLSearchParams({ q, size: "25" });
  const res = await fetch(`${API}?${params.toString()}`, {
    headers: { "User-Agent": "VyraCine-Addon/2.0" },
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) throw new Error(`Torrents-CSV HTTP ${res.status}`);
  const data = await res.json();
  const torrents = Array.isArray(data && data.torrents) ? data.torrents : [];
  if (!torrents.length) return [];

  const needle = String(meta.name).toLowerCase();
  return torrents
    .filter((t) => t && t.infohash && typeof t.name === "string")
    .filter((t) => String(t.name).toLowerCase().includes(needle.split(" ")[0])) // light relevance guard
    .slice(0, 15)
    .map((t) => {
      const quality = qualityFromName(t.name);
      const seeds = Number(t.seeders || t.seeds || 0);
      const size = fmtBytes(t.size_bytes || t.size);
      return {
        name: `[Torrents-CSV]\n${quality}`,
        title: `${t.name}\n?? ${size}${seeds ? ` ? ?? ${seeds} seeds` : ""}`.trim(),
        infoHash: String(t.infohash).toLowerCase(),
        behaviorHints: { bingeGroup: `vyracine-tcsv-${quality}` },
        _source: "torrentscsv",
        _seeds: seeds
      };
    })
    .sort((a, b) => b._seeds - a._seeds);
}

module.exports = { sourceTorrentsCsv };
