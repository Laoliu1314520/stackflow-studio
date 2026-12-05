# StackFlow Studio 2.0.1 — Known limitations

This document says plainly what version 2.0.1 does not do, what has not been verified, and how each item of the Phase 2 plan ended up. Nothing listed here as missing is shown as a working control in the application.

## Trail detection: what it finds and what it misses

Measured on real photographs with hand-marked streaks (see the test report): 72% of all marked streaks, every frame that had one. It misses streaks shorter than about 1% of the frame width, very faint satellites, and parts of a trail that cross cloud. On a cloudy sequence it flagged 3 of 25 frames without a visible aircraft, and on a heavily compressed web sequence 1 of 84. It has not been run on the owner's own sequence, on fisheye pictures, or on exposures of several minutes (there the stars draw long dashes themselves, and the check falls back to accepting only long, bright trails). The frames used for these measurements are other people's photographs and are not included with the program.

## The tools: what they do not do

- **Pick the best** judges sharpness, burnt-out and black areas, and which of several similar shots is sharpest. Faces are found only when they look toward the camera and are large enough (about 4% of the picture's long side); profiles, turned heads, helmets and masks are missed, and then the picture is judged as a whole. **Closed eyes, expression and composition are not judged.** Sharpness is measured on a picture at most 2048 pixels wide, so a blur of a pixel or two in a 45-megapixel file is not seen. Very noisy pictures are marked "too noisy to judge". The limits were set on test pictures blurred by known amounts and on a handful of real photographs with faces; they have not been tuned on real shoots of hundreds of files, and the five kinds of shoot have not been tried on real sports, school or landscape shoots.
- **Compare** shows a copy at most 2400 pixels wide, not the full-resolution file.
- **Colour labels** are written as standard `.xmp` sidecar files for raw files. Their contents are tested; reading them in Lightroom or Bridge has not been tried here.
- **Sort a shoot** finds series from capture time and settings. Whether a rapid series is a focus bracket, a burst of a still scene or an action burst is read from the pictures (the fingerprint of the scene and where the sharpest part lies); a focus bracket whose sharp zone moves only in depth, without moving across the picture, is taken for a burst of a still scene. Panoramas are not recognised, and files without a capture time are single photographs.
- **Make a time-lapse**, **Time slice** and **Action sequence** use the previews inside raw files (for most cameras a full-size JPEG) and do not apply a project's adjustments. Time slice and Action sequence write 8-bit JPEGs.
- **Action sequence** lines hand-held frames up by shift only (no rotation); when nothing reliable can be found to line up on, the frames are used as they are. It needs the subject in a different place in most frames; a subject that stays put in half the frames becomes part of the background. Shadows and reflections that move with the subject are carried along; a subject of nearly the same colour as what is behind it is found only in part.
- **Shoot coach** counts over one shoot. It does not know the crop factor, stabilisation or flash, and treats a deliberate blur like an accident. With fewer than about twenty photographs it usually says nothing.
- H.264 video encoding depends on the computer; where it is missing the video is WebM (VP9).

## The glass: what it does not do

- **It has not been seen on a graphics chip.** Both machines it was tested on draw in software. The refraction was measured there and is right (the figures are in the test report), but how fast a graphics chip draws it was not measured. On the software machines the full glass is slow when the whole backdrop moves under it, which is why a computer without a graphics chip is given plain panels from the start and why the Automatic level steps down when drawing is slow.
- **The glass cannot see its backdrop.** A page has no access to the pixels behind an element, so the material cannot measure how bright or how busy its backdrop is. It adapts to the theme and to what the program knows is behind a surface: the brightness of the photograph in the viewer, the artwork of the start-page plates, the backdrop chosen in the laboratory. Over anything else it uses the tint of the theme. Thick glass (dialogs, side panels) carries enough frost and tint to stay readable regardless; small controls placed directly over a harsh pattern can be harder to read.
- **Glass inside glass does not bend.** A button in a panel or a panel in a dialog is lit as glass but refracts nothing: the browser engine would hand it only its parent, not the page behind. So most buttons and fields, which sit in panels, are lit but do not refract.
- **Cards in long lists do not bend**, on purpose (Pick the best, the frame strips): they are content, and there can be hundreds.
- **The number of refracting surfaces is capped** by the rendering level (72, 48, 20, 8, 0). Surfaces that float (menus, dialogs, bars) and large ones come first.
- **The model is a designed lens, not a simulation of a particular piece of glass.** The fall of the bending across the bezel follows Snell's law for a rounded profile; its size is set by the sliders, and it is limited so that the backdrop is never folded over itself. The largest shift of the default material on a medium panel is about 6 pixels.
- **The colour fringe is three colours, not a spectrum**: red, green and blue are displaced separately. From Balanced down there is none.
- **The backdrop is moved by whole device pixels.** The browser engine does not interpolate between pixels when it displaces the backdrop (at least on the software-drawn machines this was measured on), so the bent picture is made of pixel steps, which half a pixel of blur in the filter hides. One consequence: at any one point the colour fringe is either nothing or one pixel wide, and the Dispersion slider changes how much of the edge shows it rather than widening it smoothly. On a screen of twice the density the steps are half as large.
- **During a fade** (a dialog or menu appearing) the surface is drawn without its backdrop for the fraction of a second the fade lasts, then with it. This is how the browser engine treats a transparent parent.
- **While a slider of the material is dragged**, surfaces are given their new optics a few per frame, so for a moment some show the old material.
- **Twice the pixel density was tested on Linux only**; Windows scaling of 125% and 150%, and touch, were not tested.
- **The drawing-speed measurement cannot tell why drawing is slow.** A long scroll that is slow for another reason also takes the glass a level down. It lasts until the program is closed, and the level can be set by hand.

## "Every device": what that rests on

- The program was run on **two machines** for this release: a two-core Linux machine that draws in software, and GitHub's Windows Server 2025 machine (4 cores, 16 GB, no graphics chip). It has not been run on a laptop with integrated graphics, a computer with a graphics chip, a touch screen, or your computer.
- **The lighter look is decided from drawing speed measured in the window**, at rest and while something scrolls. The rule and the collecting of times are tested with made-up drawing times, and that the look changes level by level is tested in the real window; that the scroll of a real list feeds the measurement is not covered by an automatic test, and no real slow graphics chip was at hand to see it trigger by itself.
- **How smooth long lists are was measured under software drawing** (the figures are in the test report). They compare this version with the last on one machine; they are not frame rates to expect on a graphics chip.
- Windows on ARM, Windows 10 before version 1809 and 32-bit Windows are not supported.

## The merging tools (new in 1.4)

- **Super-resolution works from the pictures stored inside raw files**, 8 bits per colour, already demosaiced by the camera. It is not a merge of raw sensor data, does not remove colour moiré as a camera maker's pixel-shift merge does, and saves an 8-bit JPEG, PNG or TIFF.
- **Super-resolution has not been run on a real hand-held burst from a high-resolution camera.** It is tested on computed frames with known shifts and on frames made from three real pictures (2.6 to 4.1 dB better than one frame enlarged, with eight frames). How much real bursts gain depends on the lens, the noise and how still the scene was; it can be little.
- **Lining up is shift only.** A camera that turned or tilted between frames is not corrected. Super-resolution leaves such frames out; the other tools use them as they are, or shifted as well as a shift can do.
- **Super-resolution of 45-megapixel frames needs about 2 GB of free memory** (1.8 GB measured for four frames into a picture of 182 megapixels, 22 seconds on a two-core test machine; version 1.4.0 needed 4.5 GB). Every frame is read twice. The frames of that trial were made by the computer from one picture, not taken with a camera.
- **Super-resolution and movement** (1.5): where something moved during the burst the first frame is used alone, so that part gains no detail. Movement is looked for on reduced, softened copies: something small and of low contrast can be missed and show faintly more than once; very fine regular patterns (fabric, a fence far away) can be taken for movement and lose their gain.
- **HDR merge does not remove ghosts.** Things that move between the exposures can appear twice or half-transparent. It produces a finished 8-bit picture, not a 32-bit HDR file, and has no tone-mapping controls.
- **Long exposure, Remove it** needs each spot to be free in most frames. A person who stands still for most of the series stays.
- **The full-size last frame of a time-lapse** takes as long again as reading every frame once, and with *Comet* trails it is computed at full size separately from the video, so its tails can differ slightly from the last video frame.
- **Sets in Pick the best** are recognised from capture times and settings. A bracket shot by hand with pauses of more than a few seconds, or frames without capture times, are not recognised as a set and are judged one by one.

## The four that matter most

1. **Stacking runs on the processor, not the graphics card.** There is no GPU or CUDA stacking path. The graphics card draws the viewer and the interface. Settings and the diagnostics report say so. GPU load and video-memory readings appear in the processing panel only when `nvidia-smi` is present; that code path has never run on a machine with an NVIDIA card.
2. **Windows testing is automated only.** The installer, the start-up, the numerical tests and the end-to-end suite pass on GitHub's Windows Server 2025 test machine (4 cores, 16 GB, no graphics card, software rendering). On the owner's laptop, 1.1.0 was run once and failed as described in the release notes; **1.1.1 has not yet been run there**. Shortcuts, the `.sfproj` file association, uninstallation and the finish notification have not been checked on Windows.
3. **Speed and smoothness on the target laptop are unknown.** All timings come from a 2-core cloud machine without a GPU. On it the interface thread stays free while stacking (timer lag: median 0 ms, 95th percentile under 3 ms), but frames are drawn by a software renderer at about 4 (glass panels) to 12 (solid panels) per second during stacking. Whether the interface holds 60 frames per second on an RTX 5090 laptop while stacking has not been measured.
4. **The installer is not code-signed.** Windows SmartScreen will warn on first run.

## Photographs and formats

- RAW: whatever LibRaw decodes. Nikon High Efficiency (HE / HE*) NEF compression is not supported by LibRaw; lossless-compressed and uncompressed NEF are. The automated tests decode one Nikon D3S NEF and one Sony ARW. **No Nikon Z8 file and no ZWO ASI2600MC FITS file was available to the tests.**
- Each thread that decodes RAW files keeps about 32 bytes of memory per pixel of the largest frame (about 1.4 GB for a 45-megapixel frame) for as long as the application runs a stack. The number of such threads is limited accordingly (three with 32 GB of memory and 45-megapixel frames), which also limits how fast RAW sequences decode.
- The trail check before stacking works on reduced-size pictures (for RAW files, the camera's embedded JPEG). Very faint, very thin satellite trails can be missed by it; in Deep Sky the outlier rejection removes them anyway, in Star Trails they stay unless masked by hand.
- RAW decoding uses LibRaw compiled to WebAssembly, which is slower than a native build. Decoding is the largest part of every stack of RAW files.
- Calibration frames (dark, flat, bias) are applied after demosaicing, in linear RGB, not on the sensor mosaic. Colour FITS (Bayer) frames are demosaiced bilinearly.
- 16-bit and floating-point TIFF/PNG inputs are read as sRGB / linear sRGB; embedded wide-gamut profiles are not converted. Exports are sRGB (or linear, for the 32-bit formats). There is no colour-profile choice.
- Largest classic TIFF is 4 GB. Frames of different pixel dimensions cannot be mixed in one stack.

## Stacking

- **Star Trails.** No separate sky and foreground processing (the clean-background blend decides per pixel between "static" and "moving" instead). No progressive animation or timelapse export. No automatic crop. A masked trail is removed from that exposure only; the gap it leaves in the star trails is closed by the *Gap fill* blend, not by reconstructing the missing segment. Masked areas are drawn on the source frame, not marked in the result.
- **Trail detection** is a set of geometric rules, not a trained model, and it has been tested on synthetic sequences only (with clouds, brightness changes, blinking and twin lights), not on real night-sky photographs. Airplane versus satellite is decided by blinking or parallel lights. Meteors are detected as trails (switch the detection to *Kept* to preserve one). Two trails that cross in one exposure are separated; three or more meeting at one point may not be. Strongly curved trails (fisheye lenses) are masked as one wide band.
- **Deep Sky.** No median stacking, no drizzle or Bayer drizzle, no mosaics, no plate solving, no multi-session projects. Normalisation matches background level, not star flux. No star mask, star reduction, noise-reduction or local-contrast tools. Stretching is a midtone transfer function; there is no asinh or generalised hyperbolic stretch. Background neutralisation exists only as part of *Remove sky gradient*.
- **Macro.** No editable depth map, no hybrid (depth-map plus pyramid) method, no ghost detection, no retouching from a chosen source slice, no local re-stacking, no 3D depth view, no output sharpening. Alignment is slice-to-slice similarity (shift, rotation, scale).
- **Hot pixels** are removed by dark frames and by outlier rejection; they are not counted or reported per frame.
- **Auto Stack** uses fixed, conservative settings per kind of photography. It does not tune parameters to the data beyond choosing the reference frame, rejecting flawed frames, the automatic stretch and the suggested macro crop.

## Editing

Present: exposure, stretch, black and white point, contrast, highlights, shadows, saturation, vibrance, temperature, tint, histogram, crop, heal, clone, before/after, undo history.

Not present: curves, clarity, dehaze, noise reduction, sharpening, rotation, vignette correction, local (masked) adjustments, a visible history list. These need neighbourhood filtering in both the viewer and the exporter and were not started.

## Workflow

- No batch queue, no automatic export after stacking, no processing history across projects.
- No customisable keyboard shortcuts or saved workspace layouts; panels can be collapsed. No dual-monitor layout.
- No first-launch tutorial. Help is the built-in user guide, tooltips and the Beginner explanations.
- No project archive (a project references photographs by path and does not collect them).
- Per-frame metadata is limited to camera, focal length, aperture, exposure time, ISO, size and the measured quality values. There is no full EXIF or FITS header browser.
- Autosave stores the project state (frames, selections, masks, settings, adjustments), not the stacked image. After recovery the stack must be run again. There are no mid-stack checkpoints: a stack interrupted by a crash starts over.
- The finish notification uses the operating system's notification service. On Windows, toast notifications from applications installed without a registered application identity may be suppressed by the system; the taskbar flash does not depend on that.

## Interface

- The glass refracts since 2.0; what it does not do is listed at the top of this document.
- The histogram redraws immediately; it does not animate between states.

## How each part of the Phase 2 plan ended up

| Plan section | Delivered in 1.1 | Not delivered |
|---|---|---|
| 1. Preserve the application | Git checkpoint, baseline tests and benchmark recorded before changes; 0.1.0 projects open in 1.1 | — |
| 2. Quality assurance | Issue tracker; 64 numerical tests; 48 end-to-end checks driving the real application, on the development tree and on the packaged tree; a Windows test run on every push | Uninstall on Windows |
| 3. Frame analysis | Scores with reasons for blur, missed focus, shake, noise, over- and under-exposure, clouds or stray light, tracking error, fogging trend, duplicates; trail detection; frames that cannot be aligned are reported; every decision can be overridden; nothing is deleted | Per-frame hot-pixel report; machine-learning classifiers (not needed by the tests run) |
| 4. Smart Auto Stack | Folder drop, type recognition, calibration-frame detection, quality selection, stack, automatic stretch, report, method comparison | Data-driven choice of algorithm and parameters |
| 5. Star Trails | Detector handles blinking lights, twin lights, crossing trails; cloud and stray-light rejection; clean background; sky equalisation; gap fill; comet and reverse comet; gradient removal; manual masks; restore a detection | Sky/foreground segmentation, animation, timelapse, auto crop |
| 6. Deep Sky | Calibration classification, integration time, quality weighting, improved kappa-sigma, gradient removal, linear master kept, noise-gain measurement, FWHM and elongation per frame | Multi-session, drizzle, mosaics, plate solving, asinh/GHS, star tools, noise reduction, FITS header viewer |
| 7. Macro | Breathing correction, sub-pixel registration, halo suppression, shake detection, method comparison | Depth-map tools, ghost detection, source-slice retouch, local re-stack, sharpening, 3D view |
| 8. Editing workspace | The controls listed under *Editing* above, identical in viewer and export (checked on the running GPU) | Curves, clarity, dehaze, noise reduction, sharpening, rotation, vignette, local masks |
| 9. Batch and presets | 10 built-in presets, user presets, finish notification | Batch queue, auto export, history |
| 10. Performance | Buffer reuse (peak memory for 24 MP star trails 4.6 GB → 1.7 GB), memory budget, worker threads, tiled viewer, virtualised lists, benchmarks at 10/50/100/300/500 frames | GPU/CUDA stacking, memory-mapped intermediates |
| 11. Interface refinement | New controls follow the existing design system; undo grouping made robust on slow machines | Refraction, animated histogram |
| 12. Professional extras | Autosave, crash recovery, disk-cache management, diagnostics report, offline user guide, basic metadata | Checkpoints, project comparison, custom shortcuts and layouts, dual monitor, archive, export presets, profile management, tutorial |
| 13. Security and reliability | Originals verified byte-identical after every workflow; corrupt files handled; engine crash recovery; Unicode paths; offline; no administrator rights; no file names in diagnostics | — |
| 15. Release verification | Unit and end-to-end suites on development and packaged trees; exports verified; recovery verified; installer built | Clean Windows install, launch, uninstall; GPU verification |
