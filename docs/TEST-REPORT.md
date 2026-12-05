# StackFlow Studio 1.4.1 — Automated test report

Generated 5 December 2026 from the logs of the runs listed below. Every figure in this report comes from a run that was executed for this release; nothing is carried over from earlier builds.

## Summary

| Suite | What it exercises | Where it ran | Result |
|---|---|---|---|
| Unit and numerical tests (`npm test`) | Engines, file formats, trail detector, frame assessment, adjustments, presets, the measurements and decisions of the tools, and the merges (super-resolution, HDR, long exposure), on synthetic data with known ground truth and, where the files are present, on real photographs | Node v22.23.5, Linux | 116 of 116 passed |
| End-to-end (`tests/e2e/run.mjs`) | The real application: Electron window, engine process, every workflow of the three workspaces | Development tree, Linux, Xvfb, software rendering | 51 of 51 passed |
| End-to-end, packaged application | The same checks against the application folder that the Windows installer ships (`release/win-unpacked/resources/app`), with the Linux runtime and Linux image-library binary swapped in | Packaged tree, Linux, Xvfb | 51 of 51 passed |
| Tools (`tests/e2e/tools.mjs`) | All nine tools in the real application: culling with compare and kinds of shoot, sorting, the coach, time slice, action sequence, super-resolution, HDR merge and long exposure read back pixel by pixel, videos encoded and played back, the full-size last frame | Development tree, Linux, Xvfb | 24 of 24 passed |
| Tools, packaged application | The same against the packaged tree | Packaged tree, Linux, Xvfb | 24 of 24 passed |
| Crash recovery (`tests/e2e/recovery.mjs`) | Autosave, killing the application process, recovery on restart | Development tree | 4 of 4 passed |
| Crash recovery, packaged application | The same against the packaged tree | Packaged tree | 4 of 4 passed |
| 0.1.0 compatibility (`tests/e2e/compat.mjs`) | Projects created and saved by running the 0.1.0 source (commit 1b63cac), opened in 1.4.1 | Development tree | 10 of 10 passed |
| Unit and numerical tests **on Windows** | The same tests on GitHub's Windows Server 2025 machine (4 cores, 16 GB, no GPU), with worker threads and a real camera RAW file | Windows, GitHub Actions run 47484843330 | 110 of 114 passed, 4 skipped (they need sample photographs that are not in the repository: the real exposure bracket, the real pictures for the super-resolution measurement, the face photographs, and one of the two camera RAW samples) |
| End-to-end **on Windows** | The real application window on Windows, development tree, software rendering | Windows, GitHub Actions | 51 of 51 passed |
| Tools **on Windows** | All nine tools on Windows, videos encoded and played back | Windows, GitHub Actions | 24 of 24 passed |
| Crash recovery **on Windows** | Kill the process tree, restart, recover | Windows, GitHub Actions | 4 of 4 passed |
| Installer **on Windows** | Silent install of the published installer, files and shortcuts present, application starts and shows its window | Windows, GitHub Actions | passed for 1.4.1: installer exit code 0, 204 files installed, Start menu shortcut and uninstaller present, file version 1.4.1.0, running with a main window titled “StackFlow Studio” (the same trial passed for 1.4.0 two hours earlier) |
| Windows executable and installer, static inspection | PE headers, version resource, icons of `StackFlow Studio.exe`; the NSIS script compiles | Linux | see section 6 |
| Uninstallation; anything on the owner's laptop; any GPU | — | — | **not run** |

## 1. Unit and numerical tests

**`tests/adjust.test.ts`** — 13 of 13 passed

- ✔ tone and colour adjustments: a project saved before 1.1 (no highlights, shadows or vibrance) renders exactly as before
- ✔ tone and colour adjustments: shadows and highlights keep black and white fixed and never reverse the order of tones
- ✔ tone and colour adjustments: shadows act on the dark tones and leave the bright ones nearly alone; highlights the reverse
- ✔ tone and colour adjustments: no slider extreme clips a tone that was inside the range
- ✔ tone and colour adjustments: vibrance changes muted colours more than strong ones, leaves greys grey and keeps the lightness
- ✔ stacking presets: every built-in preset has a unique id, belongs to a mode and holds valid settings
- ✔ stacking presets: applying a preset changes only its own mode and the shared options, keeps the chosen reference frame and the auto-reject choice
- ✔ stacking presets: settings from a 0.1.0 project keep every stored value and gain the 1.1 options at their defaults
- ✔ stacking presets: the beginner preset equals the defaults, and presets of one mode differ from each other
- ✔ tone and colour grading (1.4): a project without the new settings renders exactly as before, and all of them at their neutral values change nothing
- ✔ tone and colour grading (1.4): midtones move the middle and leave black and white; fade lifts black and keeps white
- ✔ tone and colour grading (1.4): hue turns colours around the wheel (red becomes green at +120 degrees) and leaves greys alone
- ✔ tone and colour grading (1.4): colour grading puts blue into the dark tones and orange into the bright ones, each fading out toward the other end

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

**`tests/merge.test.ts`** — 15 of 15 passed

