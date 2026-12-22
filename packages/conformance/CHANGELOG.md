# @wubl/conformance

## 0.31.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.31.0
  - @wubl/protocol@0.31.0
  - @wubl/sdk@0.31.0

## 0.30.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.30.0
  - @wubl/protocol@0.30.0
  - @wubl/sdk@0.30.0

## 0.29.0

### Patch Changes

- Updated dependencies [[`0e6ef64`](https://github.com/sandwichfarm/wubl/commit/0e6ef64a7c113529cd4a46b6ec5350c3313e5c2d), [`ea4a6eb`](https://github.com/sandwichfarm/wubl/commit/ea4a6ebb86468e57e504eefeea7ebd377e123737)]:
  - @wubl/device@0.29.0
  - @wubl/protocol@0.29.0
  - @wubl/sdk@0.29.0

## 0.28.1

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.28.1
  - @wubl/protocol@0.28.1
  - @wubl/sdk@0.28.1

## 0.28.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.28.0
  - @wubl/protocol@0.28.0
  - @wubl/sdk@0.28.0

## 0.27.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.27.0
  - @wubl/protocol@0.27.0
  - @wubl/sdk@0.27.0

## 0.26.1

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.26.1
  - @wubl/protocol@0.26.1
  - @wubl/sdk@0.26.1

## 0.26.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.26.0
  - @wubl/protocol@0.26.0
  - @wubl/sdk@0.26.0

## 0.25.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.25.0
  - @wubl/protocol@0.25.0
  - @wubl/sdk@0.25.0

## 0.24.1

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.24.1
  - @wubl/protocol@0.24.1
  - @wubl/sdk@0.24.1

## 0.24.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.24.0
  - @wubl/protocol@0.24.0
  - @wubl/sdk@0.24.0

## 0.23.5

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.23.5
  - @wubl/protocol@0.23.5
  - @wubl/sdk@0.23.5

## 0.23.4

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.23.4
  - @wubl/protocol@0.23.4
  - @wubl/sdk@0.23.4

## 0.23.3

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.23.3
  - @wubl/protocol@0.23.3
  - @wubl/sdk@0.23.3

## 0.23.2

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.23.2
  - @wubl/protocol@0.23.2
  - @wubl/sdk@0.23.2

## 0.23.1

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.23.1
  - @wubl/protocol@0.23.1
  - @wubl/sdk@0.23.1

## 0.23.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.23.0
  - @wubl/protocol@0.23.0
  - @wubl/sdk@0.23.0

## 0.22.1

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.22.1
  - @wubl/protocol@0.22.1
  - @wubl/sdk@0.22.1

## 0.22.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.22.0
  - @wubl/protocol@0.22.0
  - @wubl/sdk@0.22.0

## 0.21.1

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.21.1
  - @wubl/protocol@0.21.1
  - @wubl/sdk@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.21.0
  - @wubl/protocol@0.21.0
  - @wubl/sdk@0.21.0

## 0.20.0

### Minor Changes

- [#103](https://github.com/sandwichfarm/wubl/pull/103) [`0040e35`](https://github.com/sandwichfarm/wubl/commit/0040e358f22d03eaad737a8bca56883722bae6bc) Thanks [@dskvr](https://github.com/dskvr)! - Protocol 0.6: an instrument can describe what it plays (`hello.performance`: range, articulations, expression, performer modes, polyphony, per model) and report what it inferred, adjusted, played although infeasible, or was limited in (`hello.reports` and the device→shell `report` message, validated by `checkReport`). Devices that declare neither behave as before. `@wubl/device` sends a processor's `ReportCollector` after each render, and conformance checks reporting devices. In the studio, `describe_module` returns note FX and the performance section, the new `check_performance` tool checks a clip offline with no audio, reports are kept per module and listed under the module window, `render_preview` mentions infeasible and limited entries, and `write_pattern` sets note FX per note (`fx`, `articulation`).
  
  Fix: a panic no longer cuts the note-off of a note that starts in the same block. Every render panics before its first block, so a note on the render's first frame never got its off and held to the end of the render.

### Patch Changes

- Updated dependencies [[`d2ab62e`](https://github.com/sandwichfarm/wubl/commit/d2ab62ec133db9454d7c19482d86c1d712525756), [`0040e35`](https://github.com/sandwichfarm/wubl/commit/0040e358f22d03eaad737a8bca56883722bae6bc)]:
  - @wubl/device@0.20.0
  - @wubl/protocol@0.20.0
  - @wubl/sdk@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.19.0
  - @wubl/protocol@0.19.0
  - @wubl/sdk@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.18.0
  - @wubl/protocol@0.18.0
  - @wubl/sdk@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [[`a72b394`](https://github.com/sandwichfarm/wubl/commit/a72b394c729e6c1cc0b475c2fb398ebec81c7eb5)]:
  - @wubl/protocol@0.17.0
  - @wubl/device@0.17.0
  - @wubl/sdk@0.17.0

## 0.16.1

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.16.1
  - @wubl/protocol@0.16.1
  - @wubl/sdk@0.16.1

## 0.16.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.16.0
  - @wubl/protocol@0.16.0
  - @wubl/sdk@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.15.0
  - @wubl/protocol@0.15.0
  - @wubl/sdk@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [[`3571602`](https://github.com/sandwichfarm/wubl/commit/3571602aa79b22745bace103690dcd19dc67d1e2)]:
  - @wubl/protocol@0.14.0
  - @wubl/device@0.14.0
  - @wubl/sdk@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.13.0
  - @wubl/protocol@0.13.0
  - @wubl/sdk@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.12.0
  - @wubl/protocol@0.12.0
  - @wubl/sdk@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.11.0
  - @wubl/protocol@0.11.0
  - @wubl/sdk@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.10.0
  - @wubl/protocol@0.10.0
  - @wubl/sdk@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [[`f4a1927`](https://github.com/sandwichfarm/wubl/commit/f4a1927f09d308e42b0eed4543d0c307aa9ceadc)]:
  - @wubl/device@0.9.0
  - @wubl/protocol@0.9.0
  - @wubl/sdk@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [[`cfa0669`](https://github.com/sandwichfarm/wubl/commit/cfa0669455acb44adff1f354e27c63020338c622)]:
  - @wubl/device@0.8.0
  - @wubl/protocol@0.8.0
  - @wubl/sdk@0.8.0

## 0.7.1

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.7.1
  - @wubl/protocol@0.7.1
  - @wubl/sdk@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.7.0
  - @wubl/protocol@0.7.0
  - @wubl/sdk@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.6.0
  - @wubl/protocol@0.6.0
  - @wubl/sdk@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.5.0
  - @wubl/protocol@0.5.0
  - @wubl/sdk@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [[`015f56a`](https://github.com/sandwichfarm/wubl/commit/015f56ab3f3c19e791b98d636c60735e4112f18a)]:
  - @wubl/protocol@0.4.0
  - @wubl/device@0.4.0
  - @wubl/sdk@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.3.0
  - @wubl/protocol@0.3.0
  - @wubl/sdk@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies []:
  - @wubl/device@0.2.0
  - @wubl/protocol@0.2.0
  - @wubl/sdk@0.2.0
