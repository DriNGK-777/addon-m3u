# VyraCine Addon

Addon **VyraCine** para Stremio: **TV aberta, rádios, cinema grátis e TV do mundo**.

## O que ele faz

- Lista canais de TV aberta/pública brasileiros a partir de listas M3U (por padrão, iptv-org Brasil).
- Mostra os canais no Stremio, com logo, nome e grupo.
- Reproduz canais ao vivo.
- **🔛 Rádios ao Vivo**: rádios brasileiras via API pública Radio Browser (sem chave).
- **🎬 Cinema Grátis**: filmes em domínio público/licença livre do Archive.org (MP4).
- **🌍 TV do Mundo**: emissoras públicas/internacionais com HLS oficial aberto.
- **Catálogos de streamings**: fileiras de descoberta (Netflix, Globoplay, Max, Disney+, Prime Video, Pluto TV etc.) via dados públicos JustWatch (sem chave).
- **💀 Apoie o VyraCine**: card/link de apoio da comunidade.

> Os catálogos de streaming são só de **descoberta** (não entregam vídeo).

## Instalação no Stremio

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
4. Deploy e copie a URL pública `/manifest.json`

## Fontes de stream (IMDb)

quando um cliente Stremio pede `/stream/{type}/{imdbId}.json`, o addon resolve o título via Cinemeta e consulta fontes em paralelo (`Promise.allSettled`, timeout por fonte):
- **YTS** (filmes, torrent `infoHash`)
- **EZTV** (séries por temporada/episódio, torrent `infoHash`)
- **Archive.org** (MP4 HTTP direto)
- **Torrents-CSV** (fallback torrent `infoHash`)

Config do addon:
- `httpOnly` (`Somente links diretos (HTTP)`): retorna só streams HTTP diretos (sem `infoHash`).

## Configuração (variáveis de ambiente)

| Variável | Descrição |
|----------|-----------|
| `M3U_URL` | URL de uma lista M3U (opcional) |
| `M3U_URLS` | Várias listas separadas por vírgula (opcional) |
| `STREAMING_PROVIDERS` | Streamings nos catálogos (padrão: `nfx,gop,mxx,dnp,prv,ptv`) |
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

## Observações

- Só conteúdo aberto/público/oficial.
- No plano grátis do Render, primeira abertura pode demorar (cold start).
- Discord VyraCine: https://discord.gg/kRs8v4p7hy
