# Crop Suitability & Planting Recommendation Model

### Product Requirements Document

**Status:** Draft v1 **Audience:** Demo/pitch-ready build, with a path to real smallholder-farmer use

---

## 1. Problem

Farmers sometimes plant crops that are poorly suited to their soil or environmental conditions, leading to avoidable yield loss. Most smallholder farmers have no practical access to soil testing or agronomic data to inform planting decisions, and existing data sources (lab soil tests, extension officers) are slow, expensive, or geographically limited.

## 2. Goal

Build a free, mobile-web tool that lets a farmer select a location (via map or current GPS) and immediately see:

- Which crops are well-suited to that location's soil and climate
- How well a *specific* crop of their choosing would do there
- What to do about any fixable gaps (e.g. low nitrogen, acidic soil)

All on a $0 infrastructure budget, using free/open data sources only.

## 3. Non-goals (v1)

- No machine learning model / no training pipeline. Suitability is computed via rule-based scoring against known agronomic requirement ranges — not learned from outcome data, because no labeled outcome dataset exists yet.
- No farm-level soil test replacement claim. Soil data is a modelled estimate (iSDAsoil, 30m resolution) — the app will say so, not present it as lab-grade.
- No SMS/USSD channel in v1 (explicitly deferred — see Section 8).
- No market price / pest-risk / yield-prediction features in v1.

## 4. Target user (v1)

Primary: **demo/pitch audience** — needs to see a credible, working, visually clear product. Designed with a real path toward: **Nigerian smallholder farmers**, directly, on basic Android phones with inconsistent data connectivity.

This means v1 should look and feel legitimate to an outside evaluator, while every design decision (data cost, UI simplicity, language of recommendations) stays realistic for an actual farmer user, not just a demo.

## 5. Platform

**Mobile web**, optimized for basic Android browsers. Not a native app (avoids app-store friction and install barriers). Desktop should still render usably but is not the design target.

## 6. Core features (v1)

### 6.1 Location input — map + GPS

- "Use my location" button → browser Geolocation API (`navigator.geolocation`) gets lat/lon with one tap. Free, no key required.
- Fallback / manual adjustment: an interactive map (Leaflet.js + OpenStreetMap tiles — free, no API key, no usage cost) centered on detected location. Farmer taps or drags a pin to the exact field location if different from their current position.
- Output: a single `{lat, lon}` pair feeds the rest of the pipeline.
- **Why not Google Maps:** requires a billing-enabled API key and has a cost ceiling — avoided to keep infrastructure at $0.

### 6.2 Data fetch layer

- **Soil data:** iSDAsoil API (free, Africa-specific, 30m resolution) — pH, nitrogen, organic carbon, phosphorus, potassium by lat/lon.
- **Weather data:** NASA POWER API (free, no key) — historical rainfall and temperature patterns for the location.
- **Planting windows:** FAO Crop Calendar — static reference data, bundled locally (not a live API call).
- Fetched soil/weather values are cached per location to avoid redundant calls and stay within free-tier rate limits.

### 6.3 Crop suitability scoring (rule-based, not ML)

