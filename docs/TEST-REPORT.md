# StackFlow Studio 1.1.1 — Automated test report

Generated 3 December 2026 from the logs of the runs listed below. Every figure in this report comes from a run that was executed for this release; nothing is carried over from earlier builds.

## Summary

| Suite | What it exercises | Where it ran | Result |
|---|---|---|---|
| Unit and numerical tests (`npm test`) | Engines, file formats, trail detector, frame assessment, adjustments, presets, on synthetic data with known ground truth | Node v22.23.5, Linux | 64 of 64 passed |
| End-to-end (`tests/e2e/run.mjs`) | The real application: Electron window, engine process, every workflow of the three workspaces | Development tree, Linux, Xvfb, software rendering | 48 of 48 passed |
| End-to-end, packaged application | The same checks against the application folder that the Windows installer ships (`release/win-unpacked/resources/app`), with the Linux runtime and Linux image-library binary swapped in | Packaged tree, Linux, Xvfb | 48 of 48 passed |
| Crash recovery (`tests/e2e/recovery.mjs`) | Autosave, killing the application process, recovery on restart | Development tree | 4 of 4 passed |
| Crash recovery, packaged application | The same against the packaged tree | Packaged tree | 4 of 4 passed |
| 0.1.0 compatibility (`tests/e2e/compat.mjs`) | Projects created and saved by running the 0.1.0 source (commit 1b63cac), opened in 1.1 | Development tree | 10 of 10 passed |
| Unit and numerical tests **on Windows** | The same tests on GitHub's Windows Server 2025 machine (4 cores, 16 GB, no GPU), with worker threads and a real camera RAW file | Windows, GitHub Actions run 47083924683 | 63 of 64 passed, 1 skipped (needs a sample file that is not in the repository) |
| End-to-end **on Windows** | The real application window on Windows, development tree, software rendering | Windows, GitHub Actions | 48 of 48 passed |
| Crash recovery **on Windows** | Kill the process tree, restart, recover | Windows, GitHub Actions | 4 of 4 passed |
| Installer **on Windows** | Silent install of the published installer, files and shortcuts present, application starts and shows its window | Windows, GitHub Actions | passed for 1.1.1: exit code 0, 204 files installed, Start menu shortcut and uninstaller present, file version 1.1.1.0, running with a main window after 40 s |
| Windows executable and installer, static inspection | PE headers, version resource, icons of `StackFlow Studio.exe`; the NSIS script compiles | Linux | see section 6 |
| Uninstallation; anything on the owner's laptop; any GPU | — | — | **not run** |

## 1. Unit and numerical tests

**`tests/adjust.test.ts`** — 9 of 9 passed

- ✔ tone and colour adjustments: a project saved before 1.1 (no highlights, shadows or vibrance) renders exactly as before
- ✔ tone and colour adjustments: shadows and highlights keep black and white fixed and never reverse the order of tones
- ✔ tone and colour adjustments: shadows act on the dark tones and leave the bright ones nearly alone; highlights the reverse
- ✔ tone and colour adjustments: no slider extreme clips a tone that was inside the range
- ✔ tone and colour adjustments: vibrance changes muted colours more than strong ones, leaves greys grey and keeps the lightness
- ✔ stacking presets: every built-in preset has a unique id, belongs to a mode and holds valid settings
- ✔ stacking presets: applying a preset changes only its own mode and the shared options, keeps the chosen reference frame and the auto-reject choice
- ✔ stacking presets: settings from a 0.1.0 project keep every stored value and gain the 1.1 options at their defaults
- ✔ stacking presets: the beginner preset equals the defaults, and presets of one mode differ from each other

**`tests/deepsky.test.ts`** — 6 of 6 passed

