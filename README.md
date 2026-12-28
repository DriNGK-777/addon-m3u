# VyraCine Addon

Addon **VyraCine** para Stremio: **TV aberta, r?dios, cinema gr?tis e TV do mundo**.

## O que ele faz

- Lista canais de TV aberta/p?blica brasileiros a partir de listas M3U (por padr?o, iptv-org Brasil).
- Mostra os canais no Stremio, com logo, nome e grupo.
- Reproduz canais ao vivo.
- **?? R?dios ao Vivo**: r?dios brasileiras via API p?blica Radio Browser (sem chave).
- **?? Cinema Gr?tis**: filmes em dom?nio p?blico/licen?a livre do Archive.org (MP4).
- **?? TV do Mundo**: emissoras p?blicas/internacionais com HLS oficial aberto.
- **Cat?logos de streamings**: fileiras de descoberta (Netflix, Globoplay, Max, Disney+, Prime Video, Pluto TV etc.) via dados p?blicos JustWatch (sem chave).
- **?? Apoie o VyraCine**: card/link de apoio da comunidade.

> Os cat?logos de streaming s?o s? de **descoberta** (n?o entregam v?deo).

## Instala??o no Stremio

Depois do deploy no Render, adicione no Stremio:

```
https://SEU-SERVICO.onrender.com/manifest.json
```

## Deploy no Render (conta nova)

1. Render -> New -> Web Service
2. Conecte o repo GitHub deste addon
3. Config:
   - Runtime: `Node`
   - Build Command: `npm install`
   - Start Command: `npm start`
4. Deploy e copie a URL p?blica `/manifest.json`

## Fontes de stream (IMDb)

Quando um cliente Stremio pede `/stream/{type}/{imdbId}.json`, o addon resolve o t?tulo via Cinemeta e consulta fontes em paralelo (`Promise.allSettled`, timeout por fonte):
- **YTS** (filmes, torrent `infoHash`)
- **EZTV** (s?ries por temporada/epis?dio, torrent `infoHash`)
- **Archive.org** (MP4 HTTP direto)
- **Torrents-CSV** (fallback torrent `infoHash`)

Config do addon:
- `httpOnly` (`Somente links diretos (HTTP)`): retorna s? streams HTTP diretos (sem `infoHash`).

## Configura??o (vari?veis de ambiente)

| Vari?vel | Descri??o |
|----------|-----------|
| `M3U_URL` | URL de uma lista M3U (opcional) |
| `M3U_URLS` | V?rias listas separadas por v?rgula (opcional) |
| `STREAMING_PROVIDERS` | Streamings nos cat?logos (padr?o: `nfx,gop,mxx,dnp,prv,ptv`) |
| `LOGO_URL` | Logo do addon (opcional) |
| `DONATE_URL` | Link de apoio (opcional) |

Exemplos de M3U Brasil:
- `https://iptv-org.github.io/iptv/countries/br.m3u`

## Rodar localmente

```bash
npm install
npm start
```

Abra: `http://127.0.0.1:7000/manifest.json`

## Observa??es

- S? conte?do aberto/p?blico/oficial.
- No plano gr?tis do Render, primeira abertura pode demorar (cold start).
- Discord VyraCine: https://discord.gg/kRs8v4p7hy
