const { addonBuilder, serveHTTP } = require("stremio-addon-sdk");
const { parseChannels, dedupeChannels } = require("./parse-m3u");
const { FILMS, TV } = require("./content");
const { getMeta, normImdbId } = require("./utils/metadata");
const { resolveStreams } = require("./sources");

const PORT = process.env.PORT || 7000;
const LOGO = process.env.LOGO_URL || "https://raw.githubusercontent.com/DriNGK-777/vyracine/main/assets/logo-vyracine.png";
const DEFAULT_LIST = "https://iptv-org.github.io/iptv/countries/br.m3u";

// ---------------------------------------------------------------------------
// BOTAO DE DOACAO (LivePix) - aparece no TOPO de tudo
// ---------------------------------------------------------------------------
const DONATE_URL = process.env.DONATE_URL || "https://livepix.gg/drinkzin";
const DONATE_ID = "vyracine:doacao";
const DONATE_NAME = "ðŸ’š VYRACINE - APOIE O PROJETO";
const DONATE_DESC =
  "O VyraCine Ã© mantido por apoio da comunidade. Apoie em livepix.gg/drinkzin. Discord: https://discord.gg/kRs8v4p7hy";
const DONATE_GENRE = "ðŸ’š Apoie o VyraCine";

const DONATE_LINKS = [
  { name: "ðŸ’š Apoiar via LivePix", category: "Donation", url: DONATE_URL }
];

// Stream do LivePix - sempre o PRIMEIRO da lista
const donateStream = {
  externalUrl: DONATE_URL,
  name: "ðŸ’š LivePix",
  title: DONATE_NAME,
  description: "VyraCine - filmes e series PT-BR dublado (480p/720p) gratis + TV, radios e cinema. Fontes P2P gratis.",
};

function donateMeta(type) {
  return {
    id: DONATE_ID,
    type: type || "tv",
    name: DONATE_NAME,
    poster: LOGO,
    background: LOGO,
    posterShape: "square",
    description: DONATE_DESC,
    genres: [DONATE_GENRE],
    links: DONATE_LINKS
  };
}

const donateQuery = (search) =>
  !!search && /(apoie|apoiar|doa|doac|doaÃ§|pix|livepix|contribu|zintv)/i.test(search);

// ---------------------------------------------------------------------------
// LISTAS M3U
// ---------------------------------------------------------------------------
const M3U_URLS = process.env.M3U_URLS
  ? process.env.M3U_URLS.split(",").map((u) => u.trim()).filter(Boolean)
  : [];

const SINGLE_URL = process.env.M3U_URL;
if (SINGLE_URL && !M3U_URLS.includes(SINGLE_URL)) M3U_URLS.push(SINGLE_URL);

if (!M3U_URLS.length) M3U_URLS.push(DEFAULT_LIST);

// ---------------------------------------------------------------------------
// MANIFEST
// ---------------------------------------------------------------------------
const CATALOG_CHANNELS = "vyracine_canais"; // canais ao vivo
const CATALOG_CHANNELS_OLD = "vyracine_catalog"; // compat
const CATALOG_DONATE = "vyracine_apoie"; // cat\u00e1logo apoio
const CATALOG_MOVIES = "vyracine_filmes";
const CATALOG_SERIES = "vyracine_series";
const CATALOG_RADIOS = "vyracine_radios"; // r\u00e1dios brasileiras ao vivo
const CATALOG_CINEMA = "vyracine_cinema"; // filmes de domÃ­nio pÃºblico (Archive.org)
const CATALOG_MUNDO = "vyracine_tv_mundo"; // emissoras pÃºblicas internacionais (HLS)

// ---------------------------------------------------------------------------
// STREAMINGS (JustWatch) - cada servico vira 2 fileiras (filmes e series)
// ---------------------------------------------------------------------------
const PROVIDERS = {
  nfx: { name: "Netflix", emoji: "ðŸŸ¥" },
  gop: { name: "Globoplay", emoji: "ðŸŸ " },
  mxx: { name: "Max", emoji: "ðŸŸ¦" },
  dnp: { name: "Disney+", emoji: "ðŸ”·" },
  prv: { name: "Prime Video", emoji: "ðŸ”µ" },
  atp: { name: "Apple TV+", emoji: "âšª" },
  pmp: { name: "Paramount+", emoji: "ðŸ”¹" },
  ptv: { name: "Pluto TV", emoji: "ðŸŸ£" },
  cru: { name: "Crunchyroll", emoji: "ðŸ¥" },
  lke: { name: "Looke", emoji: "ðŸŸ¡" }
};

const STREAMING = (process.env.STREAMING_PROVIDERS || "nfx,gop,mxx,dnp,prv,ptv")
  .split(",")
  .map((s) => s.trim())
  .filter((s) => PROVIDERS[s])
  .map((id) => ({ id, ...PROVIDERS[id] }));