- ✔ deep sky: finds stars and recovers the known shift and rotation of every frame to sub-pixel accuracy
- ✔ deep sky: averaging aligns the frames, reduces noise as 1/sqrt(N), and keeps the satellite trails
- ✔ deep sky: trimmed average and kappa-sigma remove the satellite trails; kappa-sigma also reports them per frame
- ✔ deep sky: reports only the real trails when coverage is thin at the borders and calibration frames are used
- ✔ deep sky: dark and flat calibration remove hot pixels and vignetting
- ✔ deep sky: rejects frames that cannot be aligned and explains why

**`tests/engine.test.ts`** — 5 of 5 passed

- ✔ engine services: worker threads give the same pixels as the single-threaded path, for all three engines
- ✔ engine services: reports measured progress: monotonic fraction, real frame counts, an ETA once throughput is known, previews
- ✔ engine services: analyses imported frames: thumbnail on disk, metadata, star count and sharpness; bad files become errors
- ✔ engine services: serves viewer tiles and proxies, applies and undoes retouching, exports every format, and saves/reopens projects
- ✔ engine services: adjustment maths: identity defaults, monotonic stretch, auto-stretch lifts a dark sky background

**`tests/io.test.ts`** — 9 of 9 passed

- ✔ file formats: writes a 16-bit TIFF that libvips reads back at 16-bit precision
- ✔ file formats: writes a 32-bit float TIFF whose pixel values are preserved exactly
- ✔ file formats: generates ICC profiles that the colour engine accepts
- ✔ file formats: round-trips FITS (32-bit float RGB cube)
- ✔ file formats: exports 16-bit PNG and JPEG that decode to the same picture
- ✔ file formats: rejects files that are not what their extension says
- ✔ file formats: half-float conversion is accurate
- ✔ file formats: decodes a real Nikon NEF to linear RGB and reads its metadata and preview
- ✔ file formats: decodes a real Sony ARW to linear RGB with plausible values and metadata

**`tests/macro.test.ts`** — 4 of 4 passed

- ✔ macro focus stacking: measures focus breathing (scale) and drift between neighbouring frames
- ✔ macro focus stacking: pyramid fusion is sharp everywhere and close to the all-in-focus best possible composite
- ✔ macro focus stacking: weighted fusion is sharp everywhere and close to the all-in-focus best possible composite
- ✔ macro focus stacking: without alignment the result is visibly worse (alignment matters and is really applied)

**`tests/phase2.test.ts`** — 12 of 12 passed

- ✔ star trails, phase 2: clean background averages static areas: no noise bias, less noise, trails intact
- ✔ star trails, phase 2: sky equalisation stops one brighter exposure from washing out the sky
- ✔ star trails, phase 2: reverse comet fades the trails the other way round
- ✔ deep sky, phase 2: quality weighting lowers the noise when one frame is much noisier, and the report carries integration time and measured noise gain
- ✔ deep sky, phase 2: gradient removal flattens a light-pollution gradient, keeps the nebula, and is reversible
- ✔ deep sky, phase 2: a second method can be stacked for comparison and promoted to the main result
- ✔ macro, phase 2: halo suppression keeps the fused image inside the range of its sources without losing sharpness
- ✔ frame assessment: explains deep-sky problems in plain language and scores them
- ✔ frame assessment: star trails: stray light and cloud; consecutive near-identical exposures are not called duplicates
- ✔ frame assessment: macro: a slice far less sharp than its neighbours is camera shake; end slices with little in focus are not
- ✔ frame assessment: lens fogging is recognised as a trend over the sequence
- ✔ frame assessment: measures real files: a blurred frame, a cloudy frame, trailed stars and a duplicated file are each found for the right reason

**`tests/scan.test.ts`** — 9 of 9 passed

