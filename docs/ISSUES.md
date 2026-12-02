# StackFlow Studio — Issue tracker

Severity: **P0** wrong data, data loss, crash or blocked installation · **P1** wrong photographic result or misleading report · **P2** performance or memory · **P3** interface.

"Verified by" names the automated check that fails without the fix. Unit tests are in `tests/*.test.ts`; end-to-end checks are in `tests/e2e/`.

## Found and fixed in 1.1

SF-101, SF-105, SF-111 and SF-112 were found by the end-to-end and compatibility suites; SF-103 by the benchmark; SF-109 by a unit test written before the feature reached the interface.

| ID | Sev. | Problem and how to reproduce | Cause | Fix | Verified by |
|---|---|---|---|---|---|
| SF-101 | P0 | Undo after *Remove sky gradient* did nothing: the undo step was named "Remove sky gradient" but the picture and the switch stayed as they were. Stack a deep-sky set, switch the option on in Adjust, press Ctrl+Z. | The undo snapshot did not contain the gradient setting. | The setting is part of every snapshot; undo and redo re-apply it in the engine and refresh the image statistics. | e2e "Sky-gradient removal switches on, updates the image statistics, and undoes" |
| SF-102 | P0 | No protection against losing work in a crash or power cut. | 0.1.0 only saved on request. | Project state is autosaved every 45 s while there are unsaved changes; Home offers recovery after an unclean exit. | `tests/e2e/recovery.mjs` (kills the process, restarts, recovers, stacks) |
| SF-103 | P1 | One aircraft counted as two trails. 24 MP star-trail benchmark: 100 frames with 6 aircraft reported "8 trails masked". | The longest piece of a blinking trail had run together with what it crossed and was measured 2.7° off; the grouping used that angle, so distant pieces of the same trail formed a second detection. | Detections lying on a longer, nearly parallel detection are folded into it. | unit "a blinking aircraft whose longest piece is measured at a slightly wrong angle is still reported once"; benchmark now reports 6 |
| SF-104 | P1 | Two trails crossing in one exposure were not detected at all. | Their pixels form one X-shaped region, which failed the "is it a line" test and was discarded. | Regions that are not one clean line are searched for separate straight lines; accepted only when two lines really cross, so curved trails and twin aircraft lights are unaffected and solid patches (cloud) are refused. | unit "two different trails that cross stay two detections", "a solid bright patch … is not reported as trails", "a gently curved trail … is still one detection", "two lights of one aircraft … are one detection" |
| SF-105 | P1 | Macro: the first slice of a focus stack was rejected as "camera shake". | The rule compared a slice with one neighbour; end slices legitimately have little in focus. | Only interior slices are judged, against the less sharp of their two neighbours. | unit "macro: a slice far less sharp than its neighbours is camera shake; end slices with little in focus are not"; e2e "Macro Focus: Auto Stack fuses the slices and suggests a crop" |
| SF-106 | P1 | Similar FITS frames were flagged as duplicates. | Duplicates were found by a perceptual hash plus file size; uncompressed frames of one target all have the same size and look alike. | Duplicates are found by a fingerprint of the file contents. | unit "measures real files: … a duplicated file …", "consecutive near-identical exposures are not called duplicates" |
| SF-107 | P1 | The reported noise reduction was too low on pictures with a sky gradient. | The noise estimate included the gradient. | Noise is estimated from differences between nearby pixels. | unit "quality weighting lowers the noise … measured noise gain" |
| SF-108 | P1 | Clean-background star trails showed a faint masked aircraft. | The running mean included the masked pixels of the first frame. | A per-pixel count excludes masked samples from the mean. | unit "clean background averages static areas: no noise bias, less noise, trails intact" |
| SF-109 | P1 | Shadows +1 with Highlights −1 could reverse neighbouring mid-tones (found by the test before the feature was built into the interface). | The two tone bumps overlap in the middle; their slopes added up to more than 1. | Smaller amplitudes; the curve keeps a slope of at least 0.1 everywhere at any slider combination. | unit "shadows and highlights keep black and white fixed and never reverse the order of tones" |
| SF-110 | P2 | Star trails at 24 MP needed 4.4–4.6 GB for 50 frames and more. | Each decoded frame was a new allocation and several were held ahead. | Decode buffers are reused; look-ahead is bounded by the memory budget. | benchmark: peak 4.62 GB → 1.71 GB with identical output (`docs/BENCHMARKS.md`) |
| SF-111 | P3 | On a slow computer one slider gesture with the arrow keys became several undo steps. Reproduced in the software-rendered test environment: six presses, one undo, and the slider went back only part of the way. | Steps were separated by the time between requests reaching the application; a redraw of more than 0.9 s between two presses made them look like separate gestures. | A run of arrow-key presses on a slider is one step. The run ends after a 2.5 s pause read from the key events' own times, on any other key, on a click, on leaving the control, or when anything else changes the undo history. | e2e "Highlights, Shadows and Vibrance sliders work and undo …", "Tone adjustments: slider changes the value, histogram draws, undo restores", compatibility suite "the controls added in 1.1 start neutral, change the picture, and undo restores it exactly" |
| SF-112 | P1 | A project from 0.1.0, stacked again in Beginner mode: the panel said static areas are averaged, but the result was a plain lighten blend. Found by the compatibility test. | The file has no values for the options added in 1.1, and missing meant "off". | Settings missing from an older project take their current defaults; every stored value is kept. | unit "settings from a 0.1.0 project keep every stored value and gain the 1.1 options at their defaults"; compatibility suite "stacks again with the 1.1 engine …" |