const streamingCatalogs = [];
for (const p of STREAMING) {
  streamingCatalogs.push({
    type: "movie",
    id: `vyracine_st_${p.id}_movie`,
    name: `${p.emoji} ${p.name} Â· Filmes`,
    extra: [{ name: "skip", isRequired: false }]
  });
  streamingCatalogs.push({
    type: "series",
    id: `vyracine_st_${p.id}_series`,
    name: `${p.emoji} ${p.name} Â· SÃ©ries`,
    extra: [{ name: "skip", isRequired: false }]
  });
}

const extra = [
  { name: "search", isRequired: false },
  { name: "skip", isRequired: false }
];

const extraCinema = [
  {
    name: "genre",
    options: ["ComÃ©dia", "Terror", "Noir", "Suspense", "FicÃ§Ã£o cientÃ­fica", "Faroeste", "AnimaÃ§Ã£o", "Nacional"]
  },
  ...extra
];

const manifest = {
  id: "com.vyracine.addon",
  version: "2.3.1",
  name: "VyraCine",
  description:
    "VyraCine - TV aberta, rÃ¡dios, cinema grÃ¡tis e TV do mundo para Stremio. Discord: https://discord.gg/kRs8v4p7hy",
  logo: LOGO,
  background: LOGO,
  behaviorHints: {
    configurable: true,
    configurationRequired: false
  },
  config: [
    {
      key: "httpOnly",
      type: "checkbox",
      title: "Somente HTTP direto (ligue para Debrid/Web). Desligado = P2P gratis",
      default: false
    },
    {
      key: "debridService",
      type: "select",
      title: "Debrid (gera link HTTP). Para TorBox gratis: escolha torbox",
      options: ["none", "realdebrid", "alldebrid", "premiumize", "debridlink", "torbox", "offcloud", "easydebrid"],
      default: "none"
    },
    {
      key: "debridKey",
      type: "text",
      title: "Chave API do Debrid (cole a chave do TorBox aqui)",
      default: ""
    }
  ],
  resources: ["catalog", "meta", "stream"],
  types: ["tv", "movie", "series"],
  idPrefixes: ["vyracine:", "tt"],
  catalogs: [
    { type: "tv", id: CATALOG_DONATE, name: "ðŸ’š Apoie o VyraCine" },
    { type: "tv", id: CATALOG_CHANNELS, name: "VyraCine TV", extra },
    { type: "tv", id: CATALOG_RADIOS, name: "ðŸ“» RÃ¡dios ao Vivo", extra },
    { type: "movie", id: CATALOG_CINEMA, name: "ðŸŽ¬ Cinema GrÃ¡tis", extra: extraCinema },
    { type: "tv", id: CATALOG_MUNDO, name: "ðŸŒ TV do Mundo", extra },
    ...streamingCatalogs
  ]
};

const builder = new addonBuilder(manifest);

// ---------------------------------------------------------------------------
// DADOS
// ---------------------------------------------------------------------------
let channels = []; // type tv
let movies = []; // type movie
let seriesList = []; // type series (com videos)
let radios = []; // type tv (radios)
const episodeUrl = new Map(); // videoId -> url
const radioPosters = new Map(); // radioId -> capa resolvida
const posterPending = new Set(); // ids com capa sendo testada

const b64 = (s) => Buffer.from(s).toString("base64url");
const unb64 = (s) => Buffer.from(s, "base64url").toString("utf8");

const itemId = (name, url) => "vyracine:" + b64(name + "|" + url);

function fromId(id) {
  const raw = id.startsWith("vyracine:") ? id.slice("vyracine:".length) : id.startsWith("zintv:") ? id.slice("zintv:".length) : id;
  try {
    const decoded = unb64(raw);
    const i = decoded.indexOf("|");
    if (i === -1) return null;
    return { name: decoded.slice(0, i), url: decoded.slice(i + 1) };
  } catch (e) {
    return null;
  }
}

const EP_RE = /(?:[Ss](\d{1,2})\s*[Ee](\d{1,2}))|(?:(\d{1,2})\s*x\s*(\d{1,2}))/;

function isVod(url) {
  return /\.(mp4|mkv|avi|mov|webm|m4v)(\?|$)/i.test(url);
}

function splitEpisode(name) {
  const m = name.match(EP_RE);
  if (!m) return null;
  const season = parseInt(m[1] || m[3] || "1", 10);
  const episode = parseInt(m[2] || m[4] || "1", 10);
  const base = name.replace(EP_RE, "").replace(/[\s\-_.:]+$/, "").trim() || name;
  return { base, season, episode };
}

