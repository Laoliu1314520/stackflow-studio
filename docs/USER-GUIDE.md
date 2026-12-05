# StackFlow Studio 2.0.1 — User guide

StackFlow Studio combines many photographs of one scene into a single, better photograph. It has three workspaces:

| Workspace | You give it | You get |
|---|---|---|
| **Star Trails** | A sequence of night-sky exposures from a fixed tripod | One picture with long star trails, without airplane or satellite trails |
| **Deep Sky** | Many exposures of the same part of the sky (optionally dark, flat and bias frames) | One aligned, low-noise picture |
| **Macro Focus** | A focus stack: the same subject focused at different distances | One picture that is sharp from front to back |

Everything runs on your computer. Photographs are never uploaded, and your original files are never changed, moved or deleted.

## Installing

- **Installer** (`StackFlow-Studio-Setup-1.1.1.exe`): installs for the current Windows user into `%LOCALAPPDATA%\Programs\StackFlow Studio`. No administrator rights are needed. It adds Start menu and desktop shortcuts and opens `.sfproj` project files with StackFlow Studio.
- **Portable** (`StackFlow-Studio-1.1.1-portable-win-x64.zip`): unzip anywhere and run `StackFlow Studio.exe`.

The installer is not code-signed, so Windows SmartScreen will show a warning the first time; choose *More info → Run anyway*. To uninstall, use *Settings → Apps* in Windows. The uninstaller removes the program and asks before removing your settings and thumbnail cache. It never touches photographs or projects.

## The quick way: drop a folder

1. On the Home screen, drop a folder (or files) anywhere on the page, or click **Choose a folder** in the *Smart import* panel.
2. StackFlow Studio reads every picture, works out which kind of photography it is and which files are dark, flat or bias frames, and tells you what it concluded and why. If it guessed wrong, change the type in the banner.
3. Press **Auto Stack**.
4. Adjust the result if you like, then **Export** (Ctrl+E).

You can also start from one of the three workspace cards and import files with **Ctrl+I**.

## The workspace

- **Left: Library.** Every frame with a thumbnail, a quality score and, where there is one, the reason it is flagged. Click a score to see the measurements behind it. Filter by all, accepted or rejected.
- **Centre: Viewer.** The selected frame or the stacked result. Scroll to zoom, drag to pan, **F** fits, **1** shows actual pixels.
- **Right: Controls.** Three tabs: *Stack* (how to combine the frames), *Adjust* (tone and colour of the result), *Artifacts* (airplane and satellite trails that were found).
- **Bottom: Filmstrip.** The sequence in order; arrow keys move through it.
- **Floating toolbar.** Pan, Crop, Mask, Heal, Clone, before/after comparison, pixel inspector, zoom.

**Tab** hides every panel so only the photograph remains.

### Beginner and Professional

The switch in the top bar changes how much you see, not what the program can do. *Beginner* shows one button and explains what Auto Stack will do. *Professional* shows every parameter and the presets.

## Frame quality: scores and reasons

Each frame is measured when it is imported. The score (0–100) combines sharpness, star shape, background and noise, depending on the workspace. Problems are named in plain words, for example:

- *Stars are 1.4× wider than typical (focus drift, dew or wind)*
- *Stars are stretched in one direction (tracking error or a knock)*
- *Much brighter background than the frames around it (clouds or stray light)*
- *Much less sharp than the slices around it (camera shake or subject movement)*
- *Identical to another file (duplicate)*
- *Highlights clipped* / *Very dark*

### Airplane and satellite trails

As soon as the files of a Star Trails or Deep Sky project have been read, every frame is compared with the frame before and the frame after it. This runs on all processor threads and works on reduced-size pictures (for camera RAW files, the JPEG the camera stored inside them).

What counts as a trail:

- a straight line that is in this frame and in neither neighbour, with edges as sharp as a star's (an aircraft or a satellite is a point of light that moved);
- either long and unbroken, or a row of dashes (a blinking light), or short but **carrying on in the next frame along the same line**. That last rule is what finds faint aircraft: each piece alone would not be trusted, the flight path as a whole is.

