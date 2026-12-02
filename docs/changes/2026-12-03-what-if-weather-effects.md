# What-if weather effects and cyclone preset response

## Score change

The public Everyone cyclone preview previously applied the score bridge to the paired Initial Spread Index (ISI) at hour 12. For the California fixture below, all five scenarios already had very low endpoint ISI, so most preset differences disappeared from the displayed score.

The public cyclone preview now uses the mean of 12 hourly ISI values per branch. Each branch advances its fine-fuel moisture state under its own hourly weather. The existing transform uses the two means:

```text
I_reference = mean(ISI_reference[1..12])
I_event = mean(ISI_event[1..12])
d = clamp(0.25 * log((1 + I_event) / (1 + I_reference)), -1, 1)
What-if = Reference * exp(d) / (1 - Reference + Reference * exp(d))
Difference = Float32(What-if - Reference)
```

For the public inland rain profile, the continuous intensity-conditioned R-CLIPER profile at landfall supplies the radial shape and amplitude. Relative inland decay comes from the two gauge fits already used in the engine: each band's rate at elapsed inland hour divided by its landfall rate. A smooth 54–74 kt blend connects those two decay ratios. The continuous blend and window mean are preview modeling choices. The archived hourly endpoint diagnostic, public forecast source, strict research/Pack 7 route, and fixed Difference color scale retain their existing behavior. The public result remains illustrative.

On the bundled November 2, 2026 00:00 UTC forecast (+12 h), the fixed California crossing had a Reference of 0.1860 at native grid index 233599 near Sacramento:

| Preset | Initial wind (kt) | Previous What-if | Updated What-if |
| --- | ---: | ---: | ---: |
| Tropical storm | 33.4 | 0.1153 | 0.1623 |
| Severe tropical storm | 47.6 | 0.1153 | 0.1609 |
| Hurricane | 63.6 | 0.1153 | 0.1604 |
| Severe typhoon | 80.7 | 0.1157 | 0.1608 |
| Super typhoon | 99.1 | 0.1163 | 0.1656 |

All four neighboring preset pairs differed by at least 0.001 on some native cells (2,156, 130, 625, and 2,773 cells respectively). Stronger wind and more rain can push the local illustrative score in opposite directions. This is a preset-wiring and resolution regression test; field calibration and blind validation remain separate.

## Visual behavior

- **Heavy rain:** a stationary blue footprint with a softly rippling outer edge, falling diagonal streaks, and expanding ground splashes. The user-painted mask anchors each splash.
- **Prescribed burn:** a stable dark red boundary marks the final footprint. An orange and gold front travels from the interior of each painted component toward its edge, follows the connected mask around erased holes, cools, and cycles.
- **Cyclone:** an evolving flat-color cloud mass follows the track clock. The cloud eye and bands change shape and opacity; separate track segments and markers retain the existing CMA wind colors. The generated cloud is an illustration separate from the wind/rain forcing footprint.
- Effects stay visible at lower opacity in What-if and Difference, clear in Reference, and stay static with reduced-motion enabled. The result selector and cell hover use the same labels.

Browser coverage lives in [counterfactual-effects-browser.mjs](../../tests/counterfactual-effects-browser.mjs). It drives the public UI against the bundled forecast and checks brush and eraser interaction, animation frames and loop, all cyclone presets, exact native-cell results, and narrow portrait and landscape viewports.