async function loadList() {
  const all = [];
  for (const url of M3U_URLS) {
    try {
      console.log(`ðŸ“¡ Baixando lista: ${url}`);
      const res = await fetch(url);
      if (!res.ok) {
        console.error(`âŒ HTTP ${res.status}: ${url}`);
        continue;
      }
      const text = await res.text();
      const parsed = parseChannels(text);
      console.log(`âœ… ${parsed.length} itens em ${url}`);
      all.push(...parsed);
    } catch (err) {
      console.error(`âŒ Erro baixando ${url}:`, err.message);
    }
  }

  const entries = dedupeChannels(all);

  const ch = [];
  const mv = [];
  const se = new Map(); // base -> series
  episodeUrl.clear();

  for (const e of entries) {
    // VOD (filmes/series) so quando o link e arquivo de video
    if (isVod(e.url)) {
      const ep = splitEpisode(e.name);
      if (ep) {
        let s = se.get(ep.base);
        if (!s) {
          s = {
            id: "vyracine:serie:" + b64(ep.base),
            name: ep.base,
            poster: e.logo || LOGO,
            group: e.group,
            videos: []
          };
          se.set(ep.base, s);
        }
        const videoId = s.id + ":" + ep.season + ":" + ep.episode;
        s.videos.push({
          id: videoId,
          title: `T${ep.season}E${ep.episode}`,
          season: ep.season,
          episode: ep.episode,
          released: new Date("2020-01-01T00:00:00.000Z").toISOString()
        });
        episodeUrl.set(videoId, e.url);
      } else {
        mv.push({
          id: itemId(e.name, e.url),
          name: e.name,
          poster: e.logo || "",
          group: e.group,
          url: e.url
        });
      }
      continue;
    }

    ch.push(e);
  }

  channels = ch;
  movies = mv;
  seriesList = [...se.values()].map((s) => ({
    ...s,
    videos: s.videos.sort(
      (a, b) => a.season - b.season || a.episode - b.episode
    )
  }));

  console.log(
    `ðŸ“º Total: ${channels.length} canais | ðŸŽ¬ ${movies.length} filmes | ðŸ“½ï¸ ${seriesList.length} sÃ©ries`
  );
}

// ---------------------------------------------------------------------------
// RADIOS BRASILEIRAS (Radio Browser API - publica, sem chave)
// ---------------------------------------------------------------------------
const RADIO_API = [
  "https://de1.api.radio-browser.info",
  "https://all.api.radio-browser.info",
  "https://nl1.api.radio-browser.info"
];

const norm = (s) =>
  String(s)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();

const radioId = (r) => "vyracine:radio:" + b64(r.name + "|" + r.url);

function radioRef(id) {
  if (!id) return null;
  const prefix = id.startsWith("vyracine:radio:") ? "vyracine:radio:" : id.startsWith("zintv:radio:") ? "zintv:radio:" : null;
  if (!prefix) return null;
  try {
    const d = unb64(id.slice(prefix.length));
    const i = d.indexOf("|");
    if (i === -1) return null;
    return { name: d.slice(0, i), url: d.slice(i + 1) };
  } catch (e) {
    return null;
  }
}

// camada 3: capa gerada com as iniciais (nunca quebra)
function initialsPoster(name) {
  const clean =
    name.replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim().slice(0, 20) ||
    "RÃ¡dio";
  return (
    "https://ui-avatars.com/api/?name=" +
    encodeURIComponent(clean) +
    "&size=512&background=1f6feb&color=ffffff&bold=true&font-size=0.33"
  );
}

async function isImage(url) {
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      signal: AbortSignal.timeout(9000)
    });
    const ct = (r.headers.get("content-type") || "").toLowerCase();
    return (r.ok || r.status === 206) && ct.startsWith("image/");
  } catch (e) {
    return false;
  }
}

// camada 1: logo oficial | camada 2: favicon do site
async function resolvePoster(r) {
  if (r.favicon && (await isImage(r.favicon))) return r.favicon;
  try {
    const dom = new URL(r.homepage).hostname;
    const g = "https://www.google.com/s2/faviconsdomain=" + dom + "&sz=256";
    if (await isImage(g)) return g;
  } catch (e) {}
  return initialsPoster(r.name);
}

function posterFor(r) {
  const id = radioId(r);
  if (radioPosters.has(id)) return radioPosters.get(id);
  if (!posterPending.has(id)) {
    posterPending.add(id);
    resolvePoster(r)
      .then((p) => radioPosters.set(id, p))
      .catch(() => {})
      .finally(() => posterPending.delete(id));
  }
  // enquanto testa, mostra a capa gerada (nunca fica vazio)
  return initialsPoster(r.name);
}

async function warmCovers(limit) {
  const list = radios.filter((r) => !radioPosters.has(radioId(r))).slice(0, limit || 150);
  let i = 0;
  const workers = Array.from({ length: 12 }, async () => {
    while (i < list.length) {
      const r = list[i++];
      try {
        radioPosters.set(radioId(r), await resolvePoster(r));
      } catch (e) {}
    }
  });
  await Promise.all(workers);
  console.log(`ðŸŽ¨ Capas de rÃ¡dio prontas: ${radioPosters.size}`);
}

let radioTask = null;