What does not count: wisps and edges of drifting cloud (soft, wide), a roofline or ridge against a sky that changed brightness, leaves moving in the wind, and anything that sits on a patch of sky that itself changed between frames.

How good it is, measured on real photographs with every streak marked by hand (details in the test report): about seven in ten of all marked streaks are found, including many that are hard to see; every one of those frames was flagged, because each had several. Streaks shorter than about 1% of the frame width, and very faint ones, are usually missed. On a cloudy real sequence, all seven frames in which an aircraft could be seen were flagged, and so were three of the other twenty-five (they show a thin bright line near the horizon that may be real). So: expect nearly every frame with a visible aircraft to be caught, expect a stray false alarm in cloud, and look through the *Artifacts* tab before a stack that matters.

- The Stack tab says how many frames have a trail. The library shows the reason on each of them, and the *Artifacts* tab lists every trail, before anything is stacked.
- **Star Trails** lets you choose what happens to those exposures:
  - **Reject the exposure** (the default): the whole exposure is left out. Every star trail gets a short gap where it would have been. With many airplanes in a sequence the gaps add up.
  - **Erase only the trail**: the exposure is kept and only the trail is removed from it. The star trails stay unbroken.
- **Deep Sky** keeps such frames, because trimmed averaging and kappa-sigma clipping remove the trail while stacking. With the plain *Average* method they are rejected.
- If the check got one wrong, switch that trail to *Kept* in the Artifacts tab, or press **P** on the frame to use it anyway.

### Accepted and rejected

With **Reject outlier frames before stacking** on (the default), frames with a serious problem are marked *Rejected* with the reason as soon as they have been read and checked, in all three workspaces. Only accepted frames are stacked. This is only a mark in the project:

- Press **P** to bring a frame back; your decision is remembered and Auto Stack will not reject that frame again.
- Press **X** to leave a frame out yourself.
- Files on disk are never deleted or changed.

## Stacking

Press **Auto Stack** / **Stack** (Ctrl+Enter). The processing panel shows what is really happening: the current stage, frames done, frames accepted and rejected, trails found, processor use, the memory StackFlow Studio itself is using (and, below it, what all programs together use), and a time estimate measured from the frames finished so far. **Cancel** (Esc) stops at once and keeps your previous result.

**Memory.** StackFlow Studio plans each stack from the memory that is actually free when it starts. Large camera RAW frames are decoded a few at a time (the number depends on their size and the free memory), not one per processor core. If other programs take the memory while a stack runs, it drops to one frame at a time and says so.

### Star Trails

- **Blend mode**: *Lighten* (classic), *Gap fill* (closes the small breaks between exposures), *Comet* and *Reverse comet* (trails fade towards one end).
- **Clean background**: where nothing moves, the frames are averaged instead of taking the brightest value. Sky and foreground get much less noisy; trails stay as bright.
- **Equalise sky brightness**: compensates for the sky slowly brightening or darkening (moonrise, dusk).
- **Detect and remove trails**: see *Airplane and satellite trails* above for how they are found and for the choice between rejecting the exposure and erasing only the trail. Paint your own masks with the **Mask** tool (M) for anything the check missed.

### Deep Sky

- Add **dark**, **flat** and **bias** frames in the Stack tab (Professional) or let smart import find them in a folder.
- **Method**: *Trimmed average* (one pass, drops the brightest and darkest sample of every pixel), *Kappa-sigma clipping* (two passes, rejects outliers statistically and reports each satellite trail), *Average*.
- **Weight frames by quality**: frames with tight stars and low noise count for more.
- **Transform**, **Resampling**, **Stars used per frame**: alignment controls. The reference frame is the best-scoring one unless you choose another (right-click a frame).
- The result is kept as linear data. An automatic stretch makes it visible; you can change it in *Adjust*.
- **Remove sky gradient** (Adjust tab): fits a smooth model to the sky background and subtracts it. Objects are excluded from the fit. It can be undone.

### Macro Focus

- **Align slices**: corrects drift and the change of magnification with focus (focus breathing).
- **Method**: *Pyramid* (best for overlapping detail such as hairs) or *Sharpness-weighted* (smoother, lower noise on plain surfaces).
- **Suppress halos**: keeps every pixel of the result within the range of values that the source slices have at that place.
- After stacking, the border that not every slice covers is offered as a crop.

