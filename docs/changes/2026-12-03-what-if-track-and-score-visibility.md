# What-if score visibility and cyclone track styling

- Rain and prescribed-burn effects are drawing previews. Starting a simulation clears the effect canvas, including the burn perimeter, and the canvas stays hidden in Reference, What-if, and Difference until the user edits the event.
- Rain density selects progressively more geographic splash stations as the rain total rises. The 0.8 in preset retains the previous density; 1.0 in adds stations at the same fall speed. The drawing and score formulas are unchanged.
- The cyclone route uses draggable colored dots and lines. Its color depends on the modeled sustained wind at each displayed location. The score continues to use the same inputs and formulas. The animated cyclone uses rotating groups of puffs and independently timed outer particles that emerge and shrink away, following the existing track clock.

## Track palette

RGB was sampled directly from the [NOAA Science On a Sphere colorbar JPEG](https://sos.noaa.gov/ftp_mirror/atmosphere/hurricane_tracks/cumulative/color_bar.jpg), the image cited in section 5 of the design brief. The JPEG is 358 × 620; the coordinates below select the unprinted fill in each row. The color labels apply to the map display, while preset names and values retain their existing definitions. Gray is the separate display state for 0 kt.

| Class | Minimum mph | Pixel (x, y) | HEX |
| --- | ---: | --- | --- |
| TD | 0 | (96, 580) | `#5dbaff` |
| TS | 39 | (96, 518) | `#01faf4` |
| Cat 1 | 74 | (96, 419) | `#ffffcd` |
| Cat 2 | 96 | (96, 357) | `#fee775` |
| Cat 3 | 111 | (96, 294) | `#ffc140` |
| Cat 4 | 131 | (96, 231) | `#ff8f21` |
| Cat 5 | 156 | (96, 167) | `#ff6060` |

[Browser acceptance](../../tests/counterfactual-effects-browser.mjs) covers the rain particle counts at a fixed shape and time, score-only views, particle animation, single-point and whole-track dragging, released-grid scores, and narrow viewports.

At a fixed frame and zoom in the desktop brush fixture, Chromium drew 72, 132, 191, 255, and 313 rain streaks or splashes for the five presets from 0.2 to 1.0 in. The California cyclone score regression retained all five values from the preceding release.