function loadRadios() {
  if (radioTask) return radioTask;
  radioTask = (async () => {
    for (const base of RADIO_API) {
      try {
        console.log(`ðŸ“» Buscando rÃ¡dios em ${base}`);
        const res = await fetch(
          base +
            "/json/stations/searchcountrycode=BR&hidebroken=true&limit=5000&order=clickcount&reverse=true",
          {
            headers: {
              "User-Agent": "VyraCine/2.0 (+https://github.com/DriNGK-777/vyracine)"
            },
            signal: AbortSignal.timeout(25000)
          }
        );
        if (!res.ok) {
          console.error(`âŒ RÃ¡dios HTTP ${res.status} em ${base}`);
          continue;
        }
        const data = await res.json();
        const seen = new Set();
        const out = [];
        for (const s of data) {
          const url = String(s.url_resolved || "").trim();
          if (!/^https:\/\//i.test(url)) continue; // HTTP puro costuma falhar
          const name = String(s.name || "").replace(/\s+/g, " ").trim();
          if (!name) continue;
          const key = norm(name) + "|" + url;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({
            name,
            url,
            codec: s.codec || "",
            bitrate: s.bitrate || 0,
            city: s.state || s.country || "Brasil",
            favicon: s.favicon || "",
            homepage: s.homepage || ""
          });
        }
        radios = out;
        console.log(`ðŸ“» ${radios.length} rÃ¡dios carregadas`);
        warmCovers(150); // sÃ³ a primeira pÃ¡gina, em segundo plano
        return;
      } catch (err) {
        console.error(`âŒ Erro nas rÃ¡dios (${base}):`, err.message);
      }
    }
    console.log("âš ï¸ Nenhuma rÃ¡dio carregada");
  })();
  radioTask.then(
    () => (radioTask = null),
    () => (radioTask = null)
  );
  return radioTask;
}

function radioQuality(r) {
  return [r.codec, r.bitrate ? r.bitrate + " kbps" : ""].filter(Boolean).join(" ");
}

function metaOfRadio(r) {
  return {
    id: radioId(r),
    type: "tv",
    name: r.name,
    poster: posterFor(r),
    posterShape: "square",
    description: `ðŸ“» RÃ¡dio ao vivo â€¢ ${radioQuality(r) || "Ã¡udio"} â€¢ ${r.city}`,
    genres: ["ðŸ“» RÃ¡dios"]
  };
}

// ---------------------------------------------------------------------------
// JUSTWATCH (catalogo dos streamings - dados publicos, sem chave)
// ---------------------------------------------------------------------------
const JW_URL = "https://apis.justwatch.com/graphql";
const JW_TTL = 6 * 60 * 60 * 1000;
const jwCache = new Map();
const jwPending = new Map();

const JW_QUERY =
  "query GetPopularTitles($country: Country! $popularTitlesFilter: TitleFilter " +
  "$popularAfterCursor: String $popularTitlesSortBy: PopularTitlesSorting! = POPULAR " +
  "$first: Int! $language: Language! $offset: Int = 0 $sortRandomSeed: Int! = 0) { " +
  "popularTitles(country: $country filter: $popularTitlesFilter offset: $offset " +
  "after: $popularAfterCursor sortBy: $popularTitlesSortBy first: $first " +
  "sortRandomSeed: $sortRandomSeed) { totalCount edges { node { objectId objectType " +
  "content(country: $country language: $language) { externalIds { imdbId } title " +
  "originalReleaseYear posterUrl scoring { imdbScore } } } } } }";

function posterIdOf(url) {
  const m = String(url || "").match(/\/poster\/([0-9]+)\//);
  return m ? m[1] : null;
}

function streamingRef(id) {
  if (!id) return null;
  const m = String(id).match(/^(?:vyracine|zintv)_st_([a-z0-9]+)_(movie|series)$/);
  if (!m) return null;
  const p = STREAMING.find((x) => x.id === m[1]);
  if (!p) return null;
  return { provider: p, type: m[2] };
}

async function jwFetch(pkg, jwType, skip) {
  const key = pkg + "|" + jwType + "|" + skip;
  const hit = jwCache.get(key);
  if (hit && Date.now() - hit.t < JW_TTL) return hit.data;
  if (jwPending.has(key)) return jwPending.get(key);

  const task = (async () => {
    try {
      const res = await fetch(JW_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        },
        body: JSON.stringify({
          operationName: "GetPopularTitles",
          variables: {
            popularTitlesSortBy: "TRENDING",
            first: 100,
            platform: "WEB",
            sortRandomSeed: 0,
            popularAfterCursor: "",
            offset: skip,
            popularTitlesFilter: {
              ageCertifications: [],
              excludeGenres: [],
              excludeProductionCountries: [],
              genres: [],
              objectTypes: [jwType],
              productionCountries: [],
              packages: [pkg],
              excludeIrrelevantTitles: false,
              presentationTypes: [],
              monetizationTypes: []
            },
            language: "pt",
            country: "BR"
          },
          query: JW_QUERY
        }),
        signal: AbortSignal.timeout(20000)
      });
      if (!res.ok) {
        console.error("âŒ JustWatch " + pkg + " HTTP " + res.status);
        return [];
      }
      const json = await res.json();
      if (json.errors) {
        console.error("âŒ JustWatch " + pkg + ": " + JSON.stringify(json.errors).slice(0, 200));
        return [];
      }
      const edges = (json.data && json.data.popularTitles && json.data.popularTitles.edges) || [];
      return edges
        .map((e) => {
          const c = e.node && e.node.content;
          if (!c) return null;
          const imdb = c.externalIds && c.externalIds.imdbId;
          if (!imdb) return null;
          const pid = posterIdOf(c.posterUrl);
          return {
            id: imdb,
            type: jwType === "MOVIE" ? "movie" : "series",
            name: c.title,
            poster: pid
              ? "https://images.justwatch.com/poster/" + pid + "/s332/img"
              : "https://live.metahub.space/poster/medium/" + imdb + "/img",
            posterShape: "poster",
            releaseInfo: c.originalReleaseYear ? String(c.originalReleaseYear) : undefined,
            imdbRating: c.scoring && c.scoring.imdbScore ? c.scoring.imdbScore : undefined
          };
        })
        .filter(Boolean);
    } catch (err) {
      console.error("âŒ JustWatch " + pkg + ": " + err.message);
      return [];
    }
  })();

  jwPending.set(key, task);
  try {
    const data = await task;
    jwCache.set(key, { t: Date.now(), data });
    return data;
  } finally {
    jwPending.delete(key);
  }
}