### Presets (Professional)

The **Presets** button lists named sets of stacking settings for the current workspace. The text under the button says exactly what the active preset sets. Applying a preset can be undone, and every value stays editable. **Save current settings as a preset…** stores your own; they are offered in every project of that workspace.

Built-in: Beginner Star Trails, Maximum Quality Star Trails, Airplane-Free Star Trails; Wide-field Astrophotography, Deep Sky Nebulae, Deep Sky Galaxies, Star Clusters; Insect Macro, Extreme Macro, Fine Detail Preservation.

### Comparing methods

After a stack, **Compare a method** stacks the same frames another way and shows both results side by side with a divider you can drag. **Use …** adopts the alternative; **Discard** drops it. Your current result is not changed until you choose.

### Processing report

**Report** shows what was done: frames used and left out (with reasons), total exposure time, timing, measured noise reduction, settings, warnings. It can be saved as a Markdown file.

## Adjusting the result

All adjustments are non-destructive: the stacked data is not changed, and each change can be undone (Ctrl+Z).

| Control | What it does |
|---|---|
| Exposure | Brightness in stops |
| Stretch | Lifts faint detail (mainly for deep-sky data) |
| Black point / White point | Where black and white sit |
| Contrast | S-curve around the middle |
| Highlights | Darkens or brightens the bright tones; black and white stay fixed |
| Shadows | Lifts or deepens the dark tones; black and white stay fixed |
| Saturation | Strength of all colours |
| Vibrance | Strength of muted colours, leaving strong colours nearly alone |
| Temperature / Tint | Colour balance |
| Midtones | Brightens or darkens the middle tones; black and white stay where they are |
| Fade | Lifts the blacks to a soft grey, as in a matte print |
| Hue | Turns all colours around the colour wheel, up to half a turn either way |
| Shadows colour / amount | Tints the dark tones with a colour of your choice (colour grading) |
| Highlights colour / amount | Tints the bright tones with a colour of your choice |

The last five are in the section *Tone and colour grading*. A classic grade is a cool colour in the shadows and a warm one in the highlights, each at 20 to 40%. Neutral greys stay neutral when both amounts are zero.

The histogram shows the picture as displayed. **Crop** (C) trims the picture; **Heal** (J) and **Clone** (S) retouch small flaws on the stacked image. The **before/after** slider compares a single frame with the result, and the **pixel inspector** (I) shows position and values under the pointer.

## Exporting

**Ctrl+E**. Formats: TIFF 16-bit, TIFF 32-bit float (linear), PNG 16-bit, JPEG, FITS 32-bit float (linear). The 16-bit and JPEG exports apply your adjustments and crop and embed an sRGB profile. The linear formats write the stacked data itself for further processing in other software.

## Projects, autosave and recovery

- **Ctrl+S** saves a project file (`.sfproj`) and, next to it, the stacked image data (`.sfproj.data`). Projects reference your photographs by path; they do not copy them.
- While you have unsaved changes, the project state is autosaved about every 45 seconds. If the program or the computer stops unexpectedly, the Home screen offers **Recover** the next time. Frames, selections, masks and settings come back; the stacked image is recreated by stacking again.
- Closing with unsaved changes asks first.

## Settings (Ctrl+,)

- **Appearance**: light, dark or system theme; reduced motion; reduced transparency (plain solid panels instead of glass); and **Lighten the look when drawing is slow** (on by default): the program measures how fast the window is drawn, and below about 30 pictures a second it renders the glass more simply, one level at a time, and says so each time. Switch it off to keep the full look whatever the speed.
- **Glass**: the material of the whole interface, its rendering quality and the material laboratory. See *The glass* below.
- **Processing**: worker threads and memory for stacking. *Automatic* leaves one processor core for the interface (at most 16 worker threads) and uses at most 45% of the installed memory, and never more than most of what is free.
- **Disk cache**: size of the thumbnail cache, with a button to clear it.
- **When a stack finishes**: if the window is in the background, the taskbar button flashes and a notification appears. The program never shuts down or suspends the computer.
- **Help**: keyboard shortcuts, and **Save diagnostics report…** which writes version, hardware, settings and a check that the viewer shows the same colours that export writes. The report contains no file names.

