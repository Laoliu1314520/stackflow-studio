# Dependencies and licences

Licences below were read from each package's own `package.json` in this build, except where marked.

## Shipped inside the application

| Component | Version | Licence | Role |
|---|---|---|---|
| Electron (with Chromium and Node.js) | 45.6.0 | MIT (Chromium and Node.js components under their own BSD-style and other licences, listed in `LICENSES.chromium.html` next to the executable) | Application runtime |
| sharp | 0.35.6 | Apache-2.0 | JPEG / PNG / TIFF decoding and encoding, thumbnails |
| @img/sharp-win32-x64 (prebuilt libvips and its libraries) | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later | Native image library, loaded as a separate DLL |
| @img/colour, detect-libc, semver | 1.1.0, 2.1.2, 7.8.6 | MIT, Apache-2.0, ISC | sharp's dependencies |
| libraw-wasm | 1.6.0 | ISC (wrapper) | LibRaw compiled to WebAssembly, RAW decoding |
| LibRaw (inside libraw-wasm) | as bundled by libraw-wasm | LGPL-2.1 or CDDL-1.0, per the LibRaw project's published terms (not verified from a file in the package) | RAW decoding |
| React, React DOM | 19.3.1 | MIT | Interface |
| motion | 14.14.0 | MIT | Spring animation |
| zustand | 5.1.0 | MIT | Application state |
| lucide-react | 1.86.0 | ISC | Icons |
| Instrument Sans (via @fontsource-variable/instrument-sans) | 5.3.0 | OFL-1.1 | Interface typeface |
| exif-reader | 2.0.3 | MIT | Capture data of JPEG / TIFF files |

The LGPL components (libvips, LibRaw) are used unmodified and as separate files (`libvips-42.dll`, `libraw.wasm`) that can be replaced.

## Used only to build and test

pico face detector cascade “facefinder” by Nenad Markuš (MIT), embedded in the engine and evaluated by code written for this program after his published method.

The merging tools use published methods, written for this program without third-party code: exposure fusion after Mertens, Kautz and Van Reeth (2007) for the HDR merge; gradient-based registration after Lucas and Kanade (1981) for lining frames up; shift-and-add onto a finer grid for super-resolution.

The Liquid Glass rendering (2.0) is written for this program without third-party code. It uses standard features of the browser engine (an SVG displacement filter applied as a backdrop filter) and textbook optics (Snell's law); the look is inspired by Apple's Liquid Glass, and no Apple code, asset or measurement is used.

mp4-muxer 5.2.2 (MIT) and webm-muxer 5.1.4 (MIT), by Vanilagy, write the MP4 and WebM files of the time-lapse tool; the video itself is encoded by the encoder built into Electron's browser engine.

esbuild 0.28.2 (MIT), Vite 8.4.1 (MIT), Vitest 5.1.2 (MIT), TypeScript 7.0.2 (Apache-2.0), playwright-core 1.65.2 (Apache-2.0), resedit 3.1.1 (MIT), NSIS 3.09 (zlib/libpng licence, per the NSIS project), 7-Zip (LGPL, per the 7-Zip project).

## Not included

No photographs, fonts or code from other stacking programs are included. The pictures on the Home page are simulated exposures stacked by this application's own engine. Nothing is uploaded anywhere; the application makes no network requests.
