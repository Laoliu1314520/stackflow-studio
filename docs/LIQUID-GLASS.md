# Liquid Glass: how it is rendered

This describes the rendering of the interface material introduced in 2.0: what is computed, where, and how it is checked. What it cannot do is in [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md).

## The idea in one paragraph

Every glass surface is an element with `backdrop-filter: url(#filter)`. The filter is an SVG displacement (`feDisplacementMap`) whose map is a small picture computed for that surface's exact size, corner radius and bezel: for each point of the surface it says how far, and in which direction, the backdrop is to be taken from. The browser engine (Chromium, inside Electron) applies it to the live backdrop every time the backdrop changes. So the bending follows the geometry of the surface, and whatever moves behind the glass is bent as it moves. Nothing is captured, pre-rendered or faked with a blur.

## The pieces

| File | What it is |
|---|---|
| `src/shared/liquid.ts` | The optical model, with no dependency on a window: the material and its presets, the three weights, the five rendering levels, the displacement field, the map, and the markup of the filter. Unit-tested in `tests/liquid.test.ts`. |
| `src/renderer/liquid/engine.ts` | The engine: finds the glass surfaces of the document, measures them, makes one filter per size and weight, hands each surface its filter, keeps that up to date, and drives the optics on hover, press and resize. |
| `src/renderer/liquid/liquid.css` | The light on the material: rim, shading, body tint, sheen, shadow, the three weights, the adaptation to a declared backdrop, the thin controls. |
| `src/renderer/liquid/Lab.tsx` | The settings controls (Settings > Glass) and the material laboratory. |
| `tests/e2e/glass.mjs` | The acceptance tests: screenshots of the real window, measured. |

## The optical model (`shared/liquid.ts`)

- **Shape.** A surface is a rounded rectangle. For any point, a signed distance function gives how far inside the edge it lies and the outward normal there (which turns through the corners).
- **Bezel as a lens.** Within the bezel (its width comes from Depth and Bezel width) the height of the glass follows a rounded profile `h(u) = (1 - (1 - u)^p)^(1/p)`, `u` from the edge (0) to the body (1); Splay sets `p`. For 49 samples across the bezel: the slope of the surface gives the angle of incidence, Snell's law the angle inside the glass (refractive index 1.5 by default, adjustable from 1.0 to 2.0), Snell's law again the angle on leaving, and the thickness of the glass and of the gap below it the sideways distance the ray has travelled. That gives the shape of the fall-off from rim to body.
- **Size and safety.** The table is scaled by Refraction and Depth, then limited so that the shift never falls faster than 0.66 pixels per pixel across the bezel: a lens that folded the backdrop over itself would show it mirrored and torn.
- **Field.** The shift at a point is the table value at its depth, along the inward normal, plus a small radial term that enlarges the body (Magnification). It is strongest at the rim and zero in the centre.
- **Map.** The field is written into a picture: red is the sideways shift, green the vertical one, mid-grey none, the full range standing for the largest shift of that surface. Blue marks the body, which the Ultra level uses to keep the rim sharper than the body.
- **Filter.** `feImage` (the map, as a PNG data URL) → three `feDisplacementMap` passes with strength `1 - k`, `1`, `1 + k` (Dispersion sets `k`), each reduced to one of red, green and blue and added back together → half a pixel of blur, which hides the pixel steps of the displacement → the frost → a touch of saturation. From Balanced down there is one pass and no colour separation.

## The engine (`renderer/liquid/engine.ts`)

- **Which surfaces.** Everything with the class `glass`, and the thin controls (buttons, fields, segmented controls). Excluded: cards in long lists, and any surface nested inside another glass surface, which the browser would hand only its parent as backdrop.
- **Filters are shared.** One filter per size, corner radius and weight; all surfaces of that shape use it. A change of material starts a new generation: the old filters stay until each surface has its new one, so nothing flickers.
- **Budget.** The rendering level caps how many surfaces refract at once (72, 48, 20, 8, 0); floating and large surfaces come first. Filters are made a few per frame (7 ms of work per frame).
- **Kept up to date** by a ResizeObserver, an IntersectionObserver (surfaces off screen give their place up) and a MutationObserver (one rescan per frame at most).
- **Motion.** A surface that is resized gets a filter of its own at once, with its old map stretched over the new shape, and the exact one 140 ms after it has come to rest. Hover runs one ripple of 320 ms through the strength of the displacement; press holds it stronger; release lets it swing back. Outside those moments no frame is drawn by the engine.
- **Light** is CSS, fed by variables the engine sets on the root element from the material.

## Rendering levels

| Level | Colour separation | Rim sharper than body | Small controls refract | Surfaces at once | Map, longest side |
|---|---|---|---|---|---|
| Ultra | yes | yes | yes | 72 | 640 px |
| High (Automatic starts here) | yes | no | yes | 48 | 448 px |
| Balanced | no | no | no | 20 | 320 px |
| Performance | no | no | no | 8 | 224 px |
| Compatibility | — | — | — | 0: plain frosted panels | — |

On Automatic the program measures the times between drawn pictures, at rest and while something scrolls, and goes one level down after two slow measurements in a row (median above 30 ms). Below Performance the glass is replaced by plain panels for the session. A computer that reports a software renderer gets plain panels from the start.

## How it is checked

`tests/e2e/glass.mjs` opens the material laboratory in the real program and measures screenshots. A slab of glass is put over a grid so that a grid line lies a known distance inside its edge; the position where that line is *seen* is found to a fraction of a pixel and compared with where the model says it should be seen. The same is done down through the corner, per colour channel, with refraction off, after moving the slab, with a moving backdrop, for each of the seventeen properties at two settings, at each rendering level, and at twice the pixel density. Stillness is two screenshots of the idle window compared pixel by pixel. The results of the run for a release are in [TEST-REPORT.md](TEST-REPORT.md).
