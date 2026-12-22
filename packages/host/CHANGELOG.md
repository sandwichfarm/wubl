# @wubl/host

## 0.31.0

### Patch Changes

- Updated dependencies []:
  - @wubl/engine@0.31.0

## 0.30.0

### Patch Changes

- Updated dependencies [[`cd0f1ec`](https://github.com/sandwichfarm/wubl/commit/cd0f1ec4404f016175a3ad335c22513d29507e70)]:
  - @wubl/engine@0.30.0

## 0.29.0

### Patch Changes

- [#180](https://github.com/sandwichfarm/wubl/pull/180) [`e9d035a`](https://github.com/sandwichfarm/wubl/commit/e9d035a032ae4fc29b47bd65f879379f9ad677b5) Thanks [@dskvr](https://github.com/dskvr)! - Keep in-flight audio tied to the processor that received the request when moving tracks. Whole tracks finish their pending effects and delay compensation before switching mixer positions. Removing a processor cancels its own requests and releases dependent sidechains and bus inputs.
  
  Cancel queued startup renders when playback restarts between mixer clock updates, including clip and scene launches.
  
  The optional sink worker now handles dry/wet and mid/side inserts that have no processing delay. The worker and Studio share the same mixing code.
- Updated dependencies [[`e9d035a`](https://github.com/sandwichfarm/wubl/commit/e9d035a032ae4fc29b47bd65f879379f9ad677b5)]:
  - @wubl/engine@0.29.0

## 0.28.1

No changes in this release.

## 0.28.0

No changes in this release.

## 0.27.0

No changes in this release.

## 0.26.1

No changes in this release.

## 0.26.0

No changes in this release.

## 0.25.0

No changes in this release.

## 0.24.1

### Patch Changes

- [#153](https://github.com/sandwichfarm/wubl/pull/153) [`7af70b5`](https://github.com/sandwichfarm/wubl/commit/7af70b54ad214b0107ffe1ac07f83063627a2bfb) Thanks [@dskvr](https://github.com/dskvr)! - Update kehto to `@kehto/shell` 0.40.0 and `@kehto/runtime` 0.33.0. Devices keep the main-thread runtime placement; kehto's experimental runtime worker isn't used yet because the host can't look up a device's INC endpoint from the main thread in that placement (kehto/web#572).

## 0.24.0

No changes in this release.

## 0.23.5

No changes in this release.

## 0.23.4

No changes in this release.

## 0.23.3

No changes in this release.

## 0.23.2

No changes in this release.

## 0.23.1

No changes in this release.

## 0.23.0

No changes in this release.

## 0.22.1

No changes in this release.

## 0.22.0

No changes in this release.

## 0.21.1

No changes in this release.

## 0.21.0

No changes in this release.

## 0.20.0

No changes in this release.

## 0.19.0

No changes in this release.

## 0.18.0

No changes in this release.

## 0.17.0

No changes in this release.

## 0.16.1

No changes in this release.

## 0.16.0

No changes in this release.

## 0.15.0

No changes in this release.

## 0.14.0

No changes in this release.

## 0.13.0

No changes in this release.

## 0.12.0

No changes in this release.

## 0.11.0

No changes in this release.

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

## 0.8.0

No changes in this release.

## 0.7.1

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.0

No changes in this release.

## 0.2.0

No changes in this release.
