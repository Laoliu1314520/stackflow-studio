# StackFlow Studio 1.1 Professional — Release notes

Version 1.1.0, built 3 December 2026. Projects saved by 0.1.0 open in 1.1.

Read [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md) before relying on this release: stacking runs on the processor only, and the application has not been started on Windows.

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

## Verification of this build

| What | Result |
|---|---|
| Unit and numerical tests | 55 of 55 passed |
| End-to-end checks, development tree | 45 of 45 passed |
| End-to-end checks, packaged application tree (Linux runtime swapped in) | 45 of 45 passed |
| Crash recovery, development and packaged trees | 4 of 4 and 4 of 4 passed |
| Projects made by 0.1.0, opened in 1.1 | 10 of 10 passed |
| Windows executable and installer | Built and inspected (64-bit GUI executable, version 1.1.0.0, 7 icon sizes); **not run** |
| Installation, launch and uninstallation on Windows | **Not run** |

Details, including what was not tested: [TEST-REPORT.md](TEST-REPORT.md).

## Files

| File | Size | SHA-256 |
|---|---|---|
| `release/StackFlow-Studio-Setup-1.1.0.exe` (installer) | 118.0 MB | `e055c11425a000da3f0052871a6f86cfe221f20e5b7ec83eb38356ea917d580e` |
| `release/StackFlow-Studio-1.1.0-portable-win-x64.zip` (portable) | 155.4 MB | `a420724aaaf0f2c19436be06aeeec033e923e0912ec0a33839a7d20328fd4f0b` |
| `release/win-unpacked/` | 380 MB | the application folder both are made from |
| `release/StackFlow-Studio-1.1.0-source.zip` | — | source code and documents of this release |