// ---------------------------------------------------------------------------
// CINEMA (dominio publico) + TV DO MUNDO (HLS oficial)
// ---------------------------------------------------------------------------
const ARCHIVE_DL = "https://archive.org/download/";
const ARCHIVE_IMG = "https://archive.org/services/img/";

const filmId = (f) => "vyracine:cine:" + f.id;
const filmUrl = (f) => ARCHIVE_DL + f.id + "/" + encodeURIComponent(f.file);
const worldId = (t) => "vyracine:mundo:" + Buffer.from(t.url).toString("base64url");
const worldLogo = (t) => "https://www.google.com/s2/faviconsdomain=" + t.site + "&sz=256";

function metaOfFilm(f) {
  return {
    id: filmId(f),
    type: "movie",
    name: f.name,
    poster: ARCHIVE_IMG + f.id,
    background: ARCHIVE_IMG + f.id,
    posterShape: "poster",
    releaseInfo: String(f.year),
    genres: [f.genre, "DomÃ­nio pÃºblico"],
    description:
      "ðŸ“¼ " + f.desc + "\n\nðŸŽ¬ " + f.name + " (" + f.year + ") â€¢ " + f.genre +
      "\nâœ… DomÃ­nio pÃºblico / licenÃ§a livre â€¢ Fonte: Archive.org"
  };
}

function metaOfWorld(t) {
  return {
    id: worldId(t),
    type: "tv",
    name: "ðŸŒ " + t.name,
    poster: worldLogo(t),
    background: worldLogo(t),
    posterShape: "square",
    genres: ["ðŸŒ TV do Mundo", t.country],
    description:
      "ðŸŒ " + t.name + " â€¢ " + t.country +
      "\nðŸ“¡ TransmissÃ£o oficial ao vivo (HLS)" +
      "\nâœ… Emissora pÃºblica / sinal aberto na internet"
  };
}

// ---------------------------------------------------------------------------
// CATALOGO
// ---------------------------------------------------------------------------
function metaOfChannel(c) {
  return {
    id: itemId(c.name, c.url),
    type: "tv",
    name: c.name,
    poster: c.logo || LOGO,
    posterShape: "square",
    genres: [c.group]
  };
}

function metaOfMovie(m) {
  return {
    id: m.id,
    type: "movie",
    name: m.name,
    poster: m.poster || LOGO,
    posterShape: "poster",
    genres: [m.group]
  };
}

function metaOfSeries(s) {
  return {
    id: s.id,
    type: "series",
    name: s.name,
    poster: s.poster || LOGO,
    posterShape: "poster",
    genres: [s.group]
  };
}

