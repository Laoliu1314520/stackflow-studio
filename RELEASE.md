StackFlow Studio 1.3.0 for Windows 10/11 (64-bit).

**Download `StackFlow-Studio-Setup-1.3.0.exe` and run it.** It installs over earlier versions for the current user, no administrator rights needed. The installer is not code-signed, so Windows SmartScreen will warn: choose *More info*, then *Run anyway*. The portable zip is the same program without an installer.

New in 1.3.0
- **Lighter on the computer**: uses half of the processor by default (Settings > Use of this computer: Low, Medium, High), shuts its worker threads down when idle, and the airplane check costs about a quarter of the processor time.
- **Fixed**: Stack sometimes did nothing when pressed while the frames were still being checked for trails.
- **Trail detection** finds more: 174 of 240 hand-marked streaks on a real sequence (1.2: 159; 1.1.1: none).
- **Pick the best**: kinds of shoot (General, Sports and action, Events and people, Landscape, Night sky); sharpness judged on the faces for people and action; a side-by-side **Compare** view at 100%.
- **Shoot coach**: tells you which settings went with the shots that failed.
- **Time slice**: one picture whose bands come from successive frames of a sequence.
- **Action sequence**: a burst becomes one picture with the moving subject at every stage.

Pick the best does not judge closed eyes, expression or composition. Stacking runs on the processor only. See `docs/RELEASE-NOTES.md`, `docs/KNOWN-LIMITATIONS.md` and `docs/TEST-REPORT.md` in the repository.
