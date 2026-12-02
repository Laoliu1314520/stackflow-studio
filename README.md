# StackFlow Studio

Desktop application for three kinds of photographic stacking, with a Liquid Glass interface:

- **Star Trails** — lighten blending, gap filling, comet mode, airplane and satellite trail detection and masking.
- **Deep Sky** — star detection, star-pattern alignment, dark / flat / bias calibration, average, trimmed average and kappa-sigma stacking.
- **Macro Focus** — slice-to-slice alignment (drift, rotation, focus breathing), Laplacian-pyramid and weighted-average fusion.

Version 0.1.0. Windows 10/11 x64 is the release target; the same code runs on Linux, where the automated tests run.

## Architecture, and why

The specification asked for an evaluation of Tauri + React, Qt Quick + Python/C++, and other frameworks.

| | Tauri + Rust engine | Qt Quick + Python engine | **Electron + TypeScript engine (chosen)** |
|---|---|---|---|
| Glass UI (blur, springs, shared-element transitions) | Good (WebView2) | Possible, more work per effect | Good (Chromium) |
| Engine speed | Best (native, SIMD) | Good with NumPy/OpenCV | Good: worker threads over shared memory; RAW decoding is the bottleneck in every option |
| RAW support | Pure-Rust decoders lag behind LibRaw | LibRaw via rawpy | LibRaw compiled to WebAssembly |
| Windows installer buildable and testable in the development environment used | No: the MSVC SDK was not reachable, and the UI could not be run | No: cannot be cross-packaged | Yes: the identical application runs under Linux for end-to-end tests |
| Installer size | ~15 MB | 300 MB+ with GPU libraries | ~115 MB |

Electron was chosen because it was the only option where the complete application — interface, engine process, file formats, packaging — could be built **and actually exercised by tests** in the environment this version was developed in. A Rust engine remains the natural next step for speed; the engine is isolated behind a message interface so it can be replaced without touching the UI.

```
Electron main process      window, native dialogs, settings, protocol for cached thumbnails
 ├─ UI (sandboxed)         React + TypeScript, WebGL2 tile viewer, glass component library
 └─ Engine (utility process, below-normal priority)
     ├─ job orchestration, tile server, project files, export
     └─ worker threads     decoding (LibRaw-WASM, libvips, FITS) and row-band kernels on SharedArrayBuffers
```

The UI talks to the engine directly over a `MessagePort`; nothing heavy passes through the main process or the UI thread.

- `src/engine` — decoding, star detection and registration, trail detection, the three pipelines, retouch, export, project files.
- `src/renderer` — design tokens (`styles.css`), glass components (`glass.tsx`), viewer (`glviewer.ts`, `Viewer.tsx`), views.
- `src/shared` — types and the tone-adjustment maths used identically by the shader, the histogram and export.
- `tests` — numerical tests on synthetic data with known ground truth; `tests/e2e` drives the real application.

## Build, test, package

```
npm install
npm install --os=win32 --cpu=x64 sharp      # adds the Windows image-library binary for packaging
npm run art                                 # renders the three Home pictures with the engine
npm test                                    # engine and file-format tests
xvfb-run -a node tests/e2e/run.mjs          # end-to-end test of the real app (on Linux; `npm run build` first)
npm run package                             # release/StackFlow-Studio-Setup-<version>.exe and a portable zip
```

Packaging needs `makensis` (NSIS 3) and `7z` on the PATH, and the Electron Windows runtime (downloaded automatically if absent).

## Data safety

- Source photographs are only ever opened for reading.
- Adjustments, crop, masks and retouching are stored as instructions in the project and applied to the stack output; they never alter it.
- A project is `name.sfproj` (JSON) plus `name.sfproj.data` (the stacked image as 32-bit float). Both are written to a temporary file first and renamed.
- Closing the window, opening another project or starting a new one with unsaved changes asks first.
- The installer is per-user and needs no administrator rights. Uninstalling removes only the program's own files and asks before removing settings.

## Known limitations of 0.1.0

- **Stacking runs on the CPU.** GPU-accelerated stacking is not implemented; the GPU renders the viewer. Settings and the Professional panel say so. GPU load and video-memory readings are shown only when `nvidia-smi` is available.
- **Not yet run on Windows by the developer.** The installer and executable were built and inspected, and the same application tree passes the end-to-end tests on Linux, but installation and first launch on Windows have not been verified.
- **The installer is unsigned**, so Windows SmartScreen will warn on first run.
- **Frame rate while stacking is unverified on real hardware.** In the GPU-less test environment the UI thread stayed free (timer lag median 0 ms, 95th percentile under 3 ms) but frames were composited in software and dropped to 4–10 per second.
- RAW files: whatever LibRaw decodes. Nikon High Efficiency (HE / HE*) compression is not supported by LibRaw; lossless-compressed and uncompressed NEF are. Tested with one Nikon D3S NEF and one Sony ARW; no Z8 file was available.
- Calibration frames are applied after demosaicing (in linear RGB), not on the sensor mosaic. FITS colour (Bayer) frames use bilinear demosaicing.
- 16-bit and float TIFF/PNG inputs are read as sRGB / linear sRGB; embedded wide-gamut profiles are not converted. 8-bit files are converted by libvips.
- No median stacking, no drizzle, no mosaics, no plate solving. Deep-sky normalisation matches background level only.
- Airplane / satellite classification is a heuristic (blinking or parallel lights mean airplane). Meteors are detected as trails; switch a detection to Kept to preserve one.
- Largest classic TIFF is 4 GB; frames of different pixel sizes cannot be mixed in one stack.