## Keyboard shortcuts

| Action | Keys |
|---|---|
| Import photographs | Ctrl+I |
| Open project | Ctrl+O |
| Save / Save as | Ctrl+S / Ctrl+Shift+S |
| Export image | Ctrl+E |
| Stack | Ctrl+Enter |
| Cancel stacking, close dialog, leave tool | Esc |
| Undo / Redo | Ctrl+Z / Ctrl+Y |
| Previous / next frame | ← / → |
| Accept / reject selected frame | P / X |
| Show frame or result | R |
| Compare frame with result | B |
| Pixel inspector | I |
| Pan, Crop, Mask, Heal, Clone | H, C, M, J, S |
| Brush smaller / larger | [ / ] |
| Zoom in / out | + / − |
| Fit to window / actual pixels | F / 1 |
| Pan while another tool is active | Hold Space |
| Hide or show all panels | Tab |
| Settings | Ctrl+, |

## Supported files

- **Camera RAW** through LibRaw: NEF, CR2, CR3, ARW, RAF, ORF, RW2, DNG, PEF and others LibRaw reads.
- **FITS** (8/16/32-bit integer, 32/64-bit float; mono, RGB cube, Bayer mosaics with a `BAYERPAT` keyword).
- **TIFF** (8/16-bit, 32-bit float), **PNG** (8/16-bit), **JPEG**, **WebP**.

A file that cannot be read is marked in the library with the reason and is skipped; it does not stop the stack.

## More than stacking

The start page has nine tools below the workspaces. They work on ordinary photographs as well as on sequences, and none of them changes a photograph.

### Pick the best

Frames that were taken as a set are kept as a set and are not judged against each other: the frames of an **exposure bracket** (the dark and the bright frame belong to it), of a **focus bracket**, of a **time-lapse sequence** and of a **night-sky sequence**. Their reason says which set they belong to. (With the kind of shoot set to *Night sky*, every frame is judged on its stars, as before.)

Choose a folder from a shoot and say what **kind of shoot** it was. Each photograph is measured (raw files by the preview the camera stored inside them) and gets a verdict with the reason, and a bar that shows its sharpness figure (1 is fully blurred, 2 or more is crisp) and what it was measured on.

| Kind of shoot | What changes |
|---|---|
| General | Sharpness of the sharpest part of the picture. Shots of one scene taken within half a minute are compared. |
| Sports and action | A burst is compared frame against frame (within 4 seconds, even when the subject has moved). Where a face is visible the face must be sharp. Stricter about blur. |
| Events and people | Where faces look toward the camera, sharpness is judged **on the faces**, not on the background; a picture focused on the wall behind someone is rejected. Among similar shots the one with the sharpest faces wins. |
| Landscape | Sharpness is judged over the whole picture, front to back. A burnt-out sky counts from 4% of the frame. Re-takes within three minutes are compared. |
| Night sky | Dark and noisy pictures are expected and kept. The frames of a sequence are never compared with each other, so a star-trail run is not thinned out. |

- **Keep**: sharp; or the sharpest of several similar shots.
- **Maybe**: slightly soft, nearly as sharp as the best of its group, a large burnt-out area, or too noisy for its sharpness to be judged.
- **Reject**: blurred, mostly pure white or black, or clearly softer than another shot of the same scene.

**Compare** on a card opens two photographs side by side at 100%, placed on the faces or on the sharpest part. Scroll to zoom and drag to move: both sides move together, so you look at the same spot in both. The line at the top says which measures sharper and by how much. *Previous* and *Next* (or the arrow keys) step through the other shots of the group; Keep, Maybe and Reject under each picture set its verdict.

Faces are found when they look toward the camera and are larger than about one twenty-fifth of the picture; profiles, faces turned away, and faces behind helmets or masks are not found, and such pictures are judged as whole pictures. **Closed eyes, expression and composition are not judged.** Treat the result as a first pass that removes the failures and orders the rest.

Then, if you want:

