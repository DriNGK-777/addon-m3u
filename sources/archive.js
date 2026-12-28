const API = "https://archive.org/advancedsearch.php";
const META = "https://archive.org/metadata";
const DL = "https://archive.org/download";

function pickMp4(files) {
  const list = Array.isArray(files) ? files : [];
  const mp4s = list.filter((f) => typeof f.name === "string" && /\.mp4$/i.test(f.name));
  if (!mp4s.length) return null;
  // prefer smaller/streamable derivatives over giant originals when available
  mp4s.sort((a, b) => {
    const as = Number(a.size || a.filesize || Number.MAX_SAFE_INTEGER);
    const bs = Number(b.size || b.filesize || Number.MAX_SAFE_INTEGER);
    const aDeriv = String(a.source || "").toLowerCase() === "derivative" ? 0 : 1;
    const bDeriv = String(b.source || "").toLowerCase() === "derivative" ? 0 : 1;
    return aDeriv - bDeriv || as - bs;
  });
  return mp4s[0];
}

async function sourceArchive({ meta }) {
  if (!meta || !meta.name) return [];
  const qParts = [`title:("${meta.name.replace(/"/g, " ").trim()}")`, "mediatype:(movies)"];
  if (meta.year) qParts.push(`year:(${meta.year})`);
  const params = new URLSearchParams({
    q: qParts.join(" AND "),
    "fl[]": "identifier",
    rows: "5",
    page: "1",
    output: "json"
  });
  // support repeated fl[] fields
  params.append("fl[]", "title");
  params.append("fl[]", "year");

  const res = await fetch(`${API}?${params.toString()}`, {
    headers: { "User-Agent": "VyraCine-Addon/2.0" },
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) throw new Error(`Archive search HTTP ${res.status}`);
  const data = await res.json();
  const docs = (data && data.response && Array.isArray(data.response.docs)) ? data.response.docs : [];
  if (!docs.length) return [];

  const out = [];
  for (const doc of docs.slice(0, 3)) {
    try {
      const metaRes = await fetch(`${META}/${encodeURIComponent(doc.identifier)}`, {
        headers: { "User-Agent": "VyraCine-Addon/2.0" },
        signal: AbortSignal.timeout(5000)
      });
      if (!metaRes.ok) continue;
      const metaData = await metaRes.json();
      const file = pickMp4(metaData && metaData.files);
      if (!file) continue;
      const size = Number(file.size || file.filesize || 0);
      const sizeText = size ? `${(size / 1073741824).toFixed(2)} GB` : "HTTP";
      out.push({
        name: `[Archive.org]\nMP4 Direto`,
        title: `${doc.title || meta.name}${doc.year ? ` (${doc.year})` : ""}\n⚡ Streaming HTTP direto • ${sizeText}`,
        url: `${DL}/${doc.identifier}/${encodeURIComponent(file.name)}`,
        behaviorHints: { notWebReady: false, bingeGroup: "vyracine-archive" },
        _source: "archive"
      });
    } catch (_) {
      // ignore per-item failures
    }
  }
  return out;
}

module.exports = { sourceArchive };
