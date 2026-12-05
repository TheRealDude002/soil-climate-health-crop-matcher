# Crop Match — soil & climate crop suitability

A free mobile-web tool for smallholder farmers anywhere in Africa (it started in Nigeria). Tap "Use my location"
(or choose on the map) and see which crops suit the farm, when to plant them
and what to fix. Farm details (rain, pH, nutrients) and an optional lab
soil-test form sit at the end of the page. See the PRD: [`Crop Suitability & Planting Recommendation Model — PRD.md`](./Crop%20Suitability%20&%20Planting%20Recommendation%20Model%20—%20PRD.md).

No build step, no framework, no paid services. Plain HTML/CSS/ES modules so
it stays light on basic Android phones.

## Run locally

```sh
npm run dev                    # node tools/dev-server.mjs
```

Open http://localhost:5173. The dev server runs the `api/` functions like Vercel
does and reads secrets from `.env.local` (git-ignored), e.g. `PEXELS_API_KEY`.
Without iSDAsoil credentials, soil comes from the built-in grid (fallback layer 6).

```sh
npm test                       # scoring, recommendation and grid tests
```

## How it works

1. **Location** — GPS (`navigator.geolocation`), a town/village search, or tap/drag a pin on a Leaflet + OpenStreetMap map.
   Search is type-ahead, like a ride-hailing app: results update as each letter is typed (towns, villages, districts and postcodes in any African country, settlements ranked first, each result showing its country, recent places remembered). It uses [Photon](https://photon.komoot.io) (OpenStreetMap data, built for search-as-you-type; free under fair use, no availability guarantee) through `api/geocode.js`, which caches answers on the CDN for 30 days so popular prefixes never reach Photon. The app waits ~250 ms between letters and cancels stale requests. Nominatim is not used: its policy forbids search-as-you-type. Postcodes are only partly mapped in OpenStreetMap, so some find nothing. To switch provider (e.g. a self-hosted Photon), set `GEOCODER_URL` in Vercel.

   Search is tuned for addresses as people give them (Nigerian ones especially): places near the farmer's last pin rank first (position rounded to ~50 km), common spellings are tried (Oshogbo/Osogbo), and directions such as "Odumosu Street off Aroyewun", "by", "near" or "opposite" are split: the landmark is found, then the street within 5 km of it. When a street is not in OpenStreetMap, the landmark or area is shown with a note, and picking it opens the map so the pin can be moved. Missing streets can be added at openstreetmap.org; they appear after Photon's next data update.
2. **Climate** — NASA POWER monthly climatology (2001–2025): rainfall and temperature. Cached on the phone.
3. **Country and seasons** — the farm's country is found on the phone from bundled Natural Earth borders (`js/countries.js`, `data/countries-africa.json`, ~100 KB). Rainy seasons come from the farm's own monthly rain (`rainySeasons` in `js/scoring.js`): a month is wet when it has at least ~2.2 mm of rain per °C of mean temperature (55 mm at 25 °C, 35 mm in cool highlands, never under 30 mm); runs of wet months are seasons, read round the year end, and split in two at a clear mid-season dip. So it finds one season in Kano, two in Lagos, Accra and Kenya (long rains first), southern-summer rain in Malawi, winter rain in the Western Cape, and none in a desert. A rainfall zone (wet / moderately wet / fairly dry / dry) is still shown.
4. **Soil** — layered fallback chain (first that answers wins; each value is labelled with its source):

   | # | Layer | Where |
   |---|-------|-------|
   | 1 | Farmer's own soil test | form in the app |
   | 2 | Saved on this phone | localStorage (earlier iSDAsoil answers) |
   | 3 | Saved on the server | Vercel CDN cache + in-memory cache |
   | 4 | iSDAsoil live (30 m) | `api/soil.js` logs in server-side |
   | 5 | iSDAsoil nearby points (~300 m) | `api/soil.js` |
   | 6 | Built-in grids, offline: Nigeria (~1 km), then all of Africa (~9 km) | `data/soilgrid/`, `data/soilgrid-africa/` |
   | 7 | Regional averages (Nigeria only) | `js/regional.js` |
   | 8 | Climate only | — |

5. **Scoring** (`js/scoring.js`) — rule-based, not ML:
   - Trapezoid score 0–1 per factor against the crop's ranges (`js/crops.js`). Nutrients are one-sided.
   - Rainfall and temperature are measured over the crop's actual growing cycle from its planting month; the best planting window is chosen.
   - Weighted average: pH, rain, temperature 0.22 each; nitrogen, organic carbon 0.12; phosphorus, potassium 0.05; soil depth and soil type 0.08 each. Missing factors are left out and the weights re-normalised.
   - **The land** (from iSDAsoil only): depth to rock is scored against each crop's FAO EcoCrop depth class, and the USDA texture class (sandy / loamy / clay) against the soils the crop prefers. Stones and slope are shown in "About your farm" with advice, but not scored.
   - High ≥ 0.75, Moderate ≥ 0.5, Low below.
   - **Caps:** rain or temperature scoring 0 or below 0.5 → Low (cannot be fixed). pH scoring 0 → Low; pH below 0.5 → at most Moderate (lime can correct it). Rock too shallow for the crop's roots (depth scoring 0) → Low.
   - Dry-season irrigated crops are listed separately ("Dry season, with irrigation"), with rainfall not scored. In a desert (no rainy season) every detailed crop is offered with irrigation, and temperature picks the month.
6. **Crops** — two levels:
   - **Detailed (11)**, in `js/crops.js`: hand-set ranges, crop-specific fertiliser advice, and planting rules applied to the farm's own seasons (`PLANTING`): e.g. maize at the start of the rains plus a late planting where the season is long; sorghum and cowpea timed to ripen as the rains end; yam just before the rains; wheat rain-fed only where the season is cool, otherwise in the dry season with irrigation. Across Nigeria inland these give the FAO crop calendar months the app used before, mostly within a month; on the coast (Lagos), where two seasons are now found, sorghum and cowpea move to the start of each season.
   - **General estimate (~1,100)**, in `data/crops-extended.json`, from the FAO EcoCrop database (`js/extended.js`). Temperature, rain and pH ranges per species; nutrient needs come from EcoCrop's soil-fertility class. EcoCrop rainfall ranges are yearly totals, so they are compared with the year's rain. Planting time is worked out from the farm's own rains. Trees and long-lived crops are judged on the whole year.
   - **Common crops per country**: each country's 25 most-grown crops by harvested area (FAOSTAT, average of the last three years) are ranked with every result next to the detailed crops, e.g. tea and coffee in Kenya, teff in Ethiopia, sunflower and canola in South Africa. Nigeria also keeps its hand-picked list (local vegetables FAOSTAT does not list). `data/crops-common.json`, ~60 KB. The full list loads only when you search ("Check another crop").
   - **Local names** in the farm's country's languages (Swahili in Kenya, Zulu, Xhosa, Afrikaans, Sotho and Tswana in South Africa, Amharic, Oromo and Tigrinya in Ethiopia…), up to three under each crop and all searchable. From Wikidata (`data/names/<language>.json`, 38 languages, 165 KB in all); the phone loads only its country's files (`js/locale.js`). Nigeria keeps its hand-checked Yoruba / Hausa / Igbo names. Coverage varies: Swahili, Amharic and Afrikaans are good; Zulu and Xhosa are thin.
   - Within a label, detailed crops rank above general estimates, because EcoCrop's broad ranges make perfect scores easy.
7. **Advice** (`js/recommendations.js`) — any factor below 0.9 gets plain-language advice: lime rates, fertiliser bags/ha, manure, irrigation, or "can't be fixed — try these crops instead".

## Deploy (Vercel)

1. Import this GitHub repo in Vercel. No build command or framework needed.
2. Create a free iSDAsoil account: https://www.isda-africa.com/isdasoil/
3. In the Vercel project settings, add environment variables `ISDA_USERNAME` and `ISDA_PASSWORD`. They stay on the server; the phone never sees them.
4. Until they are set, `/api/soil` returns 503 and the app uses the built-in grid.
5. Optional: add `PEXELS_API_KEY` (free from https://www.pexels.com/api/) for crop photos from Pexels. Without it, photos come from Wikimedia Commons.

Vercel's free Hobby plan is for non-commercial use — fine for the demo/pitch; an
organisation serving farmers may need the Pro plan or a move to Netlify.

## Crop photos

Photos are looked up for whichever crops appear in a result, not stored in the repo
(`api/photo.js`, `js/photos.js`, `js/photo-sources.js`):

1. Pexels search (free licence, credit not required but given), if `PEXELS_API_KEY` is set.
2. Wikimedia Commons: the lead photo of the Wikipedia article for the crop's
   scientific name, or a Commons photo search when the lead image is a botanical
   drawing. Freely licensed; every photo links to its Commons page for credit.

**Common crops are pre-built.** `data/photos.json` (~30 KB, ~7 KB gzipped) holds
the photo answers for the 11 detailed crops and every country's common crops, so
the app skips the lookup and starts downloading those photos at once. Rebuild it
with `npm run build:photos` (uses `PEXELS_API_KEY` from `.env.local`; the key is
not written into the file). Pexels picks are only accepted when the photo's
description names the crop and isn't a dish, jar or pot plant; a few ambiguous
crops (plantain, rubber, sesame...) have their own search terms.

Other crops' answers are cached on the Vercel CDN and on the phone for 30 days.
The images themselves are kept by the service worker (up to 300, cache-first),
so a photo seen once shows instantly afterwards, even offline.
Sizes are kept small for mobile data: ~120 px list thumbnails, 500 px cards,
~960 px for the hero only. Crops without a photo get a coloured tile with their initial.

## Rebuilding the extended crop list

```sh
npm run build:ecocrop                    # downloads EcoCrop_DB.csv from OpenCLIM
npm run build:ecocrop -- path/to/EcoCrop_DB.csv
```

Source: FAO EcoCrop (2,568 species), as published in
[OpenCLIM/ecocrop](https://github.com/OpenCLIM/ecocrop). Spot-checked against
the parameter file in the `Recocrop` R package: maize, cassava, cacao and okra
match exactly; a few species (e.g. cowpea) differ between EcoCrop editions.
Nigerian local names, groups and the common-crop list live in
`tools/build-ecocrop.mjs` and need review by native speakers.

**Licence not yet confirmed.** FAO's default for its statistical databases is
CC BY 4.0, but no page confirms it for EcoCrop (FAO retired the original site
around 2015), and the older GAEZ user agreement was personal and
non-transferable. Confirm with FAO (copyright@fao.org) before a public launch.

## Rebuilding countries, names and common crops

```sh
npm run build:countries   # Natural Earth 1:50m borders -> data/countries-africa.json
npm run build:names       # Wikidata crop names -> data/names/*.json (after build:ecocrop)
npm run build:common      # FAOSTAT harvested area -> data/crops-common.json (after build:ecocrop)
```

All three read their sources in memory and write only the small app files. The
languages per country are in `LANGUAGES` in `js/countries.js`; FAOSTAT items are
matched to EcoCrop species in `tools/build-common.mjs`.

## Rebuilding the offline soil grids

```sh
npm install
npm run build:soilgrid
```

Reads iSDAsoil's open Cloud-Optimized GeoTIFFs on AWS with HTTP range requests
only (not the 25–57 GB full files) and takes the median per cell:

- Nigeria: ~960 m overview, 0.01° cells, 1°×1° tiles (~50 KB each, 6.4 MB in all).
- Africa: ~7.7 km overview, 1/12° cells, 10°×10° tiles (~72 KB each, 3.2 MB in all).

A phone only downloads the tile it needs, and the service worker keeps it for offline use.

Note: iSDAsoil's metadata says nitrogen is stored as `expm1(x/10)`, but that
gives impossible values; `expm1(x/100)` gives realistic 0.3–2 g/kg and is what
`js/soilgrid.js` uses.

## Honesty notes

- Soil values are modelled estimates (iSDAsoil 30 m, or ~1 km / ~9 km for the built-in grids), not lab tests. The app says so on every result.
- "General estimate" crops use broad, species-level EcoCrop ranges, not Nigerian varieties. Some are clearly off (e.g. EcoCrop says fluted pumpkin needs ~1,900 mm of rain a year, which marks it Low in Ibadan, where it is widely grown). Common Nigerian crops should get agronomist-checked ranges over time.
- Planting months come from rainfall alone; local practice also depends on varieties, altitude and markets. Wikidata crop names are crowd-sourced and some may be wrong or rare.
- Crop ranges, planting windows, fertiliser rates and local crop names are starting estimates from FAO EcoCrop / FAO crop calendar / IITA guides. They need an agronomist's review before real farmers rely on them.
- NASA POWER is coarse (~0.5°) and under-reports rain in some places (e.g. the Jos plateau), so zones are named by rainfall, not geography.
- Scores are agronomic estimates, not yield predictions.

## Data credits

- Soil: iSDAsoil — Hengl et al. (2021), *Sci Rep* 11:6130, CC-BY 4.0
- Climate: NASA POWER (power.larc.nasa.gov)
- Crop requirements: FAO EcoCrop database, via OpenCLIM/ecocrop
- Map: © OpenStreetMap contributors, Leaflet
- Country borders: Natural Earth (public domain)
- Crop names: Wikidata (CC0)
- Most-grown crops: FAOSTAT, Crops and livestock products (CC BY 4.0)