- **Copy the keepers to a folder** copies them into a folder named *StackFlow picks* beside the originals.
- **Move the rejects to a subfolder** asks first, then moves them into *Rejected by StackFlow*. Nothing is deleted; move them back to undo.
- **Write colour labels for Lightroom** writes a small `.xmp` file beside each raw file with a green (keep), yellow (maybe) or red (reject) label. Lightroom Classic and Bridge read such files; in Lightroom, select the photos and choose *Metadata > Read Metadata from Files* if they were imported before. An existing `.xmp` file is never overwritten, and JPEGs get no label. This has been checked for the file's contents, not inside Lightroom itself.

### Sort a shoot

Choose the folder you copied from the card. From the capture times and settings alone, the files are divided into:

- **Night-sky sequence**: six or more exposures of 4 s or longer with the same settings at a steady rhythm. Open it in Star Trails or Deep Sky, or make a time-lapse of it.
- **Time-lapse sequence**: eight or more shorter exposures with the same settings at a steady rhythm.
- **Rapid series**: three or more within about a second of each other. The capture data cannot tell a burst from a focus bracket, but the pictures can, and once they are measured the series is named: a **focus bracket** (the scene stays and the sharp zone travels through it; open it in Macro Focus), a **burst of a still scene** (nothing changes; merge it with Super-resolution or Long exposure, or pick the best frame), or an **action burst** (the scene changes; make an Action sequence, or pick the best frame).
- **Exposure bracket**: three to nine in quick succession where only the shutter time changes. *Merge as HDR* opens it in the HDR merge tool.
- **Single photographs**: everything else.

*Copy to its own folder* copies a series into a new folder beside the originals. Panoramas are not recognised. Files without a capture time are listed as single photographs.

### Make a time-lapse

Choose the frames of a sequence (or press *Make a time-lapse* on a series in Sort a shoot). They are played in the order they were taken.

- **Video size**: Full HD, 4K, square or vertical. The picture fills the frame; what does not fit is cropped evenly from the edges.
- **Frames per second**: 24, 25, 30 or 60.
- **Take out the flicker**: brings each frame to the brightness of the frames around it. A slow change such as a sunset stays.
- **Star trails in the video**: *Growing* keeps the brightest of all frames so far, so the trails grow as the video plays; *Comet* lets older light fade, so each star draws a short tail.
- **Also save the last frame as a picture** (on by default): next to the video, a JPEG named *… - last frame.jpg* is saved at the full size of your frames, not cropped to the shape of the video, and never smaller than 4K (3840 pixels on the longer side): smaller frames are enlarged, which fills a 4K screen but adds no detail. From raw files it is developed from the raw data unless the file stores a full-size picture of its own. With *Growing* trails it is the finished star-trail picture of the whole sequence; with *Comet* it is the last frame with its tails; without an effect it is the last frame with its flicker correction.

The video is an MP4 file (H.264) when the computer can encode that, otherwise a WebM file (VP9); the result line says which. Frames are taken from the previews inside raw files, and the adjustments of a stacking project are not applied. There is no sound track.

### Shoot coach

Choose the folder of a finished shoot. The coach counts which settings went with the pictures that failed and says what to change next time, for example: *"9 of 12 shots taken slower than 1/focal-length are blurred, against 2 of 30 of the faster ones. Around 200 mm, use 1/200 s or faster."* It looks for camera shake at slow shutter speeds, missed focus, focus that landed beside the faces, burnt-out highlights, very dark pictures and heavy noise. It says nothing when the numbers are too thin, and it cannot know what you intended: a deliberate blur is counted like an accident.

### Time slice

Choose the frames of a sequence taken from one spot while the light changed (a sunset, dusk over a city). The picture is cut into bands and each band comes from a later frame, so the day passes across one image. Choose the number of slices and the direction in which time runs. The result is a JPEG the size of the frames.

### Action sequence

Choose the frames of a burst taken without moving the camera (a jump, a trick, a dive). The moving subject is found in each frame and placed into the first frame, once per frame; frames in which it would cover an earlier position are left out. It needs a subject that is in a different place in most frames and a camera that stayed put (a tripod, or very steady hands); with a moving camera the result is wrong.

Small movement of a hand-held camera between the frames is taken out first (shift only, not rotation). If the frames cannot be lined up reliably (a subject crossing a plain sky gives nothing to hold on to), they are used as they are.

