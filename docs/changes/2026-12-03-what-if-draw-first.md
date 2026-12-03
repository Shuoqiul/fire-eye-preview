# Draw-first hurricane setup

Selecting Hurricane opens an empty path brush. Presets set the storm strength while the draft waits for a track. The first confirmation creates the six-point route and enables simulation; canceling the first drawing leaves the draft empty.

The cyclone track, cloud animation, and map-bottom wind legend stay hidden while the path brush is active. Canceling a redraw restores the last confirmed path. The drawing toolbar has exclusive use of the bottom of the map while drawing.

The public and research scoring routes receive the same normalized hurricane inputs after confirmation. [Browser coverage](../../tests/counterfactual-effects-browser.mjs) checks the empty and confirmed states, redraw, cancellation, and forecast-score regressions.
