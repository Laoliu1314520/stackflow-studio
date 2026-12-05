StackFlow Studio 1.4.1 for Windows 10/11 (64-bit).

**Download `StackFlow-Studio-Setup-1.4.1.exe` and run it.** It installs over earlier versions for the current user, no administrator rights needed. The installer is not code-signed, so Windows SmartScreen will warn: choose *More info*, then *Run anyway*. The portable zip is the same program without an installer.

New in 1.4.1
- **The picture tools need far less memory.** Super-resolution of four 45-megapixel frames into a picture of 182 megapixels: 1.8 GB at its peak instead of 4.5 GB in 1.4.0 (measured), in 22 seconds on a two-core test machine. HDR merge, Long exposure, Action sequence and the last frame of a time-lapse stay below 0.9 GB on the same frames.

New in 1.4
- **Super-resolution**: a burst of one still scene (hand-held, or a pixel-shift series) becomes a picture with twice the width and height: 45 megapixels become 180.
- **HDR merge**: an exposure bracket becomes one picture with detail in the brightest and the darkest parts. Sort a shoot offers *Merge as HDR* on every bracket.
- **Long exposure**: many short frames averaged into one long exposure with smooth water, or with everything that moved removed.
- **Time-lapse**: also saves the last frame of the video as a full-size picture (with growing star trails, the finished star-trail picture).
- **Seven more adjustments**: Midtones, Fade, Hue, and colour grading for shadows and highlights.
- **Recognition**: Pick the best keeps exposure brackets, focus brackets and time-lapse sequences together instead of rejecting their frames; Sort a shoot tells a focus bracket from a still burst and an action burst; Action sequence lines up hand-held frames.
- **Fixed**: Stack did nothing when pressed while calibration frames were still being read.

Super-resolution works from the pictures stored inside raw files (8-bit), lines frames up by shift only, and has not been tried on a real hand-held burst from a high-resolution camera. HDR merge does not remove ghosts. Stacking runs on the processor only. See `docs/RELEASE-NOTES.md`, `docs/KNOWN-LIMITATIONS.md` and `docs/TEST-REPORT.md` in the repository.
