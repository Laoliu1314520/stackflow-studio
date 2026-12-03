# StackFlow Studio 1.1 — Performance benchmarks

**These measurements were taken with 1.1.0 and were not repeated for 1.1.1.** They use JPEG and TIFF frames. 1.1.1 changes how camera RAW frames are scheduled and fixes a memory leak that affected RAW frames only, neither of which these workloads exercise; it also adds one small blur per frame to trail detection. The RAW memory behaviour of 1.1.1 is covered by a test (see TEST-REPORT.md), not by a benchmark.

Every number here was measured by `scripts/bench.ts` and is stored unedited in `docs/bench/*.json` (with the console logs next to them). Nothing is estimated or extrapolated.

## What was measured, and on what

| | |
|---|---|
| Machine | Cloud container: Intel Xeon 2.1 GHz, **2 logical cores**, 7.8 GB RAM, **no GPU**, Linux |
| Worker threads | 1 (the engine leaves one core for the interface) |
| Data | Synthetic frames written to disk as real files, decoded through the normal import path |
| Star trails | 100 different 24-megapixel JPEGs (6000 × 4000), one blinking aircraft every 17th frame; longer runs repeat the 100 files |
| Deep sky | 30 different 12-megapixel 16-bit TIFFs (4000 × 3000), 900 stars, random shifts up to ±20 px, one satellite trail |
| Macro | 10 different 12-megapixel 16-bit TIFFs with a moving plane of focus |
| Time | Wall-clock time of the whole stack, including decoding |
| Peak memory | Highest resident memory of the engine process, sampled every 50 ms |
| Correctness | Mean of the result (every 997th value) and four sample pixels, compared between versions |

**This is not the target hardware.** The numbers show how 1.1 compares with 0.1.0 on identical work, and how time and memory grow with the number of frames. They do not predict times on an RTX 5090 laptop with 16 or more cores; per-frame times there should be several times lower because decoding and the row-band kernels run on every worker thread. GPU utilisation and video memory could not be measured: there is no GPU here and stacking does not use one.

## 1. Same processing as 0.1.0, old engine against new

The options added in 1.1 are switched off, so both versions do the same work. The result values are identical to six decimal places in every case, and so are the four sample pixels.

| Workload | 0.1.0 time | 1.1 time | Change | 0.1.0 peak memory | 1.1 peak memory | Result mean (both) |
|---|---|---|---|---|---|---|
| Star trails, 10 × 24 MP | 14.6 s | 13.9 s | −5% | 2.10 GB | 1.31 GB | 0.032448 |
| Star trails, 100 × 24 MP | 136.1 s | 117.6 s | −14% | 4.37 GB | 1.35 GB | 0.038937 |
| Deep sky, 10 × 12 MP, trimmed average | 41.0 s | 35.6 s | −13% | 2.29 GB | 1.14 GB | 0.050505 |
| Deep sky, 10 × 12 MP, kappa-sigma | 67.6 s | 65.2 s | −4% | 2.36 GB | 1.12 GB | 0.050501 |
| Macro, 10 × 12 MP, pyramid | 63.4 s | 56.0 s | −12% | 2.20 GB | 1.12 GB | 0.251358 |
| Macro, 10 × 12 MP, weighted | 65.7 s | 59.9 s | −9% | 1.73 GB | 1.06 GB | 0.251724 |

The gain comes from reusing decode and working buffers instead of allocating new ones for every frame.

## 2. Each version with its own default settings

1.1 does more by default: star trails average the static background, equalise the sky and measure the noise; deep sky weights frames by quality; macro suppresses halos. This table shows what a user sees when pressing Auto Stack in each version.

| Workload | 0.1.0 time | 1.1 time | Change | 0.1.0 peak memory | 1.1 peak memory |
|---|---|---|---|---|---|
| Star trails, 10 × 24 MP | 14.6 s | 18.6 s | +27% | 2.10 GB | 1.64 GB |
| Star trails, 50 × 24 MP | 68.9 s | 78.3 s | +14% | 4.60 GB | 1.71 GB |
| Star trails, 100 × 24 MP | 136.1 s | 149.2 s | +10% | 4.37 GB | 1.71 GB |
| Star trails, 300 × 24 MP | 440.4 s | 420.2 s | −5% | 4.62 GB | 1.71 GB |
| Star trails, 500 × 24 MP | not run | 693.0 s | — | not run | 1.71 GB |
| Deep sky, 10 × 12 MP, trimmed average | 41.0 s | 39.7 s | −3% | 2.29 GB | 1.13 GB |
| Deep sky, 30 × 12 MP, trimmed average | 122.3 s | 119.2 s | −3% | 2.23 GB | 1.13 GB |
| Deep sky, 10 × 12 MP, kappa-sigma | 67.6 s | 69.5 s | +3% | 2.36 GB | 1.13 GB |
| Macro, 10 × 12 MP, pyramid | 63.4 s | 65.6 s | +3% | 2.20 GB | 1.38 GB |
| Macro, 10 × 12 MP, weighted | 65.7 s | 64.3 s | −2% | 1.73 GB | 1.12 GB |

Reading the table:

- The new star-trail steps have a fixed cost at the start and end of a stack, which is why short stacks are slower and long ones are not.
- **Memory no longer grows with the number of frames.** 10, 50, 100, 300 and 500 frames at 24 megapixels all peak between 1.64 and 1.71 GB. In 0.1.0 it rose to 4.6 GB by 50 frames.
- Time per frame is constant: 1.49 s at 100 frames, 1.40 s at 300, 1.39 s at 500. Nothing slows down as a sequence gets longer.
- The star-trail results differ between the versions in this table on purpose: 1.1 averages the static background (result mean 0.0321 against 0.0389 for the pure maximum, which is biased upward by noise).

## 3. Detection counts in the benchmark data

The benchmark's star-trail frames contain one aircraft in every 17th frame: 1 in the first 10, 3 in 50, 6 in 100, 18 in 300, 30 in 500.

| Frames | Aircraft present | 0.1.0 reported | 1.1 reported |
|---|---|---|---|
| 10 | 1 | 2 | 1 |
| 50 | 3 | 4 | 3 |
| 100 | 6 | 8 | 6 |
| 300 | 18 | 24 | 18 |
| 500 | 30 | not run | 30 |

0.1.0 masked the right pixels but counted some aircraft twice (issue SF-103). The deep-sky set contains one satellite trail; kappa-sigma reports 1 in both versions.

## 4. Not measured

- Anything on Windows, on a multi-core laptop processor, or with a GPU.
- RAW decoding throughput at 45.7 megapixels (no Nikon Z8 file was available). RAW decoding through LibRaw-WASM is expected to dominate stacks of RAW files.
- 300 and 500 frames of deep-sky or macro data (30 and 10 different frames were generated). Their memory use does not depend on the number of frames either, by design, but that was verified only up to 30 and 10.
- Interface frame rate during stacking on real hardware (see Known limitations).

## Reproducing

```
npm run build
node scripts/run-bench.mjs my-label                      # the workloads of table 2
SF_BENCH_SET=classic node scripts/run-bench.mjs my-label  # table 1
SF_BENCH_SET=500 node scripts/run-bench.mjs my-label      # the 500-frame run
```

Files: `docs/bench/baseline-0.1.0.json` (0.1.0, recorded before any 1.1 change), `after-1.1.0.json`, `after-1.1.0-classic.json`, `after-1.1.0-500.json`.