builder.defineCatalogHandler(async ({ type, id, extra: ex }) => {
  // Catalogo dedicado: so o botao de doacao
  if (id === CATALOG_DONATE || id === "zintv_apoie") return { metas: [donateMeta(type)] };

  // Fileiras dos streamings (JustWatch)
  const stRef = streamingRef(id);
  if (stRef) {
    const skipJw = parseInt((ex && ex.skip) || "0", 10) || 0;
    const metas = await jwFetch(
      stRef.provider.id,
      stRef.type === "movie" ? "MOVIE" : "SHOW",
      skipJw
    );
    // LivePix SEMPRE no topo
    if (skipJw === 0) metas.unshift(donateMeta(type));
    return { metas };
  }

  // Cinema de dominio publico (Archive.org)
  if (type === "movie" && (id === CATALOG_CINEMA || id === "zintv_cinema")) {
    const busca = String((ex && ex.search) || "").trim();
    const gen = String((ex && ex.genre) || "").trim();
    const skipC = parseInt((ex && ex.skip) || "0", 10) || 0;
    let lista = FILMS;
    if (gen) lista = lista.filter((f) => norm(f.genre) === norm(gen));
    if (busca) {
      const q = norm(busca);
      lista = lista.filter((f) => norm(f.name).includes(q) || norm(f.desc).includes(q));
    }
    const metas = lista.slice(skipC, skipC + 100).map(metaOfFilm);
    // LivePix SEMPRE no topo
    if (skipC === 0 && (!busca || donateQuery(busca))) metas.unshift(donateMeta("movie"));
    return { metas };
  }

  // TV do Mundo (emissoras publicas internacionais)
  if (type === "tv" && (id === CATALOG_MUNDO || id === "zintv_tv_mundo")) {
    const busca = String((ex && ex.search) || "").trim();
    const skipW = parseInt((ex && ex.skip) || "0", 10) || 0;
    let lista = TV;
    if (busca) {
      const q = norm(busca);
      lista = lista.filter((t) => norm(t.name).includes(q) || norm(t.country).includes(q));
    }
    const metas = lista.slice(skipW, skipW + 100).map(metaOfWorld);
    // LivePix SEMPRE no topo
    if (skipW === 0 && (!busca || donateQuery(busca))) metas.unshift(donateMeta("tv"));
    return { metas };
  }

  const isRadio = type === "tv" && (id === CATALOG_RADIOS || id === "zintv_radios");
  if (isRadio) {
    if (!radios.length) await loadRadios();
  } else if (!channels.length) {
    await loadList();
  }

  const search = ex && ex.search ? String(ex.search) : "";
  const skip = parseInt((ex && ex.skip) || "0", 10) || 0;
  const PAGE = 100;
  const s = search.toLowerCase();

  let source;
  let toMeta;

  if (type === "tv" && (id === CATALOG_CHANNELS || id === CATALOG_CHANNELS_OLD || id === "zintv_canais" || id === "zintv_catalog")) {
    source = channels;
    toMeta = metaOfChannel;
  } else if (isRadio) {
    source = radios;
    toMeta = metaOfRadio;
  } else if (type === "movie" && id === CATALOG_MOVIES) {
    source = movies;
    toMeta = metaOfMovie;
  } else if (type === "series" && id === CATALOG_SERIES) {
    source = seriesList;
    toMeta = metaOfSeries;
  } else {
    return { metas: [] };
  }

  let list = source;
  if (s) {
    const q = norm(s);
    list = list.filter((x) => norm(x.name).includes(q));
  }

  const page = list.slice(skip, skip + PAGE);
  const metas = page.map(toMeta);

  // LivePix SEMPRE no topo
  if (skip === 0 && (!s || donateQuery(search))) {
    metas.unshift(donateMeta(type));
  }

  return { metas };
});

// ---------------------------------------------------------------------------
// META
// ---------------------------------------------------------------------------
builder.defineMetaHandler(async ({ type, id }) => {
  if (id === DONATE_ID || id === "zintv:doacao") return { meta: donateMeta(type) };

  // Cinema de dominio publico
  if (id.startsWith("vyracine:cine:") || id.startsWith("zintv:cine:")) {
    const f = FILMS.find((x) => filmId(x) === id);
    if (!f) return { meta: null };
    return { meta: { ...metaOfFilm(f), links: DONATE_LINKS } };
  }

  // TV do Mundo
  if (id.startsWith("vyracine:mundo:") || id.startsWith("zintv:mundo:")) {
    const t = TV.find((x) => worldId(x) === id);
    if (!t) return { meta: null };
    return { meta: { ...metaOfWorld(t), links: DONATE_LINKS } };
  }

  if (!channels.length) await loadList();

  if (type === "tv") {
    // Radio
    const rr = radioRef(id);
    if (rr) {
      if (!radios.length) await loadRadios();
      const r = radios.find((x) => x.name === rr.name && x.url === rr.url);
      if (!r) return { meta: null };
      const m = metaOfRadio(r);
      return {
        meta: {
          ...m,
          background: m.poster,
          links: DONATE_LINKS
        }
      };
    }

    const ref = fromId(id);
    const c = ref && channels.find((x) => x.name === ref.name && x.url === ref.url);
    if (!c) return { meta: null };
    return {
      meta: {
        id: itemId(c.name, c.url),
        type: "tv",
        name: c.name,
        poster: c.logo || LOGO,
        posterShape: "square",
        description: `Canal ao vivo â€¢ ${c.group}`,
        genres: [c.group],
        links: DONATE_LINKS
      }
    };
  }

  if (type === "movie") {
    const ref = fromId(id);
    const m = ref && movies.find((x) => x.name === ref.name && x.url === ref.url);
    if (!m) return { meta: null };
    return {
      meta: {
        id: m.id,
        type: "movie",
        name: m.name,
        poster: m.poster || LOGO,
        posterShape: "poster",
        description: `Filme â€¢ ${m.group}`,
        genres: [m.group],
        links: DONATE_LINKS
      }
    };
  }

  if (type === "series") {
    const s = seriesList.find((x) => x.id === id);
    if (!s) return { meta: null };
    return {
      meta: {
        id: s.id,
        type: "series",
        name: s.name,
        poster: s.poster || LOGO,
        posterShape: "poster",
        description: `SÃ©rie â€¢ ${s.group}`,
        genres: [s.group],
        videos: s.videos,
        links: DONATE_LINKS
      }
    };
  }

  return { meta: null };
});