### What every picture tool shows

Time slice, Action sequence, Super-resolution, HDR merge and Long exposure work the same way: choose the frames, press *Make the picture*, choose where to save it.

- **The frames** are listed under the picture in the order they were taken, each with its shutter time. Once the picture is made, every frame says what became of it: *the reference*, *moved back 3.2 px*, *left out: did not line up*, *34% of the blend*, *band 7*, *subject placed*.
- **The details** under the result give the size in pixels and megapixels, the file and its size, how many frames were used, how far the frames had to be moved, and the time it took.
- **Hold to compare with the first frame**: press and hold the button on the picture to see the first frame, let go to see the result again.
- **Cancel means no file.** A picture is written under a temporary name and put in place only when it is finished. If you cancel, or something fails, a picture you saved earlier under the same name stays as it was.
- Choosing other photographs, clearing the list or changing the tool stops a picture that is being made.
- A frame that is damaged, empty or no longer there is named in the message, and so is a frame of a different size.

### Super-resolution

Choose 4 to 32 frames of one still scene, taken as a burst by hand or as a pixel-shift series (at least 2, at most 64). Between the frames the camera has moved by a fraction of a pixel, so together they hold finer detail than any one of them. The frames are lined up to within a tenth of a pixel and merged into a picture with **twice the width and twice the height**: 45-megapixel frames give a 180-megapixel picture.

- It needs a scene that does not move and frames that differ by a small shift. A hand-held burst does; a camera locked on a tripod without pixel shift gives nothing new, and the result line says so (*% of the fine grid filled from real samples*).
- Something that moves during the burst (a person, a branch, a car) is not laid over itself: where the frames disagree, the first frame is used alone, and the details say in how much of the picture that happened. That part is enlarged but gains no detail.
- Frames that turned, or in which a large part moved, are left out; the result line says how many were used.
- In a test with frames made from three real pictures, eight frames came 2.6 to 4.1 dB closer to the real scene than one frame enlarged. Expect less from noisy, soft or heavily compressed frames.
- It works from the full-size pictures stored inside raw files (8 bits per colour), not from the raw sensor data. It is therefore not the same as a camera maker's pixel-shift merge, and it does not remove colour moiré the way that does.
- A picture of 180 megapixels needs about 2 GB of free memory while it is made (measured: 1.8 GB for four 45-megapixel frames, in 22 seconds on a two-core test machine). If there is not enough, the tool says so before it starts.

### HDR merge

Choose the frames of an exposure bracket (2 to 12), or press *Merge as HDR* on a bracket in Sort a shoot. Every part of the picture is taken mostly from the exposure that shows it best, and the joins are blended so that they do not show (exposure fusion). The result is an ordinary JPEG with detail in the bright and the dark parts, and it looks like a photograph, not like an effect.

- A tripod is best. A small shift between exposures is corrected (whole pixels, no rotation).
- Things that move between the exposures (leaves, people, waves) can leave ghosts.
- The result is not a 32-bit HDR file, and there are no tone-mapping controls; use the adjustments of your raw converter on the result if you want a different look.

### Long exposure

Choose a series of frames of one scene.

- **Blur it**: the average of all frames. Water and clouds turn smooth, as in one long exposure, without a filter on the lens: thirty frames of 1/4 s look like one exposure of about 8 s. Noise goes down as well.
- **Remove it**: everything that is in a different place in most frames (people crossing a square, cars) is left out, and the scene comes out empty. It needs each spot to be free in most of the frames; ten or more frames a few seconds apart work well. Someone who stands still stays in the picture.

Small movement of the camera between frames is corrected (shift only). At most 250 frames.

Time slice, Action sequence, Super-resolution, HDR merge and Long exposure take raw files by the full-size picture the camera stored inside them, and save a JPEG (quality 95).

## Selecting frames in the library

In a project, Shift-click selects a range of frames, Ctrl-click adds or removes one, and Ctrl+A selects everything the list is showing (choose *Accepted* first to get only those). *Select frames without trails* selects every frame in which no trail was found. *Copy to a folder* copies the selection into a folder named *StackFlow selection* beside the originals; nothing is moved or changed.

## The glass

