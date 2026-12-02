# StackFlow Studio 1.1 — User guide

StackFlow Studio combines many photographs of one scene into a single, better photograph. It has three workspaces:

| Workspace | You give it | You get |
|---|---|---|
| **Star Trails** | A sequence of night-sky exposures from a fixed tripod | One picture with long star trails, without airplane or satellite trails |
| **Deep Sky** | Many exposures of the same part of the sky (optionally dark, flat and bias frames) | One aligned, low-noise picture |
| **Macro Focus** | A focus stack: the same subject focused at different distances | One picture that is sharp from front to back |

Everything runs on your computer. Photographs are never uploaded, and your original files are never changed, moved or deleted.

## Installing

- **Installer** (`StackFlow-Studio-Setup-1.1.0.exe`): installs for the current Windows user into `%LOCALAPPDATA%\Programs\StackFlow Studio`. No administrator rights are needed. It adds Start menu and desktop shortcuts and opens `.sfproj` project files with StackFlow Studio.
- **Portable** (`StackFlow-Studio-1.1.0-portable-win-x64.zip`): unzip anywhere and run `StackFlow Studio.exe`.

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

With **Reject outlier frames before stacking** on (the default), frames with a serious problem are left out and marked *Rejected* with the reason. This is only a mark in the project:

- Press **P** to bring a frame back; your decision is remembered and Auto Stack will not reject that frame again.
- Press **X** to leave a frame out yourself.
- Files on disk are never deleted or changed.

## Stacking

Press **Auto Stack** / **Stack** (Ctrl+Enter). The processing panel shows what is really happening: the current stage, frames done, frames accepted and rejected, trails found, processor and memory use, and a time estimate measured from the frames finished so far. **Cancel** (Esc) stops after the current frame and keeps your previous result.

### Star Trails

- **Blend mode**: *Lighten* (classic), *Gap fill* (closes the small breaks between exposures), *Comet* and *Reverse comet* (trails fade towards one end).
- **Clean background**: where nothing moves, the frames are averaged instead of taking the brightest value. Sky and foreground get much less noisy; trails stay as bright.
- **Equalise sky brightness**: compensates for the sky slowly brightening or darkening (moonrise, dusk).
- **Detect and remove trails**: each exposure is compared with its neighbours; straight streaks that appear in only one exposure are masked. They are listed in the *Artifacts* tab as airplane (blinking or double lights) or satellite. Switch any of them to *Kept* if it is something you want, and paint your own masks with the **Mask** tool (M) for anything the detector missed.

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

The histogram shows the picture as displayed. **Crop** (C) trims the picture; **Heal** (J) and **Clone** (S) retouch small flaws on the stacked image. The **before/after** slider compares a single frame with the result, and the **pixel inspector** (I) shows position and values under the pointer.

## Exporting

**Ctrl+E**. Formats: TIFF 16-bit, TIFF 32-bit float (linear), PNG 16-bit, JPEG, FITS 32-bit float (linear). The 16-bit and JPEG exports apply your adjustments and crop and embed an sRGB profile. The linear formats write the stacked data itself for further processing in other software.

## Projects, autosave and recovery

- **Ctrl+S** saves a project file (`.sfproj`) and, next to it, the stacked image data (`.sfproj.data`). Projects reference your photographs by path; they do not copy them.
- While you have unsaved changes, the project state is autosaved about every 45 seconds. If the program or the computer stops unexpectedly, the Home screen offers **Recover** the next time. Frames, selections, masks and settings come back; the stacked image is recreated by stacking again.
- Closing with unsaved changes asks first.

## Settings (Ctrl+,)

- **Appearance**: light, dark or system theme; reduced motion; reduced transparency (solid panels instead of glass).
- **Processing**: worker threads and memory for stacking. *Automatic* leaves one processor core for the interface and uses about 45% of the installed memory.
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

## What this version does not do

See [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md). The most important: stacking runs on the processor, not the graphics card; and several tools named in the product plan (drizzle, mosaics, plate solving, batch queue, curves, local adjustments, noise reduction and sharpening filters) are not in this version and are not shown in the interface.