- ✔ trail scan before stacking: finds exactly the frames with an aircraft or a satellite, says which, and reports full-resolution positions
- ✔ trail scan before stacking: still finds them under drifting cloud and a brightening sky, and raises no false alarm
- ✔ trail scan before stacking: stacking uses what the scan found: erasing the trails matches the artifact-free ground truth, and so does leaving the frames out
- ✔ trail scan before stacking: a newer scan replaces a running one, and a scan can be cancelled
- ✔ trail scan before stacking: deep-sky frames: the satellite frames are flagged and no star is mistaken for a trail
- ✔ what a trail means for a frame: reject: every frame with a trail is rejected, with the reason in words; a trail the user marked as kept does not count
- ✔ what a trail means for a frame: erase and flag: the frame stays accepted and says what happens to the trail; off: trails are not mentioned
- ✔ memory and cancelling with camera RAW frames: a sequence of RAW frames does not grow memory from frame to frame
- ✔ memory and cancelling with camera RAW frames: Cancel stops a stack in the middle of RAW decodes at once, and the engine stacks again afterwards

**`tests/streakmerge.test.ts`** — 6 of 6 passed

- ✔ trail detector: one object, one detection: a blinking aircraft whose longest piece is measured at a slightly wrong angle is still reported once
- ✔ trail detector: one object, one detection: two different trails that cross stay two detections
- ✔ trail detector: one object, one detection: a solid bright patch (cloud, glow) with a ragged outline is not reported as trails
- ✔ trail detector: one object, one detection: a gently curved trail (wide-angle lens) is still one detection
- ✔ trail detector: one object, one detection: two lights of one aircraft that run together are one detection
- ✔ trail detector: one object, one detection: a short trail lying along a longer one at a clearly different angle is kept

**`tests/trails.test.ts`** — 4 of 4 passed

- ✔ star trails: lighten-blends all frames and matches the artifact-free ground truth after trail removal
- ✔ star trails: keeps the trails when removal is switched off, and when a detection is disabled by the user
- ✔ star trails: honours hand-painted masks, comet mode and gap filling
- ✔ star trails: reports unreadable frames and still finishes; cancelling stops cleanly

## 2a. End-to-end on Windows

The same script as section 2, run by GitHub Actions on a Windows Server 2025 machine. This is the first time the stacking engines, the trail check, cancel and the file handling ran on Windows.

48 of 48 passed. Same checks and same outcomes as section 2 (Linux).

- Auto Stack runs with a live processing panel: real stage, counts, CPU and memory, growing progress: pass — progress 0→7→14→21→29→50→57→64→71→79→86→100%; UI frame time median 93.7 ms, p95 156.3 ms, max 328 ms over 65 frames
- Cancel stops a running stack at once and keeps the previous result: pass
- Every exposure is checked for trails before stacking: the three with an airplane or a satellite are rejected, with the reason shown: pass — All 14, Accepted 11, Rejected 3; reasons: Airplane trail, Satellite trail, Airplane trail
- Source photographs are untouched: every imported file has the same bytes and timestamp as before, and no file was added to or removed from their folders: pass — 51 files in 4 folders verified

**Crash recovery on Windows**

| # | Check | Result | What was observed |
|---|---|---|---|
| 1 | An autosave file is written while there are unsaved changes | pass | f149b422-6988-4aa6-a89d-7cca160c28de.json |
| 2 | After the application was killed, Home offers the unsaved work | pass | Unsaved work found: Macro Focus Dec 3 Macro Focus, 7 frames, last autosaved Dec 3, 2026, 10:26 AM. The stacked image itself is not autosaved. Discard Recover |
| 3 | Recovering restores the frames and the selections made before the crash | pass | Rejected 1 |
| 4 | The recovered project stacks normally | pass | Last stack 6 frames fused (pyramid, halo suppression). 900 × 675 px, Dec 3, 2026, 10:26 AM. Took 8 s. Report Compare a m |

## 2. End-to-end, development tree

Playwright drives the real application through its interface. Native file dialogs are replaced by test hooks that return prepared paths; everything else is the shipping code. Source folders contain spaces and non-ASCII characters (`星空 séance 01`); the save folder is `saved ñ 夜`.

