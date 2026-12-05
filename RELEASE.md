StackFlow Studio 1.5.0 for Windows 10/11 (64-bit).

**Download `StackFlow-Studio-Setup-1.5.0.exe` and run it.** It installs over earlier versions for the current user, no administrator rights needed. The installer is not code-signed, so Windows SmartScreen will warn: choose *More info*, then *Run anyway*. The portable zip is the same program without an installer.

New in 1.5.0
- **Bugs fixed in the tools.** A failed or cancelled picture can no longer replace or break a picture saved earlier under the same name (Cancel means no file). A picture is stopped when you choose other photographs or change the tool. Cancel works during the last step of a time-lapse. Messages name the file that could not be read. Super-resolution no longer lays something that moved over itself.
- **Smoother on slower computers.** The program measures how fast the window is drawn and turns the blur behind the glass off by itself when it is slow. Pick the best with 400 photographs drew three times as many pictures while measuring, and scrolled nearly twice as fast, as 1.4.1 on the same test machine. Every picture tool checks memory before it starts.
- **More detail.** Every result lists its size, file, frames used, shifts and time taken; every frame says what became of it; hold a button to compare with the first frame.
- **Smooth transitions** between pages, tools and results (turned off by Reduced motion).

Tested on two machines without a graphics chip (Linux, and Windows Server on GitHub), not on a computer with one, and not on yours. See `docs/RELEASE-NOTES.md`, `docs/KNOWN-LIMITATIONS.md` and `docs/TEST-REPORT.md` in the repository.