function parseImdbRequest(type, id) {
  if (type !== "movie" && type !== "series") return null;
  const raw = String(id || "");
  const m = raw.match(/^(tt\d+)(?::(\d+):(\d+))?$/i);
  if (!m) return null;
  return {
    imdbId: m[1].toLowerCase(),
    season: m[2] !== undefined ? Number(m[2]) : null,
    episode: m[3] !== undefined ? Number(m[3]) : null
  };
}

function parseHttpOnlyConfig(config) {
  if (!config) return false;
  if (typeof config === "string") {
    const s = config.toLowerCase().trim();
    if (!s) return false;
    if (s.includes("httponly=1") || s.includes("httponly=true") || s.includes("httponly=on")) return true;
    if (s.includes("directonly=1") || s.includes("directonly=true")) return true;
    if (s === "1" || s === "true" || s === "on") return true;
    // Stremio config may be JSON/base64-ish; try parse
    try {
      const decoded = decodeURIComponent(s);
      if (decoded !== s) return parseHttpOnlyConfig(decoded);
    } catch (_) {}
    try {
      if (s.startsWith("{")) return parseHttpOnlyConfig(JSON.parse(s));
    } catch (_) {}
    try {
      const b64 = Buffer.from(config, "base64").toString("utf8");
      if (b64 && b64 !== config && b64.toLowerCase().includes("httponly")) return parseHttpOnlyConfig(b64);
    } catch (_) {}
    return false;
  }
  if (typeof config === "object") {
    const v = config.httpOnly ?? config.directOnly ?? config.onlyHttp ?? config.http_only;
    if (v === true || v === "true" || v === "1" || v === 1 || v === "on") return true;
    // Stremio may nest config in {config:"..."} or pass query-like keys
    for (const [k, val] of Object.entries(config)) {
      if (String(k).toLowerCase().includes("httponly") && (val === true || val === "true" || val === "1" || val === "on")) return true;
    }
    return false;
  }
  return false;
}

function parseDebridConfig(config) {
  const out = { service: "", key: "" };
  const allowed = new Set(["realdebrid", "alldebrid", "premiumize", "debridlink", "torbox", "offcloud", "easydebrid", "putio"]);
  const pick = (obj) => {
    if (!obj || typeof obj !== "object") return;
    for (const [k0, v] of Object.entries(obj)) {
      const k = String(k0).toLowerCase().trim();
      const val = String(v ?? "").trim();
      if (!val) continue;
      if (!out.service && (k === "debridservice" || k === "debrid_service" || k === "debridprovider" || k === "debrid_provider")) out.service = val.toLowerCase();
      if (!out.key && (k === "debridkey" || k === "debrid_key" || k === "debridapikey" || k === "apikey" || k === "api_key" || k === "debrid_token")) out.key = val;
      if (!out.key && allowed.has(k)) { out.service = k; out.key = val; }
    }
  };
  const parseStr = (s) => {
    if (!s || typeof s !== "string") return;
    const raw = s.trim();
    if (!raw) return;
    try {
      if (raw.includes("%7B") || raw.includes("%22") || raw.includes("%3D")) {
        const dec = decodeURIComponent(raw);
        if (dec && dec !== raw) { parseStr(dec); }
      }
    } catch (_) {}
    try { if (raw.startsWith("{")) pick(JSON.parse(raw)); } catch (_) {}
    for (const name of allowed) {
      const m = raw.match(new RegExp(`(?:^|[|,&?])${name}=([^|,&/]+)`, "i"));
      if (m && !out.key) { out.service = name; out.key = decodeURIComponent(m[1]).trim(); }
    }
    const mSvc = raw.match(/(?:^|[|,&?])(?:debridservice|debridprovider)=([^|,&/]+)/i);
    const mKey = raw.match(/(?:^|[|,&?])(?:debridkey|debridapikey|apikey|debrid_token)=([^|,&/]+)/i);
    if (mSvc && !out.service) out.service = decodeURIComponent(mSvc[1]).trim().toLowerCase();
    if (mKey && !out.key) out.key = decodeURIComponent(mKey[1]).trim();
    try {
      const b64 = Buffer.from(raw, "base64").toString("utf8");
      if (b64 && b64 !== raw && (b64.includes("debrid") || b64.includes("realdebrid") || b64.includes("{"))) parseStr(b64);
    } catch (_) {}
  };

  if (typeof config === "string") parseStr(config);
  else if (config && typeof config === "object") {
    pick(config);
    if (typeof config.config === "string") parseStr(config.config);
  }
  if (out.service === "none" || out.service === "null" || out.service === "undefined") out.service = "";
  if (!allowed.has(out.service)) {
    // allow unknown? no
    if (out.service && !out.key) out.service = "";
  }
  if (!out.key) out.service = "";
  return out;
}