| # | Check | Result | What was observed |
|---|---|---|---|
| 1 | Home shows the three workspace cards, each with picture, description and action button | pass |  |
| 2 | Glass uses real backdrop blur | pass | blur(26px) saturate(1.65) |
| 3 | Create a Star Trails project | pass |  |
| 4 | Import 14 exposures from a folder with spaces and non-ASCII characters; thumbnails and quality scores appear | pass | scores 97, 99, 100, 100, 100, 100… |
| 5 | Every exposure is checked for trails before stacking: the three with an airplane or a satellite are rejected, with the reason shown | pass | All 14, Accepted 11, Rejected 3; reasons: Airplane trail, Satellite trail, Airplane trail |
| 6 | “Erase only the trail” brings those exposures back; “Reject the exposure” leaves them out again | pass | All 14\|Accepted 14\|Rejected 0 |
| 7 | Selecting a frame loads it in the viewer at full resolution | pass |  |
| 8 | Reject (X), restore (P), undo and redo | pass |  |
| 9 | Arrow keys move through frames | pass |  |
| 10 | Auto Stack runs with a live processing panel: real stage, counts, CPU and memory, growing progress | pass | progress 0→7→14→21→29%; UI frame time median 333.4 ms, p95 683.2 ms, max 683 ms over 10 frames |
| 11 | Stack finishes: result shown, report lists frames used and trails removed | pass | Last stack 14 frames blended (lighten, clean background), 3 trails masked. 1200 × 800 px, Dec 3, 2026, 6:30 PM. Took 3 s, background noise 3.6× lower than one frame. Rep… |
| 12 | A finished stack raises the background notification with the real summary | pass | Stack finished: 14 frames blended (lighten, clean background), 3 trails masked |
| 13 | Artifacts tab lists the two airplanes and the satellite; one can be switched to Kept | pass |  |
| 14 | Detected trail is drawn on its source frame | pass |  |
| 15 | With “Reject the exposure”, the three exposures are left out of the stack and the panel says what that costs; back to erasing restores the full stack | pass | rejecting: 11 frames blended (lighten, clean background), 0 trails masked. erasing: 14 frames blended (lighten, clean background), 3 trails masked. |
| 16 | Before / after comparison slider | pass |  |
| 17 | Zoom: 1 = actual pixels, F = fit, wheel zooms, drag pans | pass |  |
| 18 | Tone adjustments: slider changes the value, histogram draws, undo restores | pass |  |
| 19 | Highlights, Shadows and Vibrance sliders work and undo; the viewer shader and the export maths give the same colours | pass | sky brightness 55.9 → 82.6 → 55.9 (of 255); shader vs export: largest difference 0.5 of 255 over 2560 colours on ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero… |
| 20 | Pixel inspector shows position and values under the pointer | pass | Position 605, 441 Red 3.63% Green 3.89% Blue 4.76% |
| 21 | Crop tool sets a crop that can be undone | pass | 667 × 400 |
| 22 | Heal tool retouches the stacked image; undo removes the stroke | pass |  |
| 23 | Export a 16-bit TIFF with adjustments and crop; the file is valid | pass | Star Trails Dec 3.tif: 667×400, 16-bit, ICC profile embedded |
| 24 | Save the project; project and image data are written | pass |  |
| 25 | Home lists the saved project; opening it restores frames, result, crop and adjustments | pass |  |
| 26 | Cancel stops a running stack at once and keeps the previous result | pass |  |
| 27 | A corrupt file is reported in the library and does not block stacking | pass | shown as: Input file contains unsupported image format |
| 28 | If the engine process dies, the app restarts it, says so, and stacking works again | pass |  |
| 29 | Deep Sky project in Professional mode with kappa-sigma, darks and flats | pass |  |
| 30 | Deep Sky stack: calibration, alignment, rejection; satellite trails reported; auto stretch applied | pass | Last stack 8 frames aligned and stacked (kappa-sigma 2.5, quality-weighted), 2 trails rejected. 1000 × 750 px, Dec 3, 2026, 6:36 PM. Took 11 s, total exposure 4 min 0 s,… |
| 31 | Presets: a built-in preset applies its settings and undoes; settings can be saved under a name and applied again | pass | 4 built-in Deep Sky presets; saved “Żółć night set” to the application settings |
| 32 | Macro Focus: Auto Stack fuses the slices and suggests a crop | pass |  |
| 33 | Smart import sorts a mixed folder: lights, darks and flats are recognised and the type is identified | pass | Recognised as Deep Sky Dismiss FITS frames from an astronomy camera: Deep Sky 6 dark frames recognised (no light reached the sensor) 6 flat frames recognised (evenly lit… |
| 34 | The recognised type can be overridden, and switched back | pass |  |
| 35 | Every frame has a score with reasons: a blurred frame, trailed stars and a duplicate file are explained | pass | Stars are 1.4× wider than typical (focus drift, dew or wind) \| Stars are stretched in one direction (tracking error or shake) \| Duplicate of light_000 (copy).fits |
| 36 | Auto Stack leaves the flawed frames out with their reasons; a frame the user restores is kept next time | pass | first stack used 7 of 10, after restoring one frame 8 of 10 |
| 37 | Processing report lists result, timing, total exposure, measured noise gain and the rejected frames; it saves as a file | pass | Deep Sky Dec 3 report.md, 1515 characters |
| 38 | Another stacking method can be compared side by side and adopted | pass | Plain average / Current result |
| 39 | Sky-gradient removal switches on, updates the image statistics, and undoes | pass |  |
| 40 | Thumbnail cache can be measured and cleared from Settings | pass | 0.8 MB in 103 files → 0.0 MB in 1 files |
| 41 | The user guide opens offline in its own window, with every chapter, and closes again | pass | 12 chapters, 34 table rows; window “StackFlow Studio — User guide” |
| 42 | Diagnostics report saves version, hardware and the colour check, with no file or folder names in it | pass | 25 lines; Viewer and export colour maths: agree — largest difference 0.5 of 255 over 2560 test colours (renderer: ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzer… |
| 43 | Settings: dark theme, reduced transparency and reduced motion apply and persist | pass |  |
| 44 | Tab collapses every panel to maximise the photograph, and brings them back | pass | viewer width 850 → 1440 px |
| 45 | Layout adapts to a small window without overflow | pass |  |
| 46 | Home in dark mode | pass |  |
| 47 | Shortcut list and context menu open | pass |  |
| 48 | Source photographs are untouched: every imported file has the same bytes and timestamp as before, and no file was added to or removed from their folders | pass | 51 files in 4 folders verified |

## 3. End-to-end, packaged application

48 of 48 passed. Same checks and same outcomes as section 2.

## 4. Crash recovery

**Development tree**

| # | Check | Result | What was observed |
|---|---|---|---|
| 1 | An autosave file is written while there are unsaved changes | pass | 7745fd87-2fbc-4a2d-a6e9-57d3d65bea6b.json |
| 2 | After the application was killed, Home offers the unsaved work | pass | Unsaved work found: Macro Focus Dec 3 Macro Focus, 7 frames, last autosaved Dec 3, 2026, 6:43 PM. The stacked image itself is not autosaved. Discard Recover |
| 3 | Recovering restores the frames and the selections made before the crash | pass | Rejected 1 |
| 4 | The recovered project stacks normally | pass | Last stack 6 frames fused (pyramid, halo suppression). 900 × 675 px, Dec 3, 2026, 6:43 PM. Took 4 s. Report Compare a me |

**Packaged tree**

| # | Check | Result | What was observed |
|---|---|---|---|
| 1 | An autosave file is written while there are unsaved changes | pass | 19edd37e-3974-4edd-b3cc-49a900de07eb.json |
| 2 | After the application was killed, Home offers the unsaved work | pass | Unsaved work found: Macro Focus Dec 3 Macro Focus, 7 frames, last autosaved Dec 3, 2026, 6:43 PM. The stacked image itself is not autosaved. Discard Recover |
| 3 | Recovering restores the frames and the selections made before the crash | pass | Rejected 1 |
| 4 | The recovered project stacks normally | pass | Last stack 6 frames fused (pyramid, halo suppression). 900 × 675 px, Dec 3, 2026, 6:43 PM. Took 5 s. Report Compare a me |

## 5. Projects from 0.1.0

The 0.1.0 source was checked out from its commit, built, and used to create and save a Star Trails and a Deep Sky project through its own interface. Those files were then opened in 1.1.

| # | Check | Result | What was observed |
|---|---|---|---|
| 1 | Deep Sky Dec 3.sfproj (deepsky, 8 frames): the file is in the 0.1.0 format | pass | adjustments: exposure, contrast, blacks, whites, stretch, saturation, temperature, tint |
| 2 | Deep Sky Dec 3.sfproj (deepsky, 8 frames): opens with its frames, stacked result and adjustments | pass | exposure 0, stretch 0.202; 1000 × 750 px result shown |
| 3 | Deep Sky Dec 3.sfproj (deepsky, 8 frames): the controls added in 1.1 start neutral, change the picture, and undo restores it exactly | pass | mean 100.3 → 123.3 with Shadows +0.6 → 100.3 after undo |
| 4 | Deep Sky Dec 3.sfproj (deepsky, 8 frames): exports a valid 16-bit TIFF | pass | 1000 × 750, 16-bit |
| 5 | Deep Sky Dec 3.sfproj (deepsky, 8 frames): stacks again with the 1.1 engine: stored settings kept, options added in 1.1 at their defaults | pass | Last stack 8 frames aligned and stacked (trimmed average). 1000 × 750 px, Dec 3, 2026, 6:44 PM. Took 5 s, total exposure 4 min 0 s, background noise 3 |
| 6 | Star Trails Dec 3.sfproj (trails, 14 frames): the file is in the 0.1.0 format | pass | adjustments: exposure, contrast, blacks, whites, stretch, saturation, temperature, tint |
| 7 | Star Trails Dec 3.sfproj (trails, 14 frames): opens with its frames, stacked result and adjustments | pass | exposure 0.4, stretch 0; 1200 × 800 px result shown |
| 8 | Star Trails Dec 3.sfproj (trails, 14 frames): the controls added in 1.1 start neutral, change the picture, and undo restores it exactly | pass | mean 69.8 → 97.1 with Shadows +0.6 → 69.8 after undo |
| 9 | Star Trails Dec 3.sfproj (trails, 14 frames): exports a valid 16-bit TIFF | pass | 1200 × 800, 16-bit |
| 10 | Star Trails Dec 3.sfproj (trails, 14 frames): stacks again with the 1.1 engine: stored settings kept, options added in 1.1 at their defaults | pass | Last stack 11 frames blended (lighten, clean background), 0 trails masked. 1200 × 800 px, Dec 3, 2026, 6:45 PM. Took 2 s, background noise 3.2× lower |

## 6. Windows build artefacts, static inspection

```
release/win-unpacked/StackFlow Studio.exe
  machine: 0x8664 (x64) | subsystem: 2 (Windows GUI)
  version strings: {'ProductName': 'StackFlow Studio', 'FileDescription': 'StackFlow Studio', 'FileVersion': '1.1.1.0', 'ProductVersion': '1.1.1.0', 'OriginalFilename': 'StackFlow Studio.exe'}
  icon images: 7
release/StackFlow-Studio-Setup-1.1.1.exe
  size: 118.0 MB | sha256: 3a2717ab3a2613a4143a3a5cea7dbc6c2df78c007c479fa9d3d85fb2adc0ba8b
release/StackFlow-Studio-1.1.1-portable-win-x64.zip
  size: 155.4 MB | sha256: ddc284dd281be13777392b4cc8cdca248284ab096520ae4e9f9e0d520dbe6af9
```

This shows that the files are well-formed Windows programs carrying the right identity. It does not show that they run.

## 7. Interface responsiveness while stacking

Not run for this build.

## 8. Tested and not tested

| Area | Tested by an automated run for this release | Not tested |
|---|---|---|
| Stacking correctness | All three engines against synthetic data with known ground truth: alignment to sub-pixel accuracy, noise reduction against 1/√N, trail removal against an artifact-free reference, calibration, focus fusion against the best physically possible composite; worker threads give the same pixels as the single-threaded path | Real night-sky or macro sequences (none were available); 45.7 MP frames |
| Trail detection | Steady, blinking, twin-light, crossing and curved trails; cloud patches refused; per-frame reporting in deep-sky kappa-sigma | Real aircraft and satellite trails; meteors; fisheye lenses |
| Frame assessment | Blur, cloud, trailed stars, duplicates, shake, fogging trend, stray light, on measured files and on constructed measurements | Real frames with real defects |
| File formats | TIFF 8/16/32-float, PNG 16, JPEG, FITS float round-trips; ICC profiles; corrupt and mislabelled files; one Nikon D3S NEF and one Sony ARW decoded to linear RGB with metadata | Nikon Z8 NEF, HE/HE* compression, ZWO ASI FITS, other cameras |
| Exports | 16-bit TIFF with crop, adjustments and profile; every format written and read back | Opening the exports in third-party software |
| Projects | Save, reopen, restore of frames, result, crop, adjustments; 0.1.0 projects in 1.1; autosave and recovery after the process is killed | Projects on network drives or removable media |
| Data safety | Every imported source file byte-identical and with unchanged timestamp after all workflows; source folders unchanged; unsaved-changes guard | Power loss during a project save |
| Interface | Every workflow of the three workspaces through the real window: import, selection, stacking with live panel, cancel, artifacts, comparison slider, zoom and pan, adjustments, undo and redo, crop, heal, export, presets, smart import, method comparison, report, gradient removal, settings, themes, reduced motion and transparency, small window, shortcuts, context menu, user guide, diagnostics | Touch and pen input; high-DPI scaling; multiple monitors; screen readers; drag-and-drop from Windows Explorer (the drop handler is exercised only through the folder picker path) |
| Colour | The viewer's shader against the export maths on the test machine's renderer, 2560 colours at ten settings: largest difference 0.5 of 255 | The same check on a real GPU (it runs on demand: Settings → Help → Save diagnostics report) |
| Resilience | Corrupt file in a sequence; engine process killed mid-session and restarted; cancel during stacking | Running out of disk space; running out of memory |
| Performance | Benchmarks at 10, 50, 100, 300, 500 frames (see BENCHMARKS.md); interface-thread lag during stacking | Any GPU; the target laptop; frame rate on real graphics hardware |
| Packaging and Windows | Application folder assembled; executable branded and inspected; installer compiled; the packaged application tree run end to end with a Linux runtime; on a Windows machine: silent install, start-up with window, the unit suite and the end-to-end suite | The owner's laptop (where 1.1.0 failed and 1.1.1 has not run yet); uninstaller; file association; SmartScreen behaviour; the finish notification |
| Camera RAW in sequence | Memory over 12 RAW frames stays flat; Cancel in the middle of RAW decodes takes under 0.4 s; both also on Windows | 45-megapixel frames; a 32-thread processor; 100 and more RAW frames |
| Trail check | Synthetic sequences with steady, blinking and twin-light aircraft and a satellite, with and without strong drifting cloud and a brightening sky; reject and erase policies through the interface | Real night-sky photographs |

