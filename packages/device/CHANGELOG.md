# @wubl/device

## 0.19.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.19.0
  - @wubl/sdk@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.18.0
  - @wubl/sdk@0.18.0

## 0.17.0

### Minor Changes

- [#112](https://github.com/sandwichfarm/wubl/pull/112) [`a72b394`](https://github.com/sandwichfarm/wubl/commit/a72b394c729e6c1cc0b475c2fb398ebec81c7eb5) Thanks [@dskvr](https://github.com/dskvr)! - Protocol 0.5: Torus is no longer defined in the protocol. Its performance types and validators (`TorusBody`, `TorusScene`, `TorusCommand`, `validTorusPattern`, …) move out of `@wubl/protocol` into the Torus module (`@wubl/device-torus/performance`). The Torus-only `torus` render event becomes a generic `{ kind: 'data', data }` event whose payload the module defines and validates, and the SDK's `DeviceProcessor.torus()` hook becomes `data(data: unknown)`. Saved projects are unchanged.

### Patch Changes

- Updated dependencies [[`a72b394`](https://github.com/sandwichfarm/wubl/commit/a72b394c729e6c1cc0b475c2fb398ebec81c7eb5)]:
  - @wubl/protocol@0.17.0
  - @wubl/sdk@0.17.0

## 0.16.1

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.16.1
  - @wubl/sdk@0.16.1

## 0.16.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.16.0
  - @wubl/sdk@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.15.0
  - @wubl/sdk@0.15.0

## 0.14.0

### Minor Changes

- [#96](https://github.com/sandwichfarm/wubl/pull/96) [`3571602`](https://github.com/sandwichfarm/wubl/commit/3571602aa79b22745bace103690dcd19dc67d1e2) Thanks [@dskvr](https://github.com/dskvr)! - Modules can declare factory presets in `hello.presets`. The field is optional and additive, so the protocol version does not change. The studio now lists them after INIT in PARAMS › PRESET, in BROWSER search, and in the agent `presets` tool. Before this, piano's twelve pianos, prism's patches and squash's LIGHT/MEDIUM/HEAVY lived only inside each module's own surface, so agents (and the PARAMS menu) saw nothing but INIT. Factory presets can't be overwritten. `checkHello` validates them: names must be upper case and unique, and every value must name a param and be in its range.

### Patch Changes

- Updated dependencies [[`3571602`](https://github.com/sandwichfarm/wubl/commit/3571602aa79b22745bace103690dcd19dc67d1e2)]:
  - @wubl/protocol@0.14.0
  - @wubl/sdk@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.13.0
  - @wubl/sdk@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.12.0
  - @wubl/sdk@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.11.0
  - @wubl/sdk@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.10.0
  - @wubl/sdk@0.10.0

## 0.9.0

### Minor Changes

- [#61](https://github.com/sandwichfarm/wubl/pull/61) [`f4a1927`](https://github.com/sandwichfarm/wubl/commit/f4a1927f09d308e42b0eed4543d0c307aa9ceadc) Thanks [@dskvr](https://github.com/dskvr)! - Mix tools: a high-pass, a low-pass and a stereo width on every track, group and return strip; a dry/wet MIX and a STEREO / MID / SIDE mode on every effect slot; latency compensation for modules that declare `latency` (frames) in their hello, shown as LAT on the strip and the card; and FLATTEN TO AUDIO, which turns a frozen track into a sampler track playing its frozen audio as one clip. The agent gets the same through `set_track` (`hpf_hz`, `lpf_hz`, `width`), `module` action `blend`, `track` action `flatten` and latency in `get_session`.

### Patch Changes

- Updated dependencies [[`f4a1927`](https://github.com/sandwichfarm/wubl/commit/f4a1927f09d308e42b0eed4543d0c307aa9ceadc)]:
  - @wubl/protocol@0.9.0
  - @wubl/sdk@0.9.0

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