- Each crop has a defined agronomic requirement range (pH, nitrogen %, organic carbon %, seasonal rainfall, mean temperature), sourced from FAO EcoCrop / IITA guidance.
- A trapezoidal scoring function compares each fetched value against the crop's ideal range, producing a 0–1 score per parameter.
- A weighted composite score (pH and rainfall/temp weighted highest, since they're not farmer-fixable) produces a High / Moderate / Low suitability label per crop.
- **Hard-fail rule:** a crop scoring 0 on pH, rainfall, or temperature is capped at "Low" regardless of other parameters — climate/pH mismatches aren't fixable with inputs, so they shouldn't be averaged away by good nutrient scores.
- Initial crop set: Maize, Cassava, Rice (upland), Wheat, Sorghum, Cowpea, Yam — to expand with Tomato, Pepper, Groundnut, Millet early post-launch as common smallholder crops.

### 6.4 "What's best to grow here" — ranked list view

- For a selected location, show all evaluated crops ranked High → Low by composite suitability score.
- This is the default/primary view a farmer sees after selecting a location — answers "what should I plant" without the farmer needing to ask about a specific crop.

### 6.5 "Will crop X grow well here" — single-crop query

- A search/dropdown lets the farmer pick one specific crop (e.g. "tomato") and get the same scoring output for just that crop.
- Same scoring engine as 6.3 — no additional logic, just a different entry point.

### 6.6 Gap-based recommendations

- For any crop scoring below \~0.9 on a given parameter, the app surfaces what's wrong and what to do about it:
  - Low pH → lime application guidance
  - High pH → sulfur/organic matter guidance
  - Low nitrogen → fertilizer type/rate or legume rotation
  - Low organic carbon → compost/manure incorporation guidance
  - Rainfall mismatch → irrigation need or planting-window shift
  - Temperature mismatch → flagged as non-fixable; suggests choosing a better-suited crop instead
- Recommendations are shown per-crop, attached to the ranked list and the single-crop view.

### 6.7 Planting period guidance

- Once a crop is selected/scored, show its recommended planting window for the region from the FAO Crop Calendar (static lookup, not live-fetched).

## 7. Technical architecture summary

| Layer | Choice | Cost |
| --- | --- | --- |
| Map | Leaflet.js + OpenStreetMap tiles | Free, no key |
| Geolocation | Browser Geolocation API | Free |
| Soil data | iSDAsoil API | Free |
| Weather data | NASA POWER API | Free |
| Planting calendar | FAO Crop Calendar (bundled static data) | Free |
| Scoring logic | Rule-based trapezoidal scoring (server-side or client-side JS) | Free — no GPU/training cost |
| Hosting | Free-tier static/serverless host (e.g. Vercel/Netlify/Render) | Free at v1 traffic levels |

No paid API, no ML training pipeline, no billing-gated service in the critical path for v1.

## 8. Explore / backlog (not in v1)

Roughly ordered by effort vs. value — revisit after v1 has real usage data:

**Near-term candidates:**

- Place-name location search (geocoding via free Nominatim/OSM) as an alternative to map-tapping
- Manual soil-value override — let a farmer with a real lab soil test enter their own numbers instead of the modelled estimate
- Side-by-side multi-crop comparison view

**Medium-term:**

- Multi-year rainfall trend view (NASA POWER has historical depth — show volatility, not just a single-season average)
- Variety-level recommendations (e.g. drought-tolerant maize variety suggestions, if sourceable from IITA)
- Cost estimates attached to recommended amendments (e.g. \~₦/ha for lime) — cost is often the real constraint, not awareness
- Local language support (Yoruba, Hausa, Igbo)

**Longer-term / exploratory:**

- SMS/USSD access channel — likely the highest-impact addition for real rural farmer adoption, deferred from v1 due to added infrastructure complexity
- Pest/disease risk layer (climate + crop combination risk flags)
- Market price integration — pairs suitability with "is there a buyer," turning this into a full planting decision tool, not just an agronomy tool
- Yield outcome feedback loop ("did this work for you?") — the mechanism by which a real ML model could eventually be justified, once real outcome data exists

## 9. Key risks / honesty notes

- iSDAsoil is a *modelled* 30m soil map, not a lab test — accuracy at exact farm-plot scale is inherently uncertain. The product should state this plainly rather than imply lab-grade precision.
- Crop requirement ranges are starting estimates from FAO EcoCrop/IITA guidance and should be sanity-checked against regional agronomic sources before being treated as final, especially for marginal crops in Oyo State (e.g. wheat).
- No labeled outcome dataset exists yet — composite suitability scores are agronomic estimates, not predictions validated against real yield outcomes. This should not be oversold as more certain than it is, particularly to the demo/pitch audience.
