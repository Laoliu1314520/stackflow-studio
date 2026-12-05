# StackFlow Studio — Issue tracker

Severity: **P0** wrong data, data loss, crash or blocked installation · **P1** wrong photographic result or misleading report · **P2** performance or memory · **P3** interface.

"Verified by" names the automated check that fails without the fix. Unit tests are in `tests/*.test.ts`; end-to-end checks are in `tests/e2e/`.

## Found and fixed while building 2.0 (Liquid Glass)

None of these was in a published version; they were found by the new acceptance tests or by looking at screenshots, and are listed because each now has a check.

| ID | Sev. | Problem | Cause | Fix | Verified by |
|---|---|---|---|---|---|
| G-1 | P3 | Buttons and fields inside a panel were drawn dark and garbled. | The CSS variable that carries a surface's filter was inherited, so a button took its panel's filter, which is made for the panel's size. | The variable is registered as not inherited. | `glass.mjs`: rendering levels (no surface points at a filter that does not belong to it) |
| G-2 | P3 | After a change of rendering level, small controls pointed at a filter that no longer existed and showed no backdrop treatment at all; while a slider was dragged, surfaces could flicker. | All filters were deleted the moment the material changed. | Filters belong to a generation; an old one stays until the surface has its new one, and a surface that may no longer refract is cleared. | `glass.mjs`: rendering levels |
| G-3 | P3 | Reduce transparency no longer gave solid panels. | The new surface rule outranked the old rule for reduced transparency. | A rule written to outrank it. | `run.mjs`: settings (dark theme, reduced transparency…) and slow drawing |
| G-4 | P3 | Surface tint had no effect on surfaces that stand over a declared backdrop (viewer panels, start-page plates, the laboratory). | The rule for a declared backdrop overwrote the tint. | The tint is prepared for a light and a dark base, and the rule picks between them. | `glass.mjs`: every property (surface tint) |
| G-5 | P3 | How far a pressed button is squeezed followed the Animation slider one change late. | Buttons read the value when they were last drawn. | The values are a small store that buttons follow. | `glass.mjs`: every property (animation) |
| G-6 | P3 | After Roundness changed, the optics of a surface still used the old corner. | The corner was read only when a surface changed size. | Read again when the material changes. | `glass.mjs`: every property (roundness: the corner of the surface and of its optics alike) |
| G-7 | P3 | The label of the chosen segment was white on a white thumb on dark glass in the light theme (the Frame / Result switch under a dark photograph). | The thumb kept the bright style of the light theme. | On dark glass the thumb is the faint lens of the dark theme. | Seen in a screenshot; checked by reading the applied style, no measuring test |
| G-8 | P2 | The measurement of drawing speed ran only while the window was at rest, when glass costs nothing. | It was written for blur. | Times are also collected while something scrolls (`MotionPacing`), and counted separately. | `tools.test.ts` (collector); `run.mjs`: slow drawing (the two kinds are counted apart). That a real scroll feeds it has no automatic test. |

## Found and fixed in 1.1.1

Reported from the first run on a real Windows laptop (32 GB, Nikon Z8 files): memory at 31.0 of 31.1 GB two frames into a 119-frame stack, Cancel without effect, airplane detection without visible effect.

