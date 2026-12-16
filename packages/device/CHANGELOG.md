# @wubl/device

## 0.8.0

### Minor Changes

- [#60](https://github.com/sandwichfarm/wubl/pull/60) [`cfa0669`](https://github.com/sandwichfarm/wubl/commit/cfa0669455acb44adff1f354e27c63020338c622) Thanks [@dskvr](https://github.com/dskvr)! - A bigger DSP SDK for modules: biquads with their response, a ladder filter, all-passes, a Linkwitz–Riley crossover, envelope followers and a compressor curve, 2×/4× oversampling, an FFT, partitioned convolution with synthetic rooms, YIN pitch detection, Hermite sample playback, seeded granular playback, wavetables, tempo-synced LFOs and a plucked string. The workbench adds a polyphony and voice-stealing check, `compare_modules` (A/B at matched loudness) and `patch_module fork`.

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.8.0
  - @wubl/sdk@0.8.0

## 0.7.1

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.7.1
  - @wubl/sdk@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.7.0
  - @wubl/sdk@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.6.0
  - @wubl/sdk@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.5.0
  - @wubl/sdk@0.5.0

## 0.4.0

### Minor Changes

- [#52](https://github.com/sandwichfarm/wubl/pull/52) [`015f56a`](https://github.com/sandwichfarm/wubl/commit/015f56ab3f3c19e791b98d636c60735e4112f18a) Thanks [@dskvr](https://github.com/dskvr)! - A module workbench: agents (and the BENCH pane) can read a written module's source, patch it into a new version that replaces the old one on every track, and test, profile and analyse any module in quarantine. The tests check silence, DC offset, clicks, aliasing, tuning, frequency response, MIX 0, stability at parameter extremes, level, CPU, determinism and block-size invariance. Devices report their render time per block (`block.ms`).

### Patch Changes

- Updated dependencies [[`015f56a`](https://github.com/sandwichfarm/wubl/commit/015f56ab3f3c19e791b98d636c60735e4112f18a)]:
  - @wubl/protocol@0.4.0
  - @wubl/sdk@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.3.0
  - @wubl/sdk@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.2.0
  - @wubl/sdk@0.2.0
