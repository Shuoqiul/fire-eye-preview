# Cyclone legend and paired score diagnostic

Hurricane shows the seven NOAA sustained-wind bands in an arrow along the bottom of the map. Other events use the existing map without that scale. Weather, score, and landfall formulas retain their previous behavior.

## Landfall display

The public Everyone scenario starts inland decay after the center crosses the coastline. In the six-point California crossing below, the Hurricane preset landed at 8.17 h and about 38.26° N. The maximum sustained wind was 63.56 kt (73.15 mph) just before landfall, 57.21 kt (65.83 mph) immediately after, and 43.09 kt (49.59 mph) at hour 12. All three values occupy the same tropical-storm display band. A default track that remains offshore has no landfall clock.

The decay formula and coefficients come from Equation 3 and Table 2 of [Kaplan and DeMaria (2001)](https://rammb-data.cira.colostate.edu/ships/docs/2001_JAMC_Kaplan_inland-wind.pdf). Their northern sample covered mainly New England; using its parameters on a California route demonstrates implementation behavior. Validation on that geography is a separate question.

## Wind and rain as separate inputs

The following audit used the bundled forecast issued 2026-11-02 00:00 UTC and its +12 h grid, with 26,922 scored cells in the same modeled footprint. The track was `[[-128.1,33.1],[-126.9,34.65],[-125.25,36.12],[-123.7,37.75],[-122.2,39.02],[-119.9,39.44]]`. The Reference mean was 0.03120. Public preview forcing uses default reference weather (25 °C, 30% relative humidity, 10 km/h, zero background rain, initial FFMC 85). Each diagnostic disables the corresponding hourly driver inside the engine while keeping the original event geometry, paired grid, and published Reference. The engine was instrumented locally for this check; the published code still uses both drivers.

| Preset | Wind-only mean difference | Rain-only mean difference | Wind + rain mean difference |
| --- | ---: | ---: | ---: |
| Tropical storm (33.43 kt) | +0.00059 | −0.00257 | −0.00256 |
| Super typhoon (99.14 kt) | +0.01254 | −0.00285 | −0.00235 |

The branches compare experiments rather than additive terms. Rain wets fine fuels; a given wind increase then acts on a different fine-fuel moisture state. Windthrow, fuel accumulation, and delayed effects are outside the present formula. The within-model contrast shows a wind sensitivity and explains the near tie; it supplies no field calibration for the magnitude or ranking of published-score changes. The paired score bridge uses a fixed, illustrative log-odds coefficient. Its accuracy requires held-out comparisons using the same 12 h endpoint.
