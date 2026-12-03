StackFlow Studio 1.1.1 for Windows 10/11 (64-bit).

**Download `StackFlow-Studio-Setup-1.1.1.exe` and run it.** It installs over 1.1.0 for the current user, no administrator rights needed. The installer is not code-signed, so Windows SmartScreen will warn: choose *More info → Run anyway*. The portable zip needs no installation: unzip and run `StackFlow Studio.exe`.

Fixed in 1.1.1
- Memory filling up when stacking camera RAW files (a leak per frame, and far too many frames decoded at once on processors with many cores).
- Cancel now stops at once.
- Airplane and satellite trails are looked for as soon as the files are read; exposures with a trail are rejected (or, if you choose, only the trail is erased). The library shows which and why.
- Detection no longer fails under drifting cloud or a changing sky.

Stacking runs on the processor only. See `docs/RELEASE-NOTES.md`, `docs/KNOWN-LIMITATIONS.md` and `docs/TEST-REPORT.md` in the repository.

SHA-256
- Installer: `3a2717ab3a2613a4143a3a5cea7dbc6c2df78c007c479fa9d3d85fb2adc0ba8b`
- Portable zip: `ddc284dd281be13777392b4cc8cdca248284ab096520ae4e9f9e0d520dbe6af9`