async function resolveImdbStreams(type, id, config, extra) {
  const req = parseImdbRequest(type, id);
  if (!req) return [];

  const debridA = parseDebridConfig(config);
  const debridB = parseDebridConfig(extra);
  const debrid = debridA.key ? debridA : debridB;
  // httpOnly expl?cito OU debrid configurado => s? HTTP direto
  const httpOnly = parseHttpOnlyConfig(config) || parseHttpOnlyConfig(extra) || !!(debrid.service && debrid.key);
  let meta = null;
  try {
    meta = await getMeta(type, req.imdbId);
  } catch (err) {
    console.error(`[meta] Cinemeta falhou para ${req.imdbId}: ${err.message || err}`);
  }

  const ctx = {
    type,
    imdbId: req.imdbId,
    season: req.season,
    episode: req.episode,
    meta,
    httpOnly,
    debrid
  };

  return resolveStreams(ctx);
}

// ---------------------------------------------------------------------------
// STREAM  (LivePix sempre em primeiro nos cat\u00e1logos VyraCine)
// ---------------------------------------------------------------------------
builder.defineStreamHandler(async ({ type, id, extra, config }) => {
  // O proprio botao de doacao
  if (id === DONATE_ID || id === "zintv:doacao") return { streams: [donateStream] };

  // IMDb (filmes/s\u00e9ries) -> fontes externas modulares
  const imdbReq = parseImdbRequest(type, id);
  if (imdbReq) {
    const streams = await resolveImdbStreams(type, id, config, extra);
    return { streams };
  }

  // Cinema de dominio publico (video real, sem tela preta)
  if (id.startsWith("vyracine:cine:") || id.startsWith("zintv:cine:")) {
    const f = FILMS.find((x) => filmId(x) === id);
    if (!f) return { streams: [{ ...donateStream }] };
    return {
      streams: [
        { ...donateStream },
        {
          name: "[Archive.org]\nMP4 Direto",
          title: `${f.name} (${f.year})\n\u26A1 Streaming HTTP direto \u2022 Dom\u00ednio p\u00fablico`,
          url: filmUrl(f),
          behaviorHints: { notWebReady: false, bingeGroup: "vyracine-cinema" }
        }
      ]
    };
  }

  // TV do Mundo (HLS oficial)
  if (id.startsWith("vyracine:mundo:") || id.startsWith("zintv:mundo:")) {
    const t = TV.find((x) => worldId(x) === id);
    if (!t) return { streams: [{ ...donateStream }] };
    return {
      streams: [
        { ...donateStream },
        {
          name: "[VyraCine TV]\nHLS Direto",
          title: `${t.name}\n${t.country} â€¢ sinal oficial`,
          url: t.url,
          behaviorHints: { notWebReady: false, bingeGroup: "vyracine-mundo" }
        }
      ]
    };
  }

  // Radio ao vivo
  const rr = radioRef(id);
  if (rr) {
    if (!radios.length) await loadRadios();
    const r = radios.find((x) => x.name === rr.name && x.url === rr.url);
    if (!r) return { streams: [donateStream] };
    return {
      streams: [
        { ...donateStream },
        {
          name: "[VyraCine R\u00e1dio]\nAo vivo",
          title: `${r.name}\n${radioQuality(r) || "Ãudio ao vivo"}`,
          url: r.url
        }
      ]
    };
  }

  if (!channels.length) await loadList();

  if (type === "series") {
    const url = episodeUrl.get(id);
    return { streams: [{ ...donateStream }, ...(url ? [{ name: "[VyraCine]\nCanal", title: "Assistir", url }] : [])] };
  }

  const ref = fromId(id);
  if (!ref) return { streams: [donateStream] };

  return {
    streams: [
      { ...donateStream },
      { name: "[VyraCine]\nCanal ao vivo", title: ref.name, url: ref.url }
    ]
  };
});

// ---------------------------------------------------------------------------
// START
// ---------------------------------------------------------------------------
(async () => {
  await loadList();

  const addonInterface = builder.getInterface();
  serveHTTP(addonInterface, { port: PORT, cacheMaxAge: 60 * 5 });
  console.log(`VyraCine addon rodando na porta ${PORT}`);

  // radios carregam em segundo plano (nao atrasam o boot)
  loadRadios().catch((e) => console.error("Erro ao carregar r\u00e1dios:", e.message));

  setInterval(() => {
    loadList().catch((e) => console.error("Erro ao atualizar lista:", e.message));
    loadRadios().catch((e) => console.error("Erro ao atualizar r\u00e1dios:", e.message));
  }, 30 * 60 * 1000);
})();

