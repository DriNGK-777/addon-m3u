const CINEMETA = "https://v3-cinemeta.strem.io";

const cache = new Map();
const TTL = 6 * 60 * 60 * 1000; // 6h

function normImdbId(id) {
  if (!id) return null;
  const s = String(id).trim();
  const m = s.match(/tt\d+/i);
  return m ? m[0].toLowerCase() : null;
}

async function fetchJson(url, timeoutMs = 5000) {
  const res = await fetch(url, {
    headers: { "User-Agent": "VyraCine-Addon/2.0" },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

/**
 * Resolve IMDb id (movie/series) to basic metadata.
 * @returns {Promise<{imdbId:string,type:string,name:string,year:number|null,releaseInfo:string|null}|null>}
 */
async function getMeta(type, imdbId) {
  const cleanType = type === "series" ? "series" : "movie";
  const cleanId = normImdbId(imdbId);
  if (!cleanId) return null;

  const key = `${cleanType}:${cleanId}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return hit.value;

  const url = `${CINEMETA}/meta/${cleanType}/${cleanId}.json`;
  const data = await fetchJson(url, 6000);
  const meta = data && data.meta;
  if (!meta || !meta.name) {
    cache.set(key, { t: Date.now(), value: null });
    return null;
  }

  let year = null;
  const src = meta.year || meta.releaseInfo || "";
  const ym = String(src).match(/(19|20)\d{2}/);
  if (ym) year = parseInt(ym[0], 10);

  const value = {
    imdbId: cleanId,
    type: cleanType,
    name: String(meta.name).trim(),
    year,
    releaseInfo: meta.releaseInfo || (year ? String(year) : null)
  };
  cache.set(key, { t: Date.now(), value });
  return value;
}

module.exports = { getMeta, normImdbId };