- ✔ lining frames up: finds a shift to a few hundredths of a pixel, also between a dark and a bright exposure
- ✔ super-resolution: twelve half-size frames, each shifted by a fraction of a pixel, give back detail that no single frame holds
- ✔ reading a photograph for the picture tools: straight to 8 bits gives the same picture as the long way through floating-point values, for JPEG, 16-bit TIFF and grey PNG, full size and reduced
- ✔ reading a photograph for the picture tools: a real camera RAW file gives the picture stored inside it, the same as the long way gives (Nikon NEF; Sony ARW where the sample is present)
- ✔ the picture tools on camera RAW files: three copies of a real Nikon NEF go through long exposure, HDR merge, super-resolution and the last frame of a time-lapse, at the size of the picture stored inside the file
- ✔ finishing a large merged picture: sharpening in bands gives the same picture as sharpening it in one piece
- ✔ super-resolution of a landscape: a plain sky over half of the picture does not get the frames thrown out: only the parts with detail decide how the frames lie
- ✔ super-resolution of real photographs: the merge of eight frames is closer to the real scene than one frame enlarged
- ✔ HDR merge: the fusion takes the room from the long exposure and the window from the short one
- ✔ HDR merge: three exposures on disk, one of them shifted by 6 pixels: the merged file shows the texture of both the dark and the bright half
- ✔ HDR merge: real photographs (not in the repository): a 16-exposure bracket of a church interior merges into a picture with far less of it black or white than the middle exposure
- ✔ long exposure, clean scene and the last frame of a time-lapse: the average of sixteen noisy frames has a quarter of the noise; the clean scene has no trace of what walked through
- ✔ long exposure, clean scene and the last frame of a time-lapse: the full-size last frame: growing trails give the brightest of all frames, no effect gives the last frame with its flicker correction
- ✔ long exposure, clean scene and the last frame of a time-lapse: an action sequence from a hand-held burst: frames shifted by a few pixels are lined up before the subject is looked for
- ✔ long exposure, clean scene and the last frame of a time-lapse: a subject crossing a plain or a repeating background on a tripod does not pull the frames along with it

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

**`tests/tools.test.ts`** — 27 of 27 passed

- ✔ measuring a photograph: sharpness: about 2 for crisp detail, falling toward 1 as the picture is blurred, whatever the noise and the brightness
- ✔ measuring a photograph: exposure and fingerprint: burnt-out and black areas are measured; the same scene has nearly the same fingerprint, another scene does not
- ✔ measuring a photograph: a video frame fills the requested size, keeps the middle of the picture, and applies the brightness factor
- ✔ picking the best shots: groups shots of one scene taken close together, and nothing else
- ✔ picking the best shots: keeps the sharpest of similar shots, rejects blurred and burnt-out ones, and says why
- ✔ picking the best shots: a dark night-sky photograph is not rejected for being dark
- ✔ picking the best shots: the colour-label sidecar is well-formed XMP with the label and nothing else
- ✔ sorting a shoot: finds a night-sky sequence, a time-lapse, a burst, an exposure bracket and the single shots
- ✔ sorting a shoot: once the pictures are measured, a rapid series is told apart: focus bracket, burst of a still scene, or action burst
- ✔ sorting a shoot: frames taken as a set are kept as a set: the dark frame of an exposure bracket is not thrown out, nor are the frames of a time-lapse rejected as look-alikes
- ✔ sorting a shoot: a change of lens, ISO or rhythm ends a series; three long exposures are not yet a sequence
- ✔ time-lapse flicker: single frames that jump are brought back to their neighbours; a slow sunset stays
- ✔ the engine measures real files: scans a folder of pictures: capture data, measurements and thumbnails arrive per file; a broken file is reported, not fatal
- ✔ kinds of shoot: events and people: the faces decide, not the background
- ✔ kinds of shoot: events and people: among similar shots the one with the sharpest faces wins, even when another is sharper elsewhere
- ✔ kinds of shoot: sports and action: a burst is one group although the subject moved; frames seconds apart are not
- ✔ kinds of shoot: landscape: soft over much of the frame is noted, burnt-out sky counts from 4%, re-takes minutes apart are compared
- ✔ kinds of shoot: night sky: a sequence is not thinned out, and dark or noisy frames are not rejected for that
- ✔ finding faces: real photographs (not in the repository): faces looking at the camera are found, also when blurred; pictures without people give none
- ✔ finding faces: drawn scenes of blocks and noise contain no face
- ✔ shoot coach: names camera shake when slow hand-held shots are the blurred ones, with the counts and a shutter speed to use
- ✔ shoot coach: names missed focus, focus beside the faces, burnt-out highlights and noise, each only when the numbers carry it
- ✔ shoot coach: says nothing it cannot support: a clean shoot gets praise, a tiny one gets neither
- ✔ composites: action sequence: the moving subject is found in every frame, overlapping positions are skipped, a still scene gives nothing
- ✔ composites: the engine writes an action sequence and a time slice from files: the subject appears once per chosen frame, each band comes from its frame
- ✔ use of the computer: the usage setting sets threads and memory: a quarter, half, or all but one of the processor
- ✔ use of the computer: workers are started when there is work and stopped again when there has been none for a while

**`tests/trailreal.test.ts`** — 6 of 6 passed

- ✔ trail detection on realistic sequences: a plain dense star field raises no alarm in any frame, including the first and the last
- ✔ trail detection on realistic sequences: a faint aircraft that moves 58 px per frame is found in every frame it crosses, and nowhere else
- ✔ trail detection on realistic sequences: a bright aircraft crossing the frame in one exposure is found in that frame only: no pale ghost in the frames before and after
- ✔ trail detection on realistic sequences: a satellite in the first frame and one in the last frame are found although those frames have one neighbour only
- ✔ trail detection on realistic sequences: wisps of cloud that drift between exposures are not taken for trails, and a real trail beside them still is
- ✔ trail detection on realistic sequences: a roofline against a sky that brightens for one exposure is not a trail

**`tests/trails.test.ts`** — 4 of 4 passed

- ✔ star trails: lighten-blends all frames and matches the artifact-free ground truth after trail removal
- ✔ star trails: keeps the trails when removal is switched off, and when a detection is disabled by the user
- ✔ star trails: honours hand-painted masks, comet mode and gap filling
- ✔ star trails: reports unreadable frames and still finishes; cancelling stops cleanly

## 2a. End-to-end on Windows

The same script as section 2, run by GitHub Actions on a Windows Server 2025 machine.

51 of 51 passed. Same checks and same outcomes as section 2 (Linux).

- Auto Stack runs with a live processing panel: real stage, counts, CPU and memory, growing progress: pass — progress 0→7→14→21→29→50→57→64→71→79→86→93%; UI frame time median 78.2 ms, p95 140.7 ms, max 266 ms over 86 frames
- Cancel stops a running stack at once and keeps the previous result: pass
- Every exposure is checked for trails before stacking: the three with an airplane or a satellite are rejected, with the reason shown: pass — All 14, Accepted 11, Rejected 3; reasons: Airplane trail, Satellite trail, Airplane trail
- Source photographs are untouched: every imported file has the same bytes and timestamp as before, and no file was added to or removed from their folders: pass — 51 files in 4 folders verified

