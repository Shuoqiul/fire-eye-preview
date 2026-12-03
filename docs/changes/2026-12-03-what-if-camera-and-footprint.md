# What-if camera and footprint score

Opening What-if or resizing its drawer preserves the map center and zoom. The first wind draft starts at the current map center. The seven NOAA sustained-wind swatches stay in the header for Hurricane; other events keep the header compact.

The What-if layer uses the scenario score color at each changed native 5 km cell. Its coverage now increases with the magnitude of the paired change, so the released layer beneath it contributes less color where the scenario materially lowers the score. The forecast stays visible outside changed cells. The Difference scale and scoring formulas keep their previous values.

The result drawer shows three arithmetic means over the same finite, paired footprint cells: Reference, What-if, and signed Difference. This includes valid cells with zero change and excludes missing cells. The number of paired cells is available on the Footprint mean label. A public route entirely offshore beyond the scored grid shows an empty footprint.

For a default California coast route in the desktop browser fixture (bundled 2026-11-02 00:00 UTC release, +12 h), Tropical storm and Super typhoon had the same footprint mean Reference (0.0412). Their mean What-if scores were 0.0341 and 0.0399, respectively, with mean differences of −0.0071 and −0.0013. The fixed Sacramento grid-cell fixture retained its five distinct score values.

Twelve rotating particle bands replace the three broad spiral arms. The particles share the same light color and opacity; particle spacing, overlap and the lower population near the edge create the density falloff. The burn preview scales the flame and ember opacity by the treatment fraction and age while keeping the final boundary constant.

[Headless browser acceptance](../../tests/counterfactual-effects-browser.mjs) covers the opening and resize camera, mean arithmetic, both ends of the default cyclone preset range, offshore coverage, animated rain and burn, the seven-color legend, and portrait and landscape phone layouts.
