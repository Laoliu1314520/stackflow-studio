# StackFlow Studio 2.0.1 — Release notes

Version 2.0.1, built 5 December 2026.

## The last frame of a time-lapse: never smaller than 4K

*Make a time-lapse > Also save the last frame as a picture* could give a small, soft picture. Two causes, both fixed:

- **Small frames gave a small picture.** The picture was saved at the size of the frames, whatever that was. It is now at least 3840 pixels on the longer side (4K): frames that are smaller are enlarged, and the result line says so ("enlarged from your 1920 × 1280 frames to 4K"). Enlarging adds pixels, not detail: the picture fills a 4K screen cleanly, but it cannot be sharper than the frames it came from. Frames of 4K and above are saved at their own full size, as before.
- **Raw files could be read from the small preview stored inside them.** For speed the picture tools take the finished picture a camera stores inside a raw file. Many cameras store only a small one (often 1620 × 1080), and that was accepted. It is now used only if it is (nearly) as large as the sensor's own picture; otherwise the raw data is developed at full size. This applies to every picture tool (super-resolution, HDR merge, long exposure, time slice, action sequence), not only to the last frame. It is slower for such files, and it is the right picture.

Not tested with a real raw file that stores a small preview: the three raw samples at hand all store full-size ones, so for them nothing changes, and the new path was not run on a real file. The enlargement is tested (a unit test, and through the program on 960 × 540 frames, which now give 3840 × 2160).

# New in 2.0.0

Version 2.0.0, built 5 December 2026. Projects from 1.5, 1.4, 1.3, 1.2, 1.1 and 0.1.0 open in 2.0.0. Nothing was removed: every workspace, tool, setting and shortcut of 1.5.0 is still there and works as before.

## Liquid Glass: the interface bends what is behind it

Until now the panels of the program were blurred glass: they softened the backdrop and nothing more. In 2.0 every bar, panel, card, button, menu and dialog is a piece of glass with a curved edge that **refracts** the backdrop.

