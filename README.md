# StackFlow Studio

Desktop application for three kinds of photographic stacking and nine further tools, with a Liquid Glass interface whose panels refract what is behind them:

- **Star Trails** — lighten blending with a clean (averaged) background, sky equalisation, gap filling, comet and reverse-comet modes, airplane and satellite trail detection and masking.
- **Deep Sky** — star detection, star-pattern alignment, dark / flat / bias calibration, average, trimmed average and kappa-sigma stacking, quality weighting, sky-gradient removal.
- **Macro Focus** — slice-to-slice alignment (drift, rotation, focus breathing), Laplacian-pyramid and weighted-average fusion, halo suppression.
- **For all three** — frame quality scores with reasons, smart folder import, method comparison, processing reports, presets, non-destructive tone and colour adjustments, retouching, autosave and crash recovery.

Version 2.0.1. Windows 10/11 x64 is the release target; the same code runs on Linux, where the automated tests run.

| Document | What it is |
|---|---|
| [docs/USER-GUIDE.md](docs/USER-GUIDE.md) | How to use the application (also built into it: Settings → Help) |
| [docs/RELEASE-NOTES.md](docs/RELEASE-NOTES.md) | What changed in 2.0 and before |
| [docs/LIQUID-GLASS.md](docs/LIQUID-GLASS.md) | How the glass is rendered: the optical model, the engine, the tests |
| [docs/KNOWN-LIMITATIONS.md](docs/KNOWN-LIMITATIONS.md) | What it does not do and what is unverified |
| [docs/TEST-REPORT.md](docs/TEST-REPORT.md) | What was tested, how, and what was not |
| [docs/BENCHMARKS.md](docs/BENCHMARKS.md) | Measured performance before and after |
| [docs/ISSUES.md](docs/ISSUES.md) | Issue tracker |
| [docs/LICENSES.md](docs/LICENSES.md) | Dependencies and their licences |
| [docs/FUTURE.md](docs/FUTURE.md) | Recommended next steps |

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
npm test                                    # numerical tests: engines, file formats, frame assessment, adjustments
npm run build                               # main process, engine, interface and the offline user guide
xvfb-run -a node tests/e2e/run.mjs          # end-to-end test of the real app (on Linux)
xvfb-run -a node tests/e2e/recovery.mjs     # autosave and crash recovery
node scripts/run-bench.mjs <label>          # benchmark, written to docs/bench/<label>.json
npm run package                             # release/StackFlow-Studio-Setup-<version>.exe and a portable zip
node scripts/package-check.mjs              # the packaged application tree with a Linux runtime, for running the e2e suite against it
```

Packaging needs `makensis` (NSIS 3) and `7z` on the PATH, and the Electron Windows runtime (downloaded automatically if absent).

## Data safety

- Source photographs are only ever opened for reading.
- Adjustments, crop, masks and retouching are stored as instructions in the project and applied to the stack output; they never alter it.
- A project is `name.sfproj` (JSON) plus `name.sfproj.data` (the stacked image as 32-bit float). Both are written to a temporary file first and renamed.
- Closing the window, opening another project or starting a new one with unsaved changes asks first.
- Unsaved project state is autosaved every 45 seconds and offered for recovery after an unclean exit.
- The end-to-end suite verifies that every imported source file has the same bytes and timestamp after all workflows.
- The installer is per-user and needs no administrator rights. Uninstalling removes only the program's own files and asks before removing settings.

## Known limitations

Stacking runs on the processor (no GPU stacking); the application has not been started on Windows; the installer is unsigned; no Nikon Z8 or ZWO ASI2600MC file was available for testing. The complete list, including which planned features are not in 1.1, is in [docs/KNOWN-LIMITATIONS.md](docs/KNOWN-LIMITATIONS.md).
