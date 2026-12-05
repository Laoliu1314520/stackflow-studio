StackFlow Studio 2.0.1 for Windows 10/11 (64-bit).

**Download `StackFlow-Studio-Setup-2.0.1.exe` and run it.** It installs over earlier versions for the current user, no administrator rights needed. The installer is not code-signed, so Windows SmartScreen will warn: choose *More info*, then *Run anyway*. The portable zip is the same program without an installer.

New in 2.0.1
- **The last frame of a time-lapse is never smaller than 4K.** *Also save the last frame as a picture* now saves at least 3840 pixels on the longer side: smaller frames are enlarged (that fills a 4K screen; it cannot add detail the frames do not have), and frames of 4K and above keep their full size. From raw files the picture is developed from the raw data instead of being taken from a small preview stored in the file, which could give a soft picture of about 1620 × 1080. The raw part was not tried on a real file with a small preview (none was at hand).

New in 2.0: Liquid Glass
- **The interface refracts what is behind it.** Every bar, panel, card, button, menu and dialog is glass with a curved edge. For each surface the program works out from its size, corners and bezel how light is bent on its way through (Snell's law, refractive index 1.5), and the browser engine applies that to the live backdrop: strongest at the rim, nothing in the middle, red and blue bent by slightly different amounts. It is not a blur.
- **Light and motion.** A rim lit from one side, shading that gives the slab thickness, a sheen that leans towards the pointer. Controls lift under the pointer, are squeezed when pressed and spring back. At rest nothing moves.
- **Yours to set** in Settings > Glass: Cinematic (default), Clear, Crystal and Frosted materials; sliders for light, refraction, depth, dispersion, frost, splay, transparency and roundness; five rendering levels; and a material laboratory with seventeen properties, a grid to see the bending on, and a switch that takes the refraction away.
- **Slower computers.** On Automatic the program measures how fast the window is drawn, also while scrolling, and renders the glass more simply one level at a time when it is slow. A computer without a graphics chip gets plain panels, as before.
- Nothing was removed. Every workspace, tool and setting of 1.5.0 works as before, and projects from all earlier versions open.

**Not tested on a computer with a graphics chip**, which is where the glass is meant to be seen: both test machines (Linux, and Windows Server on GitHub) draw in software. The bending itself was measured from screenshots of the real window and matches the optical model to a fraction of a pixel; how fast a graphics chip draws it was not measured. If it is slow on yours, Settings > Glass > Rendering quality has the choice, and Reduce transparency gives solid panels. See `docs/RELEASE-NOTES.md`, `docs/KNOWN-LIMITATIONS.md`, `docs/LIQUID-GLASS.md` and `docs/TEST-REPORT.md` in the repository.