**Crash recovery on Windows**

| # | Check | Result | What was observed |
|---|---|---|---|
| 1 | An autosave file is written while there are unsaved changes | pass | 24ae2a83-8603-476b-8136-68c434fb4a34.json |
| 2 | After the application was killed, Home offers the unsaved work | pass | Unsaved work found: Macro Focus Dec 5 Macro Focus, 7 frames, last autosaved Dec 5, 2026, 5:59 AM. The stacked image itself is not autosaved. Discard Recover |
| 3 | Recovering restores the frames and the selections made before the crash | pass | Rejected 1 |
| 4 | The recovered project stacks normally | pass | Last stack 6 frames fused (pyramid, halo suppression). 900 × 675 px, Dec 5, 2026, 6:00 AM. Took 9 s. Report Compare a me |

## 2. End-to-end, development tree

Playwright drives the real application through its interface. Native file dialogs are replaced by test hooks that return prepared paths; everything else is the shipping code. Source folders contain spaces and non-ASCII characters (`星空 séance 01`); the save folder is `saved ñ 夜`.

| # | Check | Result | What was observed |
|---|---|---|---|
| 1 | Home shows the three workspace cards, each with picture, description and action button | pass |  |
| 2 | Glass uses real backdrop blur | pass | blur(26px) saturate(1.65) |
| 3 | Create a Star Trails project | pass |  |
| 4 | Import 14 exposures from a folder with spaces and non-ASCII characters; thumbnails and quality scores appear | pass | scores 97, 99, 100, 100, 100, 100… |
| 5 | Every exposure is checked for trails before stacking: the three with an airplane or a satellite are rejected, with the reason shown | pass | All 14, Accepted 11, Rejected 3; reasons: Airplane trail, Satellite trail, Airplane trail |
| 6 | Frames without trails can be selected (button, Ctrl+A, Shift-click, Ctrl-click) and copied to a folder; the originals stay | pass | button 11, Shift-click 4, Ctrl-click 3, Ctrl+A 11, 11 files copied byte for byte |
| 7 | “Erase only the trail” brings those exposures back; “Reject the exposure” leaves them out again | pass | All 14\|Accepted 14\|Rejected 0 |
| 8 | Selecting a frame loads it in the viewer at full resolution | pass |  |
| 9 | Reject (X), restore (P), undo and redo | pass |  |
| 10 | Arrow keys move through frames | pass |  |
| 11 | Auto Stack runs with a live processing panel: real stage, counts, CPU and memory, growing progress | pass | progress 0→7→14→21→29→79→86→93%; UI frame time median 316.6 ms, p95 633.3 ms, max 633 ms over 14 frames |
| 12 | Stack finishes: result shown, report lists frames used and trails removed | pass | Last stack 14 frames blended (lighten, clean background), 3 trails masked. 1200 × 800 px, Dec 5, 2026, 2:01 PM. Took 5 s, background noise 3.6× lower than one frame. Rep… |
| 13 | A finished stack raises the background notification with the real summary | pass | Stack finished: 14 frames blended (lighten, clean background), 3 trails masked |
| 14 | Artifacts tab lists the two airplanes and the satellite; one can be switched to Kept | pass |  |
| 15 | Detected trail is drawn on its source frame | pass |  |
| 16 | With “Reject the exposure”, the three exposures are left out of the stack and the panel says what that costs; back to erasing restores the full stack | pass | rejecting: 11 frames blended (lighten, clean background), 0 trails masked. erasing: 14 frames blended (lighten, clean background), 3 trails masked. |
| 17 | Before / after comparison slider | pass |  |
| 18 | Zoom: 1 = actual pixels, F = fit, wheel zooms, drag pans | pass |  |
| 19 | Tone and colour grading: the seven new sliders are there, change the picture, and one undo takes each change back | pass | 7 sliders; middle of the picture (red, green, blue of 255): 53, 54, 60; with Fade 0.4: 71, 72, 78; with a shadow colour at 60%: 83, 66, 71; after two undos as at the sta… |
| 20 | Tone adjustments: slider changes the value, histogram draws, undo restores | pass |  |
| 21 | Highlights, Shadows and Vibrance sliders work and undo; the viewer shader and the export maths give the same colours | pass | sky brightness 55.9 → 82.6 → 55.9 (of 255); shader vs export: largest difference 0.5 of 255 over 3584 colours on ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero… |
| 22 | Pixel inspector shows position and values under the pointer | pass | Position 605, 441 Red 3.63% Green 3.89% Blue 4.76% |
| 23 | Crop tool sets a crop that can be undone | pass | 667 × 400 |
| 24 | Heal tool retouches the stacked image; undo removes the stroke | pass |  |
| 25 | Export a 16-bit TIFF with adjustments and crop; the file is valid | pass | Star Trails Dec 5.tif: 667×400, 16-bit, ICC profile embedded |
| 26 | Save the project; project and image data are written | pass |  |
| 27 | Home lists the saved project; opening it restores frames, result, crop and adjustments | pass |  |
| 28 | Cancel stops a running stack at once and keeps the previous result | pass |  |
| 29 | A corrupt file is reported in the library and does not block stacking | pass | shown as: Input file contains unsupported image format |
| 30 | If the engine process dies, the app restarts it, says so, and stacking works again | pass |  |
| 31 | Deep Sky project in Professional mode with kappa-sigma, darks and flats | pass |  |
| 32 | Deep Sky stack: calibration, alignment, rejection; satellite trails reported; auto stretch applied | pass | Last stack 8 frames aligned and stacked (kappa-sigma 2.5, quality-weighted), 2 trails rejected. 1000 × 750 px, Dec 5, 2026, 2:07 PM. Took 10 s, total exposure 4 min 0 s,… |
| 33 | Presets: a built-in preset applies its settings and undoes; settings can be saved under a name and applied again | pass | 4 built-in Deep Sky presets; saved “Żółć night set” to the application settings |
| 34 | Macro Focus: Auto Stack fuses the slices and suggests a crop | pass |  |
| 35 | Smart import sorts a mixed folder: lights, darks and flats are recognised and the type is identified | pass | Recognised as Deep Sky Dismiss FITS frames from an astronomy camera: Deep Sky 6 dark frames recognised (no light reached the sensor) 6 flat frames recognised (evenly lit… |
| 36 | The recognised type can be overridden, and switched back | pass |  |
| 37 | Every frame has a score with reasons: a blurred frame, trailed stars and a duplicate file are explained | pass | Stars are 1.4× wider than typical (focus drift, dew or wind) \| Stars are stretched in one direction (tracking error or shake) \| Duplicate of light_000 (copy).fits |
| 38 | Auto Stack leaves the flawed frames out with their reasons; a frame the user restores is kept next time | pass | first stack used 7 of 10, after restoring one frame 8 of 10 |
| 39 | Processing report lists result, timing, total exposure, measured noise gain and the rejected frames; it saves as a file | pass | Deep Sky Dec 5 report.md, 1515 characters |
| 40 | Another stacking method can be compared side by side and adopted | pass | Plain average / Current result |
| 41 | Sky-gradient removal switches on, updates the image statistics, and undoes | pass |  |
| 42 | Thumbnail cache can be measured and cleared from Settings | pass | 0.8 MB in 103 files → 0.0 MB in 1 files |
| 43 | The user guide opens offline in its own window, with every chapter, and closes again | pass | 15 chapters, 45 table rows; window “StackFlow Studio — User guide” |
| 44 | Diagnostics report saves version, hardware and the colour check, with no file or folder names in it | pass | 25 lines; Viewer and export colour maths: agree — largest difference 0.5 of 255 over 3584 test colours (renderer: ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzer… |
| 45 | Settings: “Use of this computer” shows what each choice means in threads and memory, and Low applies after the engine restarts | pass | light 1, balanced 1, full 1 threads on this machine |
| 46 | Settings: dark theme, reduced transparency and reduced motion apply and persist | pass |  |
| 47 | Tab collapses every panel to maximise the photograph, and brings them back | pass | viewer width 850 → 1440 px |
| 48 | Layout adapts to a small window without overflow | pass |  |
| 49 | Home in dark mode | pass |  |
| 50 | Shortcut list and context menu open | pass |  |
| 51 | Source photographs are untouched: every imported file has the same bytes and timestamp as before, and no file was added to or removed from their folders | pass | 51 files in 4 folders verified |

**An earlier run of this suite for 1.4.1 passed 50 of 51.** The check "Frames without trails can be selected … and copied to a folder" waited for the note "11 photographs copied" and got "0 copied, 11 already there": the folder that this check makes beside the test frames was still there from a run of the suite that had been stopped by hand half-way (the run against the 1.4.0 package, stopped when 1.4.1 was started). Nothing was wrong in the application. The folder was removed, the suite now brings its test data back to its original state before every run (`tests/e2e/launch.mjs`), and the run above is the repeat.

**During the work on 1.4.0** the Windows run of the last 1.3.0 code failed in the Deep Sky step (49 of 50) with the note "Still reading your files": the Stack button was live while calibration frames were still being read, and pressing it did nothing. That is issue SF-132, fixed in 1.4.0; the two Windows runs since (1.4.0 and 1.4.1) passed this step.

**Which code the Windows runs tested.** The Windows runs in this report are run 47484843330, on commit e73efdb, the commit 1.4.1 was built from. Two unit tests were added afterwards (a real Nikon NEF through the lean reading, and three copies of it through the picture tools); they are in the 116 of section 1 and were not yet part of the 114 that ran on Windows. The application code did not change between the two.

## 3. End-to-end, packaged application

51 of 51 passed. Same checks and same outcomes as section 2.

## 4. Crash recovery

**Development tree**

| # | Check | Result | What was observed |
|---|---|---|---|
| 1 | An autosave file is written while there are unsaved changes | pass | 0ed85400-d3e5-4d2d-85c5-67dd75b2a1e8.json |
| 2 | After the application was killed, Home offers the unsaved work | pass | Unsaved work found: Macro Focus Dec 5 Macro Focus, 7 frames, last autosaved Dec 5, 2026, 1:53 PM. The stacked image itself is not autosaved. Discard Recover |
| 3 | Recovering restores the frames and the selections made before the crash | pass | Rejected 1 |
| 4 | The recovered project stacks normally | pass | Last stack 6 frames fused (pyramid, halo suppression). 900 × 675 px, Dec 5, 2026, 1:54 PM. Took 5 s. Report Compare a me |

**Packaged tree**

| # | Check | Result | What was observed |
|---|---|---|---|
| 1 | An autosave file is written while there are unsaved changes | pass | 6738f72f-8ad1-4a3e-81a8-12e1d21075da.json |
| 2 | After the application was killed, Home offers the unsaved work | pass | Unsaved work found: Macro Focus Dec 5 Macro Focus, 7 frames, last autosaved Dec 5, 2026, 2:40 PM. The stacked image itself is not autosaved. Discard Recover |
| 3 | Recovering restores the frames and the selections made before the crash | pass | Rejected 1 |
| 4 | The recovered project stacks normally | pass | Last stack 6 frames fused (pyramid, halo suppression). 900 × 675 px, Dec 5, 2026, 2:40 PM. Took 5 s. Report Compare a me |

## 5. Projects from 0.1.0

The 0.1.0 source was checked out from its commit, built, and used to create and save a Star Trails and a Deep Sky project through its own interface (done on 5 December for the 1.3.0 report; the same two project files were used again). Those files were opened in 1.4.1 for this report.

| # | Check | Result | What was observed |
|---|---|---|---|
| 1 | Deep Sky Dec 5.sfproj (deepsky, 8 frames): the file is in the 0.1.0 format | pass | adjustments: exposure, contrast, blacks, whites, stretch, saturation, temperature, tint |
| 2 | Deep Sky Dec 5.sfproj (deepsky, 8 frames): opens with its frames, stacked result and adjustments | pass | exposure 0, stretch 0.202; 1000 × 750 px result shown |
| 3 | Deep Sky Dec 5.sfproj (deepsky, 8 frames): the controls added in 1.1 start neutral, change the picture, and undo restores it exactly | pass | mean 100.3 → 123.3 with Shadows +0.6 → 100.3 after undo |
| 4 | Deep Sky Dec 5.sfproj (deepsky, 8 frames): exports a valid 16-bit TIFF | pass | 1000 × 750, 16-bit |
| 5 | Deep Sky Dec 5.sfproj (deepsky, 8 frames): stacks again with the 1.1 engine: stored settings kept, options added in 1.1 at their defaults | pass | Last stack 8 frames aligned and stacked (trimmed average). 1000 × 750 px, Dec 5, 2026, 2:41 PM. Took 4 s, total exposure 4 min 0 s, background noise 3 |
| 6 | Star Trails Dec 5.sfproj (trails, 14 frames): the file is in the 0.1.0 format | pass | adjustments: exposure, contrast, blacks, whites, stretch, saturation, temperature, tint |
| 7 | Star Trails Dec 5.sfproj (trails, 14 frames): opens with its frames, stacked result and adjustments | pass | exposure 0.4, stretch 0; 1200 × 800 px result shown |
| 8 | Star Trails Dec 5.sfproj (trails, 14 frames): the controls added in 1.1 start neutral, change the picture, and undo restores it exactly | pass | mean 69.8 → 97.1 with Shadows +0.6 → 69.8 after undo |
| 9 | Star Trails Dec 5.sfproj (trails, 14 frames): exports a valid 16-bit TIFF | pass | 1200 × 800, 16-bit |
| 10 | Star Trails Dec 5.sfproj (trails, 14 frames): stacks again with the 1.1 engine: stored settings kept, options added in 1.1 at their defaults | pass | Last stack 11 frames blended (lighten, clean background), 0 trails masked. 1200 × 800 px, Dec 5, 2026, 2:42 PM. Took 3 s, background noise 3.2× lower |

## 6. Windows build artefacts, static inspection

```
release/win-unpacked/StackFlow Studio.exe
  machine: 0x8664 (x64) | subsystem: 2 (Windows GUI)
  version strings: {'ProductName': 'StackFlow Studio', 'FileDescription': 'StackFlow Studio', 'FileVersion': '1.4.1.0', 'ProductVersion': '1.4.1.0', 'OriginalFilename': 'StackFlow Studio.exe'}
  icon images: 7
release/StackFlow-Studio-Setup-1.4.1.exe
  size: 118.2 MB | sha256: a94a5d0ff3ca37577e47edcd159886290dde0c74819def0c95db3fccbc4a9ec1
release/StackFlow-Studio-1.4.1-portable-win-x64.zip
  size: 155.9 MB | sha256: b934a00d18afa231c66152ec2a0d24d6f0762f4c0fa50a8951ffdcc687968c97
```

This shows that the files are well-formed Windows programs carrying the right identity. It does not show that they run.

## 7. Interface responsiveness while stacking

Not run for this build.

## 8. Trail detection on real photographs

The unit tests above use drawn sequences, where the right answer is known exactly. This section is the other half: real night photographs by other people, taken from public repositories for this measurement. They are not included with the program or its source. The script is `scripts/run-eval.mjs`; it runs the same scan the application runs (`engine.scanTrails`, default settings: threshold 6 σ, shortest trail 3%) and compares the result with marks made by hand.

A marked streak counts as found when at least half of its length lies within 14 pixels (plus half the detection's width) of a detection. A detection counts as "not on a marked streak" when less than 30% of it lies near any mark.

**Sequence A: 19 frames, Sony a7S II, 4240 × 2832, dense star field, 240 streaks marked by hand** (test data of the open-source "nighttime timelapse airplane remover"; the marks are its authors').

| | 1.1.1 | 1.2.0 | 1.3.0 |
|---|---|---|---|
| Marked streaks found | 0 of 240 | 159 of 240 (66.3%) | 174 of 240 (72.5%; 74.7% by length) |
| Frames with a marked streak that were flagged | 0 of 19 | 19 of 19 | 19 of 19 |
| Detections not on a marked streak | – | 26 of 186 (14.0%) | 31 of 200 (15.5%) |
| Processor time of the comparison step, per frame (one core) | – | 1.27 s | 0.29 s |

By length of the marked streak (pixels of the full picture): under 40: 1 of 21; 40 to 100: 12 of 13; 100 to 250: 92 of 113; 250 to 600: 60 of 82; over 600: 9 of 11. Looking at the pictures, several of the unmarked detections are real streaks that were not marked, and a few are on the lit foreground; they were not counted one by one.

Every frame of this sequence has between 7 and 21 marked streaks, so "19 of 19 frames flagged" is an easy target here and says little about frames with a single faint streak.

**Sequence B: 32 frames, Canon 5D Mark IV, 2000 × 1333, 60 s exposures, fast low cloud lit from below, no marks** (sample data of an open-source star-trail merger). The detections were looked at one by one. 10 frames are flagged. In 7 of them an aircraft or satellite can be seen (one long trail through two frames, a slower one through five frames, one of them a row of dots from a blinking light); all 7 are flagged. Of the other 25 frames, 3 are flagged: they show a thin bright horizontal line low in the cloud at the same place (possibly a real distant light, possibly not). The two false alarms of 1.2.0 (a row of stars taken for a blinking light) no longer occur.

**Sequence C: 84 frames, 364 × 547, heavily compressed, a palm tree moving in the wind in the foreground, no marks** (sample data of an open-source web star-trail tool). 1 frame of 84 is flagged (in 1.2.0: none). Without the noise floor for 8-bit pictures and the checks above, 44 frames were flagged, on compression blocks and moving fronds.

**1.4.0:** the trail detector is unchanged from 1.3.0 (no line of `src/engine/streaks.ts` was touched), so the figures above stand for 1.4.0 as well; they were not measured again.

**Not measured:** the owner's own 110-frame Nikon Z8 sequence (the report that 1.1.1 caught about 10 of about 50 airplane frames comes from there); raw files (the three sequences are JPEGs; for raw files the scan uses the JPEG the camera stores inside them); fisheye lenses; exposures of several minutes.


## 9. Super-resolution and HDR merge on real photographs

**Super-resolution.** Three real pictures (a still from a television programme, 1366 × 768; a star-trail picture stacked from a real night sequence, 1600 × 1066; one exposure of the Memorial Church set, 484 × 714; none is included with the program) were each taken as the scene. From each, eight frames of a quarter of its width and height were made the way a sensor would see the scene from eight positions a quarter of a frame pixel apart (each frame pixel gathers 4 × 4 scene pixels), with noise added, and saved as JPEG. The engine merged them to twice the frame size, finding the shifts itself. The result is compared with the scene at that size.

| Photograph | Frames | One frame enlarged (cubic) | Merge of eight frames | Shifts found to within |
|---|---|---|---|---|
| Television still | 339 × 190 | 28.8 dB | 32.9 dB | 0.1 pixel |
| Star-trail picture | 398 × 264 | 32.6 dB | 35.2 dB | 0.1 pixel |
| Memorial Church | 119 × 176 | 29.7 dB | 32.9 dB | 0.1 pixel |

(PSNR against the scene; higher is closer. Test `tests/merge.test.ts`, "super-resolution of real photographs"; skipped where the photographs are missing, as on the Windows test machine.) A separate experiment with 4, 8 and 16 frames at random shifts (`scripts/sr-experiment.mjs`) chose the way samples are placed and the amount of sharpening: the method shipped is 1.3 to 4.1 dB closer to the scene than one frame enlarged, and 1.0 to 2.7 dB closer than the first version written for this release.

This measures the merge when the frames really are shifted copies of one still scene. It does not measure a real hand-held burst, where the lens, rolling shutter, small rotations and movement in the scene all cost something.

**HDR merge.** Eight exposures of the Memorial Church bracket (every second one of its sixteen, from very dark to very bright; test data of the OpenCV project) were merged by the engine. The result was looked at: the stained-glass windows, which are burnt out in the long exposures, and the dark interior, which is black in the short ones, both show detail, and no joins are visible. There is no reference picture to measure against, so this is a visual check, plus the test that less than half as much of the merged picture is pure black or pure white as of the middle exposure.

**At full size.** Four frames of 8256 × 5504 (45 megapixels; made by the computer from one picture, half a pixel apart, saved as JPEG) were run through each tool on the two-core Linux test machine with nothing else running. Time, and the largest amount of memory the process held:

| Tool | Result | Time | Memory at its peak |
|---|---|---|---|
| Super-resolution | 16512 × 11008 (182 megapixels), all four frames used, shifts found as (0.49, 0), (0.02, 0.47), (0.51, 0.47) against the true (0.5, 0), (0, 0.5), (0.5, 0.5) | 22 s | 1.81 GB |
| HDR merge | 8256 × 5504 | 14 s | 0.75 GB |
| Long exposure | 8256 × 5504 | 5 s | 0.81 GB |
| Long exposure, *Remove it* | 8256 × 5504 | 6 s | 0.86 GB |
| Action sequence | 8256 × 5504 | 3 s | 0.80 GB |
| Last frame of a time-lapse, growing trails | 8256 × 5504 | 2 s | 0.73 GB |

The first run of Super-resolution at this size, with the code of 1.4.0, held 4.49 GB; that is what 1.4.1 fixes (SF-136). These are one run each on one machine, with the tools run in the test process itself; in the application the work is spread over worker threads, and frames from a camera are larger files than these and take longer to read. No raw file was part of this trial.

## 10. The tools in the real application

| # | Check | Result | What was observed |
|---|---|---|---|
| 1 | The start page offers the nine tools | pass | Pick the best, Sort a shoot, Shoot coach, Time slice, Action sequence, Super-resolution, HDR merge, Long exposure, Make a time-lapse |
| 2 | Pick the best: a folder is measured and every photograph gets a verdict with its reason | pass | 3 keep · 1 maybe · 4 reject |
| 3 | A verdict can be overruled, and the strictness slider moves the limits | pass | Your choice (suggested: reject, softer than the best of 3 similar shots) |
| 4 | Compare view: two similar shots side by side at 100% with their sharpness figures; the other shots of the group can be stepped through; a verdict set there sticks | pass | A2.jpg measures sharper by 21% (on the picture). Left 1.9, right 2.3. |
| 5 | Kind of shoot changes the rules: as a night-sky shoot nothing is compared or rejected for being dark; back to general restores the verdicts | pass | general: 3 keep · 1 maybe · 4 reject; night sky: 4 keep · 2 maybe · 2 reject |
| 6 | Copy the keepers: copies land in “StackFlow picks”, originals stay where they are | pass | A2.jpg, B1.jpg, R1.NEF |
| 7 | Colour labels: an .xmp file beside each raw file; an existing sidecar is not overwritten; JPEGs get none | pass | Colour labels written for 1 raw file: green to keep, yellow for maybe, red to reject. 1 already had an .xmp file, left as it was. 6 files that are not raw got n |
| 8 | Move the rejects: asks first; on yes they move to “Rejected by StackFlow” unchanged, nothing is deleted | pass | A1.jpg, A3.jpg, C1.jpg, D1.jpg |
| 9 | Sort a shoot: finds the night-sky sequence, the time-lapse, the exposure bracket and the single shots | pass | night: 8 exposures of 20 s, 09:00 PM to 09:02 PM \| interval: 12 frames, one every 5 s, 09:17 PM to 09:18 PM \| bracket: 3 frames from 1/500 s to 1/30 s \| single: 2 photog… |
| 10 | A series can be copied into its own folder | pass | Exposure bracket 2125: hdr_125.jpg, hdr_30.jpg, hdr_500.jpg |
| 11 | The night-sky sequence opens in Star Trails with all its frames | pass |  |
| 12 | Make a time-lapse: the frames become a video file that plays, with the right size, length and frame order | pass | Saved Time-lapse.mp4: 1920 × 1080, 24 frames per second, 0.5 s, 0.3 MB, H.264 in an MP4 file. Last frame saved as Time-lapse - last frame.jpg, 960 × 540, 60 KB. Frame br… |
| 13 | Without flicker correction the bright frame is visible in the video (the correction above is real) | pass | brightest frame 21 levels above the typical one |
| 14 | Growing star trails: every frame keeps the brightest of all frames so far, so the video only gets brighter | pass | brightness 93 rising to 104 |
| 15 | The WebM (VP9) path, used where H.264 cannot be encoded, also produces a video that plays | pass | first video was MP4; WebM 157 KB |
| 16 | Vertical video for phones: 1080 × 1920 | pass |  |
| 17 | Cancel during encoding: stops, leaves no partial file, and the video that was already there is untouched | pass | earlier Time-lapse.mp4 unchanged |
| 18 | Shoot coach: finds that the slow-shutter shots are the blurred ones and says so with the counts | pass | 6 of 8 shots taken slower than 1/focal-length are blurred, against 0 of 12 of the faster ones. Around 100 mm, use 1/100 s or faster, raise t |
| 19 | Action sequence: five frames of a burst become one picture with the subject at all five places | pass | Saved Action sequence.jpg: 960 × 640, 402 KB. The subject was found moving in 5 of 5 frames and placed 5 times. |
| 20 | Time slice: twelve frames become one picture whose bands come from successive frames | pass | Saved Time slice.jpg: 960 × 540, 12 slices from 12 frames, 61 KB. |
| 21 | Super-resolution: six frames shifted by fractions of a pixel become one picture of twice the width and height, every frame lined up and used | pass | Saved Super-resolution.jpg: 960 × 640 (0.6 megapixels), 69 KB. 6 of 6 frames used. Every point of the fine grid was filled from real samples. Largest shift between frame… |
| 22 | HDR merge, opened from the exposure bracket that Sort a shoot found: three exposures become one picture between the darkest and the brightest | pass | Saved HDR merge.jpg: 640 × 426, 53 KB, from 3 exposures. Mean brightness 137 (darkest exposure 30, brightest 182). |
| 23 | Long exposure: the burst is averaged; with “Remove it” the moving subject is gone from the picture | pass | Saved Clean scene.jpg: 960 × 640, 414 KB, from 5 frames. Something moved in 5 of them and was left out. |
| 24 | No source photograph was changed or deleted: every file has the same bytes, in its original place or in the subfolder it was moved to | pass | 34 files checked |

On Windows (GitHub Actions): 24 of 24 passed.

- Make a time-lapse: the frames become a video file that plays, with the right size, length and frame order: pass — Saved Time-lapse.mp4: 1920 × 1080, 24 frames per second, 0.5 s, 0.3 MB, H.264 in an MP4 file. Last frame saved as Time-lapse - last frame.jpg, 960 × 540, 60 KB. Frame brightness 91 to 93 of 255.
- The WebM (VP9) path, used where H.264 cannot be encoded, also produces a video that plays: pass — first video was MP4; WebM 157 KB

## 11. Tested and not tested

| Area | Tested by an automated run for this release | Not tested |
|---|---|---|
| Stacking correctness | All three engines against synthetic data with known ground truth: alignment to sub-pixel accuracy, noise reduction against 1/√N, trail removal against an artifact-free reference, calibration, focus fusion against the best physically possible composite; worker threads give the same pixels as the single-threaded path | Real night-sky or macro sequences (none were available); 45.7 MP frames |
| Trail detection | Steady, blinking, twin-light, crossing and curved trails; a faint trail that carries on from frame to frame in a dense star field; first and last frame; cloud wisps, cloud patches and a roofline against a brightening sky refused; no ghost beside a bright trail; per-frame reporting in deep-sky kappa-sigma. **On real photographs:** three sequences by other people, one with 240 hand-marked streaks (section 8) | The owner's sequence; raw files in the real-photograph measurement; meteors; fisheye lenses; exposures of several minutes |
| Frame assessment | Blur, cloud, trailed stars, duplicates, shake, fogging trend, stray light, on measured files and on constructed measurements | Real frames with real defects |
| File formats | TIFF 8/16/32-float, PNG 16, JPEG, FITS float round-trips; ICC profiles; corrupt and mislabelled files; one Nikon D3S NEF and one Sony ARW decoded to linear RGB with metadata | Nikon Z8 NEF, HE/HE* compression, ZWO ASI FITS, other cameras |
| Exports | 16-bit TIFF with crop, adjustments and profile; every format written and read back | Opening the exports in third-party software |
| Projects | Save, reopen, restore of frames, result, crop, adjustments; 0.1.0 projects in 1.1; autosave and recovery after the process is killed | Projects on network drives or removable media |
| Data safety | Every imported source file byte-identical and with unchanged timestamp after all workflows; source folders unchanged; unsaved-changes guard | Power loss during a project save |
| Interface | Every workflow of the three workspaces through the real window: import, selection, stacking with live panel, cancel, artifacts, comparison slider, zoom and pan, adjustments, undo and redo, crop, heal, export, presets, smart import, method comparison, report, gradient removal, settings, themes, reduced motion and transparency, small window, shortcuts, context menu, user guide, diagnostics | Touch and pen input; high-DPI scaling; multiple monitors; screen readers; drag-and-drop from Windows Explorer (the drop handler is exercised only through the folder picker path) |
| Colour | The viewer's shader against the export maths on the test machine's renderer, 2560 colours at ten settings: largest difference 0.5 of 255 | The same check on a real GPU (it runs on demand: Settings → Help → Save diagnostics report) |
| Resilience | Corrupt file in a sequence; engine process killed mid-session and restarted; cancel during stacking | Running out of disk space; running out of memory |
| Performance | For this release: time and memory of the picture tools on four computed 45-megapixel frames (section 9). The stacking benchmarks at 10 to 500 frames in BENCHMARKS.md were measured with 1.1.0 and **not repeated** for this release | Stacking speed of this release; any GPU; the target laptop; frame rate on real graphics hardware |
| Packaging and Windows | Application folder assembled; executable branded and inspected; installer compiled; the packaged application tree run end to end with a Linux runtime; on a Windows machine: silent install, start-up with window, the unit suite and the end-to-end suite | The owner's laptop (where 1.1.0 failed and 1.1.1 has not run yet); uninstaller; file association; SmartScreen behaviour; the finish notification |
| Camera RAW in sequence | Memory over 12 RAW frames stays flat; Cancel in the middle of RAW decodes takes under 0.4 s; both also on Windows | 45-megapixel frames; a 32-thread processor; 100 and more RAW frames |
| Trail check in the application | Synthetic sequences with steady, blinking and twin-light aircraft and a satellite, with and without strong drifting cloud and a brightening sky; reject and erase policies through the interface | The real-photograph sequences through the interface (they were run through the engine's scan directly) |
| Adjustments | Thirteen checks of the tone and colour maths, among them the seven controls new in 1.4 (midtones, fade, hue, colour of shadows and highlights): neutral at zero, direction and size of each effect, greys staying grey; the same settings through the viewer's shader and the export maths; the new sliders moved and undone in the application | Whether the grading looks right on real pictures; a real GPU |
| Pick the best | Frames taken as a set (exposure bracket, focus bracket, time-lapse, night-sky sequence) kept together, ordinary look-alikes still compared (new in 1.4, fabricated measurements). Sharpness measure against pictures blurred by known amounts, with noise, at different brightness and on different subjects; burnt-out and black areas; scene fingerprint; grouping; every verdict and its wording for all five kinds of shoot (fabricated measurements); faces found in real sample photographs, also when blurred, and none in pictures without people (Linux only: the sample photographs are not in the repository, so this test is skipped on Windows); face sharpness against known blur; overruling; the compare view (two pictures at 100%, moving and zooming together, stepping through a group, verdict set there); copy, move (after asking) and colour-label files written and checked on disk; nothing overwritten, nothing deleted; a Nikon NEF measured through its embedded preview | Eyes, expression, composition (not judged at all); real sports, school-event or landscape shoots; faces in profile, small or partly hidden; a shoot of hundreds of files; the labels inside Lightroom or Bridge |
| Shoot coach | Each piece of advice from fabricated shoots with known counts; silence when the numbers are thin; in the application on 20 test photographs with capture data, 6 of them blurred at a slow shutter speed | Real shoots; whether the advice helps |
| Time slice and Action sequence | Bands taken from the right frames in both directions; the moving subject found per frame, overlapping positions skipped, a still scene giving nothing; a hand-held burst with frames shifted by up to 5 pixels lined up first; a subject crossing a plain and a repeating background on a tripod not dragging the frames along; both written to disk by the engine and through the application, and the files read back pixel by pixel | Real bursts and sequences; raw files; a camera that turned between frames (not corrected); very large frames |
| Reading photographs for the picture tools (1.4.1) | Straight to 8 bits against the earlier route through floating-point values: the same picture to within one level of 255, for JPEG, 16-bit TIFF and grey PNG, full size and reduced; a real Nikon NEF and a real Sony ARW: the picture stored inside the file, the same to within one level, about four times faster (160 ms against 660 ms, 310 ms against 1225 ms) | Nikon Z8 NEF and its HE compression; raw files without an embedded full-size picture (they take the earlier route); CMYK and wide-gamut files |
| Lining frames up (new in 1.4) | A known shift found to a few hundredths of a pixel, also between a dark and a bright exposure; patches of plain sky given no say; the uncertainty measure calibrated on detailed, faint and plain patches | Rotation; real hand-held bursts; lens distortion between frames |
| Super-resolution (new in 1.4) | Twelve computed half-size frames with known shifts: every shift found to 0.05 pixel, a 3-pixel grating that no single frame holds is back in the merge, flat areas cleaner than in one frame, a frame of another scene left out; a landscape with plain sky over 60% of the picture: all frames used; **frames made from three real pictures** (8 each, quarter-pixel shifts, noise, JPEG): the merge is 2.6 to 4.1 dB closer to the real scene than one frame enlarged (section 9); through the application: six frames, picture of twice the size, file read back; at full size: four computed 45-megapixel frames into 182 megapixels, time and memory measured (section 9); sharpening in bands equal to sharpening in one piece | A real hand-held burst from a camera; a burst of raw files (three copies of one NEF went through, which shows the files are accepted, not what a burst gains); 45-megapixel frames from a camera; pixel-shift series from a camera |
| HDR merge (new in 1.4) | Fusion takes the room from the long exposure and the window from the short one (computed scene); three exposures on disk, one shifted by 6 pixels, merged with texture in both the dark and the bright half; **a real bracket** (eight of the sixteen Memorial Church exposures, from the OpenCV test data), result viewed: window and interior detail together; through the application from the bracket found by Sort a shoot | Ghosts from moving subjects (not removed); raw files; brackets taken by hand with large shifts |
| Long exposure (new in 1.4) | The average of sixteen noisy frames has a quarter of the noise; with *Remove it* nothing is left of what walked through; through the application on the burst: averaged, then cleaned, files read back | Real water or crowds; hundreds of frames; raw files |
| Use of the computer | The three usage levels in threads and memory; workers started on demand and stopped when idle (with real worker threads); the setting applied through the dialog with an engine restart | Memory and processor use on the owner's computer |
| Sort a shoot | Night-sky sequence, time-lapse, rapid series, exposure bracket and single shots from capture data written into test files the way a camera writes it; a rapid series named as focus bracket, burst of a still scene or action burst from fabricated measurements (new in 1.4); change of lens or rhythm ends a series; copy to a folder; opening a sequence in Star Trails; opening a bracket in HDR merge | Real card contents; cameras that write capture data differently; panoramas (not recognised) |
| Make a time-lapse | Videos encoded in the application, written to disk and played back: size, duration, brightness of every frame; flicker correction on and off; growing trails; H.264 in MP4 and VP9 in WebM; vertical format; cancel leaves no file; the full-size last frame (new in 1.4): the brightest of all frames with growing trails, the corrected last frame without an effect, and through the application at the size of the frames, not of the video | 4K; sequences of hundreds of frames; raw files as frames; playback in other programs; hardware encoders |

