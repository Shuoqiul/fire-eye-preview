# Formula Preview and Pack 7 score staging

## Formula Preview

What-if operates at +12 h on the native 5 km grid. The ordinary public route uses the existing reference-weather calculation and labels its comparison **Illustrative**. A forecast with compatible same-issue physical inputs can supply **Preview** scores. Explicit research and certificate routes retain the published baseline when their required inputs are missing or incompatible. The three labels distinguish reference assumptions, research candidates, and blinded validation evidence.

Wind requires compatible raw and published baseline grids, publication weights and parameters, and the actual background wind. Rain requires hourly weather and fuel inputs for the two moisture trajectories. A moving cyclone uses both routes. The two fixed-canopy fuel replacements require fitted crop or cell responses from the eligible experiment. The bundled public release contains the baseline grid; private research exports stay outside the Cloudflare bundle.

For local wind testing, run `npm run research` and open `?research=1` on the loopback preview. The prepared October 27 sample includes the actual forecast input wind and a verified publication transform. Its single weather snapshot supports testing the wind route; rain and a fully coupled moving cyclone require hourly data.

An approved public Preview input file can be selected with the manifest member `scenario_preview: {path, sha256}`. Its path is `./pack7/<releaseId>/preview.json`, and its schema is `fire-eye/scenario-preview-v1`. The file carries `publicOptIn: true`, the +12 h issue and target UTC timestamps, `leadHours: 12`, release and source IDs, the pinned serving hashes, the grid and publication parameters, and the little-endian base64 fields described below. Optional `hourly` data has `count`, the FWI2025 `version`, distinct native `cells` encoded as float32 indices, and `values` holding 63 float32 values per listed cell. The first three are initial moisture %, accumulated rain mm, and dry hours. The remaining twelve groups are temperature °C, relative humidity %, HRRR-grid U and V in m/s, and hourly rain mm. Grid cells outside this weather coverage retain an available baseline and an unknown scenario value where edited. The build accepts only the exact manifest-bound, approved, digest-matched file below 24 MiB. The current bundle ships with the published baseline only.

## Certified route

A production manifest selects the certified route with a `pack7` member. For local certificate staging, `?pack7=1` looks for `pack7/staging-manifest.json` instead. Missing, mismatched, and out-of-domain cases retain the published baseline.

The manifest member and staging header both use this small object:

```json
{"path":"./pack7/example-release/cache.json","sha256":"<64 lowercase hex characters>"}
```

The cache has schema `fire-eye/pack7-cache-v2`, an explicit `publicOptIn: true`, and the active +12 h source, native EPSG:5070 grid, times, and serving hashes. It carries the offline blind report's runtime certificate and publication parameters. Its base64 arrays are row-major little-endian float32 `raw`, `published`, `weights`, and the applicable `u`, `v`, or `fuel` fields; `mask` is unsigned byte. The browser checks the digest, grid, times, serving version, and raw-to-published arithmetic. The build copies only the nominated cache and optional staging header.

- High-wind scoring uses the drawn corridor and actual aligned HRRR U/V. The corridor, width, speed, dates, and displacements must lie in the verified scope.
- Fuel scoring changes one explicitly identified native cell, using the verified current category: `186->102` or `146->121`, with canopy fixed.
- Rain, full cyclone tracks, and other uncertified events stay at the released map in this mode. A stationary vortex benchmark covers only a prescribed wind perturbation, separately from the joint cyclone score.

The publisher stages only approved routine release fields; research replays and private exports stay local. This branch contains the calculation and binding, without a public certificate or public forecast cache.
