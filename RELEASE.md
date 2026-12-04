StackFlow Studio 1.2.1 for Windows 10/11 (64-bit).

**Download `StackFlow-Studio-Setup-1.2.1.exe` and run it.** It installs over 1.1 for the current user, no administrator rights needed. The installer is not code-signed, so Windows SmartScreen will warn: choose *More info*, then *Run anyway*. The portable zip is the same program without an installer.

New in 1.2.1: in the library, Shift-click, Ctrl-click or Ctrl+A to select frames, "Select frames without trails", and "Copy to a folder".

New since 1.1.1
- **Airplane and satellite detection rebuilt.** On a real sequence with 240 hand-marked streaks, 1.1.1 found none; 1.2 finds 159 and flags every frame that has one. Faint trails are found by following them from one frame to the next. Wisps of cloud, rooflines and moving leaves are no longer taken for trails. Not yet run on Nikon Z8 files.
- **Pick the best**: measures a shoot for sharpness and exposure, compares shots of the same scene, marks each Keep, Maybe or Reject with the reason. Copy the keepers, move the rejects to a subfolder (nothing is deleted), or write colour labels for Lightroom.
- **Sort a shoot**: finds the night-sky sequences, time-lapses, bursts and exposure brackets in a folder and opens each in the right place.
- **Make a time-lapse**: a sequence becomes an MP4 video (Full HD, 4K, square or vertical) with the flicker taken out and, if you like, star trails that grow.

Pick the best judges sharpness and exposure only, not faces or composition. Stacking runs on the processor only. See `docs/RELEASE-NOTES.md`, `docs/KNOWN-LIMITATIONS.md` and `docs/TEST-REPORT.md` in the repository.