## Found and fixed in 0.1.0 (kept for reference)

| ID | Sev. | Problem | Fix | Verified by |
|---|---|---|---|---|
| SF-001 | P0 | 16-bit values were distorted when an ICC profile was involved in reading or writing through libvips; float TIFF was scaled to 0–255. | Deep and float data are read without profile conversion; own TIFF writer; PNG16 written without ICC plus an `sRGB` chunk. | unit "writes a 16-bit TIFF …", "writes a 32-bit float TIFF …", "exports 16-bit PNG and JPEG …" |
| SF-002 | P0 | A failed file write could end the engine process (unhandled stream error). | All write streams are watched; errors are returned to the interface. | unit "serves viewer tiles … exports every format …" |
| SF-003 | P1 | Twin aircraft lights counted as two trails; a satellite labelled airplane; a blinking-only aircraft not removed. | Parallel pieces are merged; classification by gap pattern; rows of dashes are accepted. | unit "lighten-blends all frames and matches the artifact-free ground truth after trail removal" |
| SF-004 | P1 | Deep-sky kappa-sigma reported trails that were not there (random rejections, thin coverage at the borders). | Only strong outliers count; minimum region size; a sky-noise floor on the deviation. | unit "reports only the real trails when coverage is thin at the borders …" |
| SF-005 | P3 | "Engine restarted" message at every start. | Engine connections carry an epoch; only a real restart is announced. | e2e "If the engine process dies, the app restarts it, says so, and stacking works again" |
| SF-006 | P3 | Toolbar and busy indicator off-centre; viewer measured its size mid-transition. | Dock wrappers; layout size instead of transformed size. | e2e screenshots and "Zoom: 1 = actual pixels, F = fit …" |
| SF-007 | P3 | Dragging inside an uncropped image with the crop tool did nothing. | Dragging draws a new crop. | e2e "Crop tool sets a crop that can be undone" |

## Open

| ID | Sev. | Problem | Status |
|---|---|---|---|
| SF-201 | P0 | Installation, launch and uninstallation on Windows have never been run. | Cannot be done in the development environment. First thing to do on a Windows machine. |
| SF-202 | P2 | Stacking does not use the GPU. | Not implemented; see `docs/FUTURE.md`. |
| SF-203 | P2 | Frame rate of the interface during stacking is unverified on real hardware. | Needs the target laptop. |
| SF-204 | P1 | No Nikon Z8 or ZWO ASI2600MC file has been decoded. | Needs sample files. |
| SF-205 | P3 | Installer and executable are unsigned. | Needs a code-signing certificate. |
| SF-206 | P3 | The Windows finish notification is untested and may be suppressed by the system; the taskbar flash does not depend on it. | Needs a Windows machine. |
| SF-207 | P1 | Three or more trails meeting at one point in a single exposure, and strongly curved (fisheye) trails, are handled approximately (see Known limitations). | Accepted for 1.1; manual masks cover the cases. |