The bars, panels, buttons, menus and dialogs of the program are drawn as glass that bends what is behind it. Along the edge of every surface the backdrop is pulled inward, as it is at the edge of a real pane, most strongly at the very rim and not at all in the middle; the body shows the backdrop where it is, slightly softened. Red and blue are bent by slightly different amounts, which leaves a thin trace of colour at the edge. The bending is worked out from the shape of each surface (its size, its corners, the width of its curved edge) and applied to whatever is behind it at that moment, so a list scrolling under a bar or a photograph under a panel is bent as it moves. Words and icons are drawn on top of the glass and are never bent or blurred. Nothing moves unless you move something.

*Settings > Glass* has:

- **Material**: *Cinematic* is the look the program is designed around. *Clear* is as transparent as it gets, with hardly any frost. *Crystal* is thicker glass with stronger bending and a little more colour. *Frosted* softens the backdrop most and is the easiest to read on. Moving any slider makes the material *Custom*.
- **Eight sliders**: *Light* (rim and highlights), *Refraction* (how strongly the edge bends what is behind it), *Depth* (how thick the glass looks, and with it how wide the curved edge is), *Dispersion* (colour separation at the edge), *Frost* (blur of the backdrop in the body), *Splay* (how far in from the edge the bending reaches), *Transparency* and *Roundness* (the corners). Double-click a slider to put it back to the Cinematic value.
- **Rendering quality**: *Automatic*, or one of five levels.
  - *Ultra*: red, green and blue bent separately, the rim kept sharper than the body, every control refracts.
  - *High*: the same without the sharper rim. Automatic starts here.
  - *Balanced*: bending without colour separation; small controls are lit but do not bend.
  - *Performance*: the same, on at most eight surfaces at a time (bars, menus and dialogs first).
  - *Compatibility*: ordinary frosted panels, no bending.
- **Material laboratory**: the glass on its own page, over a grid, a photograph, a moving pattern, a dark and a bright backdrop. Every property is on a slider there: the eight above, and bezel width, magnification, ambient shadow, specular, spring stiffness, animation, refractive index, light direction and surface tint. A slab of glass can be dragged over the backdrop, and the *Refraction* switch takes the bending away and leaves everything else, which shows what it does. What you set there is the material of the whole program; *Back to Cinematic* undoes it.

Three weights of the same material are used: thin glass for buttons and fields, medium for bars and cards, thick for dialogs and side panels, which carry the most frost so that text on them stays readable over anything. Over a photograph the panels of the viewer take dark glass and light text or light glass and dark text, from how bright the photograph is.

A surface that sits inside another glass surface (a button in a panel) is lit like glass but bends nothing: it would only see its parent, not the page. The cards in long lists of photographs do not bend either, on purpose: they are content, and there can be hundreds of them.

## Slower computers

- **The glass adapts.** The program measures how fast the window is really drawn, above all while something is being scrolled, because that is when the glass has work to do. If it is drawn at fewer than about 30 pictures a second on two measurements in a row, the glass goes one rendering level down (High, Balanced, Performance) and a note says so; below Performance it is replaced by plain panels until the program is closed. A level chosen by hand in the settings is left alone. On a computer with no graphics chip at all the panels are plain from the start.
- **Long lists stay light.** In Pick the best, photographs that are not on screen are not drawn, cards do not bend or blur what is behind them, and measurements are applied a few times a second instead of one by one.
- **Memory is checked first.** Every picture tool works out how much memory its picture needs and says so before it starts if there is not enough free.
- Reduced motion (Settings, or the Windows setting) replaces every transition with an instant change. Reduced transparency replaces the glass by solid panels.

## How much of the computer it uses

*Settings > Processing > Use of this computer*: **Low** uses a quarter of the processor, **Medium** (the default) half, **High** all threads but one. Processing always runs at low priority, so other programs get the processor first, and the worker threads are shut down after 15 seconds without work, which gives their memory back.

## What this version does not do

See [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md). The most important: stacking runs on the processor, not the graphics card; and several tools named in the product plan (drizzle, mosaics, plate solving, batch queue, curves, local adjustments, noise reduction and sharpening filters) are not in this version and are not shown in the interface.