| ID | Sev. | Problem and how to reproduce | Cause | Fix | Verified by |
|---|---|---|---|---|---|
| SF-120 | P0 | Memory grew with every camera RAW frame until the computer ran out. Stack a sequence of RAW files and watch the engine's memory. | A new RAW decoder was created per frame so that its memory would be returned when it was dropped. Dropped decoders are never collected; each kept its whole heap (measured: +430 MB per 26 MP frame). Not seen before because no test stacked more than one RAW frame. | One decoder per worker thread, reused. Workers collect garbage after each frame. | unit "a sequence of RAW frames does not grow memory from frame to frame" (12 frames, growth under 160 MB; the old code grew about 200 MB per frame) |
| SF-121 | P0 | On a processor with many cores, a stack of large RAW frames used tens of gigabytes within seconds. | One decode was started per worker (cores − 1), each needing over 1 GB for a 45 MP frame, and the memory plan counted only the decoded picture. | RAW work runs on a few workers only, chosen from frame size and free memory; the budget starts from free memory; automatic worker count is capped at 16; a low-memory guard drops to one frame at a time. | unit tests of the pool through the RAW stack; Windows CI run; **not yet re-run on the reporting machine** |
| SF-122 | P0 | Cancel did nothing visible for a long time during stacking. | Cancel was only looked at between frames, and gave no feedback. With slow frames (large RAW, memory exhausted) that is many seconds to minutes. | Cancel stops and replaces the workers that are in the middle of a frame; the stack ends at once. The button shows "Cancelling…". | unit "Cancel stops a stack in the middle of RAW decodes at once, and the engine stacks again afterwards" (under 0.4 s); e2e "Cancel stops a running stack at once and keeps the previous result" |
| SF-123 | P1 | Airplane detection "did not work": nothing was flagged or rejected before stacking. | Trails were only looked for while stacking, and frames with trails were never rejected, only masked. | A scan runs as soon as frames are read; frames with trails are shown and, in Star Trails, rejected by default or have only the trail erased, as chosen. | unit tests in `tests/scan.test.ts`; e2e "Every exposure is checked for trails before stacking …", "“Erase only the trail” brings those exposures back …", "With “Reject the exposure” …" |
| SF-124 | P1 | Under drifting cloud or a brightening sky, real trails were missed and false ones reported. | Broad brightness changes between exposures were thresholded together with thin streaks. | The broad change, measured on the neighbouring frames, is removed first. | unit "still finds them under drifting cloud and a brightening sky, and raises no false alarm" (fails with the 1.1.0 detector) |
| SF-125 | P1 | Automatic rejection was only applied at the moment of stacking, so the library did not show beforehand what would be used. | By design in 1.1.0. | Applied as soon as frames are read and checked, in all three workspaces; kept in step when options or findings change. | e2e trail checks above; smart-import and macro e2e checks |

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
| SF-126 | P0 | 1.1.1 trail detection found 0 of 240 hand-marked streaks on a real sequence (the owner saw 10 of about 50 frames caught). | Fixed in 1.2.0: detection rebuilt; 159 of 240 on the same frames. |
| SF-127 | P1 | A bright trail left a pale ghost detection in the neighbouring frames. | Fixed in 1.2.0 (a candidate must lie on sky that is plain in the neighbours too). |
| SF-128 | P1 | A sky that brightened for one exposure produced a trail along the horizon. | Fixed in 1.2.0 (a line must stand above both of its sides). |
| SF-208 | P1 | Trail detection misses about a third of hand-marked streaks (short or faint ones) and raises occasional false alarms in cloud. | Open; numbers in the test report. |
| SF-209 | P2 | Pick the best has no face or eye detection and its limits are not tuned on real shoots. | Open; stated in the interface. |
| SF-210 | P2 | Colour-label sidecars are untested inside Lightroom. | Needs Lightroom. |
| SF-129 | P0 | Pressing Stack while the trail check was being restarted did nothing, silently (seen as an intermittent failure of the Windows tests of 1.2). | Fixed in 1.3.0: Stack waits for a check that matches the project, and says so. |
| SF-130 | P1 | The program used all processor threads but one by default and kept its worker threads and their memory while idle. | Fixed in 1.3.0: Medium default, usage setting, idle shutdown. |
| SF-131 | P2 | Move the rejects removed photographs from the list that were not moved. | Fixed in 1.3.0. |
| SF-211 | P1 | Pick the best does not judge eyes or expression; faces are found only when looking toward the camera. | Open; stated in the interface. |
| SF-212 | P2 | Action sequence needs a camera that did not move (no alignment of frames). | Fixed in 1.4.0: hand-held frames are lined up first (shift only). |
| SF-132 | P0 | Pressing Stack while calibration frames were still being read showed a note and did nothing (the cause of the intermittent Deep Sky failure in the Windows tests of 1.3). | Fixed in 1.4.0: Stack waits for them and starts by itself. |
| SF-133 | P1 | Pick the best rejected the dark frame of an exposure bracket as black, and all but one frame of a time-lapse as look-alikes. | Fixed in 1.4.0: frames taken as a set are kept as a set. |
| SF-134 | P1 | Lining up frames followed a subject that crossed a plain or repeating background (found while testing the new tools). | Fixed in 1.4.0 before release: a shift counts only when most of the picture agrees on it. |
| SF-135 | P1 | The first version of super-resolution was no closer to the real scene than one frame enlarged when 4 to 8 frames had arbitrary shifts (found by measuring on real photographs). | Fixed in 1.4.0 before release: samples are shared among the four nearest grid points; 1.0 to 2.7 dB better. |
| SF-213 | P2 | Super-resolution, HDR merge and Long exposure line frames up by shift only; rotation is not corrected. | Open. |
| SF-214 | P2 | HDR merge does not remove ghosts of things that moved between exposures. | Open. |
| SF-215 | P2 | Super-resolution is untested on a real hand-held burst from a high-resolution camera. | Needs the owner's photographs. |
| SF-136 | P1 | Super-resolution of 45-megapixel frames needed 4.5 GB of memory in 1.4.0, more than three times what its own memory check asked for (found by running it at full size after publishing). | Fixed in 1.4.1: 1.8 GB measured; frames read straight to 8 bits, sharpening in bands, JPEG written without whole-picture buffering. |
| SF-137 | P1 | A picture tool that failed or was cancelled half-way could leave a broken file, or overwrite a good picture saved earlier under the same name; Cancel during the final save still produced a file. | Fixed in 1.5.0: written under a temporary name, put in place only when finished; Cancel means no file. |
| SF-138 | P1 | Choosing other photographs, clearing the list or changing the tool while a picture was being made left its progress and, later, its result showing in the wrong place. | Fixed in 1.5.0: the picture is stopped. |
| SF-139 | P2 | Cancel did nothing during the "full-size last frame" step of a time-lapse; a picture started while a video was being encoded mixed up the two progress bars. | Fixed in 1.5.0. |
| SF-140 | P2 | "Input file contains unsupported image format" and "The frames are not all the same size" did not say which file. | Fixed in 1.5.0: every such message names the file. |
| SF-141 | P1 | Super-resolution laid something that moved during the burst over itself (ghosts). | Fixed in 1.5.0: the first frame alone is used where the frames disagree. |
| SF-142 | P1 | Pick the best redrew the whole list for every photograph measured, and drew and blurred every card whether on screen or not: with several hundred photographs the window stuttered. | Fixed in 1.5.0; figures in the test report. |
| SF-143 | P2 | The nine tool cards stayed three across in a narrow window (a style rule added twice overrode the narrow layout). | Fixed in 1.5.0. |
| SF-144 | P2 | The compare button on a result shrank when held, so the pointer could end up outside it and the comparison flickered (found by the test written for it, before release). | Fixed in 1.5.0. |
| SF-216 | P2 | The automatic lighter look has not been seen to trigger on a real slow graphics chip. | Needs such a computer. |