- **Real refraction, from the shape of each surface.** For every surface the program works out, from its size, its corner radius and the width of its curved edge, how a ray of light is bent on its way through (Snell's law, glass of refractive index 1.5 by default), and from that where every point of the surface takes its picture from. The shift is largest at the very rim, falls away across the bezel and is nothing in the middle; the body is very slightly enlarged. This is applied to the live backdrop by the browser engine inside the program, so whatever scrolls or moves behind the glass is bent as it moves. It is not a blur and not a picture of a distortion.
- **Colour at the edge.** Red, green and blue are bent by slightly different amounts, as in real glass. The result is a fringe of at most about a pixel at the rim.
- **Light.** A rim that is brightest on the side the light comes from, shading that gives the slab its thickness, a sheen that leans towards the pointer, a soft shadow underneath.
- **Three weights of one material**: thin for buttons and fields, medium for bars and cards, thick for dialogs and side panels (the most frost, so that text stays readable over anything).
- **It reads the room where it can.** Over a photograph in the viewer the panels become dark glass with light text or light glass with dark text, from the brightness of the photograph; the plates on the start page are dark glass over their artwork.
- **Motion.** A control lifts slightly under the pointer and a ripple runs once through its refraction; pressed, it is squeezed by two to four per cent and bends the backdrop harder while held; released, it springs back. A surface that changes size keeps its optics while it moves. At rest nothing moves at all.

## Yours to set: Settings > Glass

- **Material**: Cinematic (the default), Clear, Crystal, Frosted, and Custom as soon as a slider is moved.
- **Eight sliders**: Light, Refraction, Depth, Dispersion, Frost, Splay, Transparency, Roundness.
- **Rendering quality**: Automatic, Ultra, High, Balanced, Performance, Compatibility. What each level draws is in the user guide.
- **The material laboratory**: the glass over a grid, a photograph and a moving pattern, with seventeen properties on sliders (the eight above and bezel width, magnification, ambient shadow, specular, spring stiffness, animation, refractive index, light direction, surface tint), a slab to drag about, and a switch that takes the refraction away so that you can see what it does.

## Slower computers

- On **Automatic** the glass starts at High. The program measures how fast the window is drawn, now also *while something is being scrolled*, which is when glass costs most. Two slow measurements in a row (fewer than about 30 pictures a second) take it one level down, with a note; below Performance the glass is replaced by plain panels for the session.
- A computer with **no graphics chip** gets plain panels from the start, as before.
- **Reduce transparency** gives solid panels with no filter of any kind.
- The cards in long lists of photographs never refract. They are content, and there can be hundreds.

## How it was checked

A new suite, `tests/e2e/glass.mjs`, runs the real program and measures screenshots: where grid lines appear under the glass, how far apart the colours lie, whether words moved, whether anything changes while nothing happens. The figures of the run for this release are in the test report. In short: a grid line 12 pixels inside the edge of a test slab is seen 3.33 pixels from its true place (the optical model says 3.11), a line in the middle 0.00 pixels from it; with refraction switched off the line near the edge is back to within 0.01 pixels and the body is as soft as before; red and blue lie 0.58 pixels apart at the edge and 0.00 in the middle; words on the glass are the same pixels with refraction on and off; two pictures of the idle window a second and a half apart are identical.

## What has not been tested

- **Nothing in this version has been run on a computer with a graphics chip**, and that is where the glass is meant to be seen. Both test machines draw in software. On them the full glass is slow when the whole backdrop moves under it (with the whole backdrop of the laboratory moving under nine refracting surfaces, a picture every 0.85 seconds at High against every 0.68 seconds with plain blurred panels, on a two-core machine without a graphics chip); what the frame rate is on a graphics chip was not measured, and no claim about it is made. The automatic step-down is there for the case that it is too slow.
- The step-down itself was tested with made-up drawing times and by its effect in the real window. It has not been seen to trigger by itself on a real slow graphics chip.
- A screen of twice the pixel density was tested on Linux only. Touch screens and Windows scaling of 125% and 150% were not tested.
- Nothing has been run on your computer or your photographs.

# New in 1.5.0

## Bugs fixed in the tools

Every picture tool was run on seventeen kinds of awkward input: very small, odd-sized, grey, transparent, turned, very wide, all-black, all-white and 16-bit frames; frames of different sizes; a damaged, an empty and a missing file; one and two frames; a cancel at three moments; a second picture started during the first. What that turned up, and what a read through the tools' own logic turned up, is fixed:

- **A failed or cancelled picture could replace a good one.** A tool wrote straight into the file you named. If it failed half-way, or you pressed Cancel during the final save, a picture you had saved earlier under that name was gone or broken, and Cancel could still leave a file. Pictures are now written under a temporary name and put in place only when finished. **Cancel means no file.**
- **A picture kept going after you had moved on.** Choosing other photographs, clearing the list or changing the tool while a picture was being made left its progress bar, and later its result, showing in the wrong place. The picture is now stopped.
- **Cancel did nothing during the last step of a time-lapse** (the full-size last frame). It now stops that step; the video, already saved, stays.
- **Messages did not say which file.** "Input file contains unsupported image format" is now "*IMG_0042.jpg could not be read: it is damaged, empty, or not a picture this program can open*"; a missing file and a frame of a different size are named too.
- **Super-resolution: something that moved was laid over itself.** A person or a branch that moved during the burst appeared several times, faintly. Where the frames disagree, the first frame is now used alone.
- **Narrow windows:** the nine tool cards stayed three across. They now go to two, then one.
- **The compare button** on a result (new in this version) shrank when held, so the pointer could slip off it; found by its own test and fixed before release.

## Smoother on slower computers

- **The look adapts to the computer.** The program measures how fast the window is really drawn. Below about 30 pictures a second, on two measurements in a row, it turns the blur behind the glass off for the session and says so. *Settings > Appearance > Lighten the look when drawing is slow* switches this off.
- **Pick the best with many photographs.** With 400 photographs on the two-core test machine (software drawing): while they were being measured, the window drew 241 pictures instead of 74 (a new picture every 100 ms in the middle, before every 267 ms; longest pause 0.8 s, before 1.3 s). Scrolling the finished list: a picture every 133 ms in the middle, before every 233 ms. Three causes: the whole list was redrawn for every photograph measured; every card was drawn whether on screen or not; and the page laid itself out in a way that grew with the length of the list.
- **Every picture tool checks memory first** and says so if a picture needs more than is free, instead of failing half-way.

These figures compare two versions on one machine without a graphics chip. They are not what to expect on yours.

## More detail

- **What became of every frame.** Under the picture, the frames are listed in the order they were taken, with shutter time. After the picture is made each one says: *the reference*, *moved back 3.2 px*, *left out: did not line up*, *34% of the blend*, *band 7*, *subject placed*, *2.1% left out*.
- **Details of the result:** size and megapixels, file and size, frames used, how far frames were moved, how much of a super-resolution picture is real detail, where something moved, and the time taken. The time-lapse result has the same list.
- **Hold to compare with the first frame**, on every result.

## Smooth transitions

Pages, tools and results now change with a short movement instead of a jump: the tool and its title cross-fade when you switch; the result picture fades in over the first frame; progress, result and details rise into place one after the other; cards of a list arrive in sequence; photographs fade in when they have loaded; the start-page tools arrive row by row. *Reduced motion* (Settings, or the Windows setting) turns all of it into instant changes.

## What has not been tested

Nothing in this version has been run on your computer, on a computer with a real graphics chip, or on your photographs. "Every device" rests on two test machines (see the known limitations). The automatic lighter look has been tested with made-up drawing times, not seen to trigger on a real slow graphics chip.

# New in 1.4.1

## The picture tools need far less memory

Found by running the new tools on 45-megapixel frames right after 1.4.0 was published:

- **Super-resolution of four 45-megapixel frames into a picture of 182 megapixels: 1.8 GB of memory at its peak instead of 4.5 GB**, and 22 seconds on a two-core test machine. Three causes, all removed: every frame was turned into floating-point values and back when it was read (540 MB per frame, four frames at a time); the finished picture was sharpened in one piece; and the JPEG encoder held the whole picture a second time to make the file a few per cent smaller.
- The same lean reading is used by HDR merge, Long exposure, Action sequence, Time slice and the last frame of a time-lapse. On the same four 45-megapixel frames they each stayed below 0.9 GB: HDR merge 14 s, Long exposure 5 s, Remove it 6 s, Action sequence 3 s, last frame 2 s.
- The memory check that runs before a large merge now asks for what the merge really needs.
- The progress line shows *Sharpening and saving the picture* during the last step of Super-resolution, which takes a while on a large picture.
- JPEG files written by these tools are about a tenth larger than in 1.4.0 at the same quality (that is the price of the encoder not holding the whole picture).

Everything else is as in 1.4.0, described below.

## Three new tools

- **Super-resolution.** A burst of one still scene (hand-held, or a pixel-shift series) becomes a picture with twice the width and twice the height: 45 megapixels become 180. The frames are lined up to within a tenth of a pixel; frames that do not line up are left out and counted. On frames made from three real pictures, eight frames came 2.6 to 4.1 dB closer to the real scene than one frame enlarged.
- **HDR merge.** An exposure bracket becomes one picture with detail in the brightest and the darkest parts, blended so that it looks like a photograph. Sort a shoot offers *Merge as HDR* on every bracket it finds.
- **Long exposure.** Many short frames are averaged into one long exposure with smooth water and clouds; or, with *Remove it*, everything that moved is left out and the scene comes out empty.

## Time-lapse: the last frame as a picture

*Make a time-lapse* now also saves the last picture of the video as a JPEG at the full size of your frames (on by default). With growing star trails that is the finished star-trail picture of the whole sequence.

## More adjustments

Seven new controls in *Tone and colour grading*: **Midtones**, **Fade**, **Hue**, and a colour with an amount for the **shadows** and for the **highlights** (colour grading). They are non-destructive, undoable, and the viewer and the exported file agree (checked on every start of the test suite).

## Recognition

- **Pick the best** keeps sets together. The frames of an exposure bracket, a focus bracket, a time-lapse or a night-sky sequence are no longer judged against each other. Before, the dark frame of a bracket was rejected as "almost entirely black", and all but one frame of a time-lapse as look-alikes.
- **Sort a shoot** tells a focus bracket from a burst of a still scene and from an action burst, by looking at the pictures, and offers the fitting tool for each.
- **Action sequence** and **Long exposure** line up hand-held frames before looking for what moved. A shift counts only when most of the picture agrees on it: a subject crossing a plain sky, or a repeating pattern, no longer drags the frames along.

## Fixed

- **Stack did nothing while calibration frames were still being read.** The button was live as soon as the light frames were read; pressing it while darks, flats or bias frames were still on their way showed a note and nothing else. Stack now waits for them and starts by itself. (This was the cause of an intermittent failure of the Deep Sky step in the Windows tests of 1.3.)
- Sizes below 1 MB are shown in KB instead of "0.0 MB".

## Lighter and faster

- The frames of a merge are read side by side, as many at a time as the *Use of this computer* setting allows, and each is measured as soon as it arrives; a long series no longer waits in memory.

## What has not been tested

Nothing in this version has been run on your own computer or on your own photographs by me. The new tools are tested on computed pictures with known answers, on a real exposure bracket (eight exposures of the Memorial Church set), and on frames made from three real pictures for the super-resolution measurement; not on a real hand-held burst from a 45-megapixel camera. See the known limitations.

# New in 1.3.0

## Lighter on the computer

- **Use of this computer** (Settings): Low, Medium or High. The default is now Medium, half of the processor's threads, where earlier versions took all but one.
- Worker threads are started when there is work and shut down after 15 seconds without any, so the program holds no worker memory while you only look at a result.
- The airplane check costs about a quarter of the processor time it did in 1.2 (measured on a real 12-megapixel frame: the comparison step went from 1.27 s to 0.29 s).

## Fixed

- **Stack sometimes did nothing.** If Stack was pressed while the frames were still being checked for trails and that check was restarted (files still arriving, a setting changed), the stack never started and nothing was shown. This is what made the Windows test of 1.2 fail four times out of five. Stack now waits for a check that matches the project and says so.
- *Move the rejects* removed a photograph from the list even when it could not be moved.
- A steady trail with a few breaks was labelled as a blinking aircraft.

## Trail detection

Finds more: on the real sequence with 240 hand-marked streaks, 174 are found (1.2: 159; 1.1.1: none), with 31 of 200 detections not on a marked streak. On the cloudy sequence the two false alarms of 1.2 are gone. Numbers and limits are in the test report.

## Pick the best: kinds of shoot, faces, compare

- **Kind of shoot**: General, Sports and action, Events and people, Landscape, Night sky. Each changes what counts as the same scene, where sharpness is looked for, and how strict exposure is.
- **Faces**: for people and action, sharpness is judged on the faces when they look toward the camera. A picture focused on the background is rejected even though "something" in it is sharp. Eyes and expressions are not judged.
- **Compare**: two shots side by side at 100%, moved and zoomed together, with their sharpness figures and the difference in percent.
- Every card shows its sharpness figure and what it was measured on.

## Three new tools

- **Shoot coach**: reads a finished shoot and says which settings went with the shots that failed, with the counts.
- **Time slice**: one picture whose bands come from successive frames of a sequence.
- **Action sequence**: a burst becomes one picture with the moving subject at every stage.

## New in 1.2.1

- **Select and copy frames in the library.** Shift-click selects a range, Ctrl-click adds or removes one, Ctrl+A selects everything the library is showing (so with *Accepted* chosen, every accepted frame). *Select frames without trails* selects every frame in which no trail was found. *Copy to a folder* copies the selection into a folder named “StackFlow selection” beside the originals; nothing is moved, changed or overwritten.

The rest of this document describes 1.2.0 and earlier.

Version 1.2.0, built 4 December 2026. Two things: the airplane and satellite check was rebuilt and measured on real photographs for the first time, and there are three new tools beside the stacking workspaces. Projects from 1.1 and 0.1.0 open in 1.2.0.

## Trail detection, rebuilt

The 1.1.1 check found about 10 of roughly 50 airplane frames in the owner's 110-frame sequence. To find out why, it was run on a public sequence of 19 real night frames (Sony a7S II) in which 240 airplane and satellite streaks had been marked by hand. **It found none of the 240.** It widened each neighbouring frame before comparing, which in a sky full of stars hides everything but the brightest trails, and it only accepted long ones.

The new check:

- compares each frame with its neighbours pixel for pixel, in units of the local noise;
- looks for lines with a filter that asks "is most of this line lit?" in 36 directions;
- accepts a line when it is long and solid, **or when it carries on in the next frame along the same line**, which is how faint and short pieces of a flight path are found;
- finds rows of dashes from blinking lights separately;
- throws out what is not a moving point of light: soft wisps of cloud (edges not sharp enough), cloud edges, rooflines against a sky that changed brightness, moving leaves;
- treats the first and last frame, which have one neighbour only, properly;
- runs the comparisons on all worker threads.

Measured on real photographs (none of them the owner's):

| Sequence | Result |
|---|---|
| 19 frames, 240 hand-marked streaks, dense stars | 159 of 240 streaks found (66%); all 19 frames flagged; 26 of 186 detections are not on a marked streak (several of those are real streaks that were not marked) |
| 32 frames with fast low cloud | the 7 frames in which an aircraft can be seen are all flagged; 5 of the other 25 are flagged too (3 show a thin bright line near the horizon that may be real, 2 are false alarms) |
| 84 small, heavily compressed frames with a palm tree moving in the wind | no frame flagged |

Per length, on the 240: streaks shorter than 40 pixels of the full picture 1 of 21, 40 to 100 pixels 11 of 13, 100 to 250 pixels 88 of 113, 250 to 600 pixels 52 of 82, longer 7 of 11. The long ones that are missed are faint satellites. The numbers for 1.1.1 on the same frames: 0 of 240.

What this means in practice is in the user guide under *Airplane and satellite trails*. It has not been run on the owner's Nikon Z8 sequence.

*Shortest trail to remove* now applies to trails accepted on their own; a piece that continues a trail from the neighbouring frame is accepted from 11 preview pixels up.

## New: three tools beside the workspaces

On the start page under *More than stacking*:

- **Pick the best** measures every photograph of a shoot for sharpness and exposure, groups shots of the same scene, and marks each Keep, Maybe or Reject with the reason. Keepers can be copied to a folder, rejects moved to a subfolder (after asking; nothing is deleted), and colour labels written as `.xmp` files for Lightroom.
- **Sort a shoot** finds the night-sky sequences, time-lapses, bursts or focus brackets and exposure brackets in a folder from the capture data, and opens each in the right place.
- **Make a time-lapse** turns a sequence into an MP4 (or WebM) video in Full HD, 4K, square or vertical, with flicker correction and optional growing or comet star trails.

What they do not do is stated in the user guide and in the known limitations; the short version: Pick the best judges sharpness and exposure, not faces or composition.

## Fixed in 1.2.0

- A bright trail no longer leaves a pale "ghost" detection in the frame before and after it.
- A sky that brightens for one exposure (headlights, lightning) no longer produces a trail along the horizon or a roofline.

## Earlier: fixed in 1.1.1

### Memory filling up with camera RAW files
- **Every RAW frame leaked its decoder's memory** (about 430 MB per 26-megapixel frame, more for larger sensors). A new decoder was created for each frame on the assumption that dropping it would free its memory; it does not. There is now one decoder per worker thread, reused for every frame. Measured over a sequence of RAW frames, memory stays flat.
- **Too many frames were decoded at once.** One decode ran per processor core, so a 32-thread laptop started about 30 at the same moment. RAW frames are now decoded on a few threads only, chosen from the frame size and the memory that is free when the stack starts.
- The automatic memory budget now looks at free memory, not only installed memory, and a stack that finds the computer nearly out of memory drops to one frame at a time and says so.
- The processing panel shows the memory StackFlow Studio itself uses, separately from what all programs use.

### Cancel
- **Cancel now stops at once.** It used to wait for the frame in progress, which with large RAW frames (or a computer short of memory) meant many seconds with no sign that anything was happening. The workers in the middle of a frame are stopped and replaced; the button shows "Cancelling…" immediately. Measured in the tests: under 0.4 s in the middle of RAW decodes.

### Airplane and satellite detection
- **Frames are checked for trails before stacking**, as soon as they have been read. The library shows which frames have an airplane or satellite trail, and the Artifacts tab lists the trails. Before, detection only ran during the stack, so nothing was visible beforehand.
- **Star Trails: "Reject the exposure" or "Erase only the trail".** By default an exposure with a trail is rejected and only accepted exposures are stacked. Rejecting leaves a short gap in the star trails for each exposure left out; "Erase only the trail" keeps the exposure and removes just the trail. The panel says how many exposures were left out and how to switch.
- **Detection no longer fails under changing skies.** Drifting cloud or a brightening sky between exposures could hide real trails and raise false ones. The broad change between exposures is now removed before looking for thin streaks.
- **Accepted / rejected is applied in all three workspaces** as soon as frames are read and checked, with the reason shown: trails and stray light in Star Trails; blur, cloud, trailing and duplicates in Deep Sky; shake and blur in Macro Focus. Frames you restore with P stay restored.

### Verified on Windows for the first time
- The installer was run on a Windows machine (GitHub's Windows Server 2025 runner): silent install, files and shortcuts in place, the application starts and shows its window.
- The numerical tests (63 of 64 pass; one is skipped because it needs a sample file that is not in the repository), the end-to-end suite (48 of 48) and the crash-recovery test (4 of 4) now also run on a Windows machine, on every change. That machine has 4 processor cores, 16 GB of memory and no graphics card.
- **Not yet done:** running 1.1.1 on the laptop where 1.1.0 failed, with the Nikon Z8 files. The fixes are tested with a 12-megapixel Nikon RAW file on 2 and 4 cores, not with 45-megapixel files on 32 threads.

# StackFlow Studio 1.1 Professional — Release notes (1.1.0)

Read [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md) before relying on this release: stacking runs on the processor only.

## New

### Knows which frames are good, and says why
- Every frame gets a quality score with reasons in plain words: blurred or out of focus, camera shake, noise, clipped highlights, too dark, clouds or stray light, trailed stars from a tracking error, a fogging lens, duplicate files.
- Auto Stack leaves seriously flawed frames out and marks them with the reason. Bringing a frame back is remembered. Nothing is ever deleted.
- Click a score to see the measurements behind it (star width, elongation, sky brightness, noise, clipped pixels, detail contrast) and the capture data.

### Smart import
- Drop a folder: light, dark, flat and bias frames are sorted, and the kind of photography is recognised with the reasons shown. One button then stacks.

### Star Trails
- **Clean background**: static areas are averaged, moving ones take the brightest value. Measured on the test sequence: background noise 3.6 times lower than a single frame, trails as bright as before.
- **Sky equalisation** against slow brightness changes; **reverse comet** blend.
- The trail detector now separates trails that cross, and counts one aircraft once.

### Deep Sky
- **Quality-weighted integration**; **Remove sky gradient** (polynomial background model with object rejection, reversible).
- Total integration time and the measured noise reduction are reported.

### Macro Focus
- **Halo suppression** keeps the fused image within the range of its source slices.
- Slices blurred by movement are detected against their neighbours.

### Compare, report, repeat
- **Compare a method**: stack the same frames another way and view both side by side; adopt or discard.
- **Processing report**: frames used and left out with reasons, timing, settings, warnings; saves as Markdown.
- **Presets**: ten built-in sets of real engine parameters and your own saved ones. The interface states what each preset sets.

### Editing
- **Highlights**, **Shadows** and **Vibrance**, computed identically in the viewer and in export. They keep black and white fixed and cannot reverse or clip tones.

### Safety and comfort
- **Autosave and crash recovery** of the project state.
- **Finish notification** when a stack ends while the window is in the background (taskbar flash and system notification). The computer is never shut down.
- **Diagnostics report** with version, hardware, settings and a live check that viewer and export colours agree. It contains no file names.
- **User guide** inside the application (Settings → Help), available offline.
- **Disk cache** size and clearing in Settings.

## Faster and lighter
- Peak memory for 24-megapixel star trails fell from 4.6 GB to 1.7 GB, for 12-megapixel deep-sky stacks from 2.3 GB to 1.1 GB, and for 12-megapixel macro stacks from 2.2 GB to 1.4 GB.
- With the same processing options as 0.1.0, stacks are 4–14% faster and give numerically identical results. With the new default steps switched on, short star-trail stacks take longer (10 frames: +27%) and long ones slightly less (300 frames: −5%).
- Details and method: [BENCHMARKS.md](BENCHMARKS.md).

## Fixed
- Undo did not restore *Remove sky gradient*.
- One aircraft could be counted as two trails at high resolution.
- Two trails crossing in one exposure were not detected.
- The first slice of a focus stack could be rejected as camera shake.
- Similar FITS frames could be called duplicates.
- A slider gesture with the arrow keys could become several undo steps on a slow computer.

The full list with causes and the tests that guard each fix is in [ISSUES.md](ISSUES.md).

## Compatibility
- Windows 10 and 11, 64-bit. Per-user installation without administrator rights.
- 0.1.0 projects open with their frames, selections, stacked picture and adjustments. Adjustments added in 1.1 start neutral, so the picture looks as it did. When such a project is stacked again, the stored settings are used and the stacking options added in 1.1 (clean background, sky equalisation, quality weighting, halo suppression) start at their 1.1 defaults.
- Settings from 0.1.0 are kept.

## Verification of 1.1.1

| What | Result |
|---|---|
| Unit and numerical tests, Linux | 64 of 64 passed |
| Unit and numerical tests, Windows | 63 of 64 passed, 1 skipped (sample file not in the repository) |
| End-to-end checks, Linux, development tree | 48 of 48 passed |
| End-to-end checks, Linux, packaged application tree | 48 of 48 passed |
| End-to-end checks, Windows | 48 of 48 passed |
| Crash recovery: Linux development tree, Linux packaged tree, Windows | 4 of 4 passed on each |
| Projects made by 0.1.0, opened in 1.1.1 | 10 of 10 passed |
| Installer on Windows: silent install, start-up with window | Passed (exit code 0, 204 files, shortcut and uninstaller present, window shown, version 1.1.1.0) |
| The owner's laptop with Nikon Z8 files | **Not run yet** |

Details, including what was not tested: [TEST-REPORT.md](TEST-REPORT.md).

## Files

Download from https://github.com/Laoliu1314520/stackflow-studio/releases/tag/v1.1.1

| File | Size | SHA-256 |
|---|---|---|
| `StackFlow-Studio-Setup-1.1.1.exe` (installer) | 118.0 MB | `3a2717ab3a2613a4143a3a5cea7dbc6c2df78c007c479fa9d3d85fb2adc0ba8b` |
| `StackFlow-Studio-1.1.1-portable-win-x64.zip` (portable) | 155.4 MB | `ddc284dd281be13777392b4cc8cdca248284ab096520ae4e9f9e0d520dbe6af9` |
