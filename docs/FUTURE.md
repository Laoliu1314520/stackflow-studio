# Recommended next steps

Ordered by how much they would improve real photographic work.

1. **Verify on Windows hardware.** Install, first launch, a real Nikon Z8 session of each kind, frame rate while stacking, GPU readings. Nothing else on this list matters as much.
2. **GPU-accelerated stacking.** The kernels that would benefit are resampling with accumulation and the pyramid operations. The engine already isolates them behind `pool.bands(name, args, rows)`; a WebGPU (D3D12) backend can implement the same names, verified against the CPU results. It needs a machine with a GPU to develop and test.
3. **Faster RAW decoding.** Decoding dominates every pipeline. Options: a native LibRaw build, or decoding at sensor resolution without demosaicing and stacking on the mosaic.
4. **Calibration on the sensor mosaic** (before demosaicing), bad-pixel maps, and an own high-quality demosaic for FITS colour cameras such as the ASI2600MC.
5. **Median and iterated sigma clipping** through a disk-backed frame cache (memory-mapped), which also enables drizzle and local re-stacking.
6. **Macro**: depth-map fusion with an editable depth map, retouching from a chosen source slice, ghost detection.
7. **Star trails**: sky / foreground segmentation with separate processing, recovery of masked trail segments from neighbouring frames, timelapse export.
8. **Deep sky**: star-flux normalisation, drizzle, mosaics, plate solving, star masks and star reduction, multi-session projects.
9. **Editing**: curves, clarity, noise reduction, sharpening, rotation, vignette correction and local masks. All but rotation need neighbourhood operations in both the viewer shader and export; the point operations (highlights, shadows, vibrance) were added in 1.1 in `shared/adjust.ts`, which is the pattern to follow.
10. **Batch queue** with automatic export, built on the presets and reports added in 1.1; mid-stack checkpoints so an interrupted long stack can resume.
11. **Code signing** for the installer and executable, so Windows SmartScreen does not warn.
