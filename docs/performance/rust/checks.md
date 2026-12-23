# Local verification of the Rust port

We built [378a8ed](https://github.com/sandwichfarm/wubl/commit/378a8ed3f84107c4860f6844817ce42412599885) and ran all 41 groups against it. These are elapsed times for functional checks. Some groups ran concurrently in separate working directories. Use the [performance comparisons](conditions.md) for timings of the applications.

An earlier run at [4c5840f](https://github.com/sandwichfarm/wubl/commit/4c5840f2a4883305d53841fe49dc3f020f0cd159) exposed a race in the test fixture for a one-time key migration. Four of 67 journeys timed out after the first page consumed the prompt. We [reproduced the ordering on both builds](../../../tests/parity/upgrade.md#the-one-time-migration-prompt), prepared the profile before opening Studio and repeated all 67 journeys successfully.

At [403568a](https://github.com/sandwichfarm/wubl/commit/403568af8c19e032aec362ea683ca7afa4cf82f6) all 67 regular journeys passed. Two profiled journeys exposed a stale EQ save and a late volume slider. [Torus preset and pointer timing](regressions.md#torus-preset-and-pointer-timing) records the separate reproductions and fixes.

On [b328b02](https://github.com/sandwichfarm/wubl/commit/b328b029627b7c8b9eb4af5e5285759337196844) a separate local service was listening on the default port. I stopped the first attempt after 21 port conflicts and repeated the whole suite on a free port, leaving that service undisturbed. OP-1 also runs in the regular list now. The supplemental run repeats it.

In that build all 57 profiled journeys also passed locally, but the line check found two gaps out of 59,516 lines. The [grouped render cases](../../../packages/device/test/offline-spans.test.ts) exercise exact block boundaries with both a struck note and a stereo effect. A [browser fixture](../../../apps/studio/test/fixtures/component-controls.mjs) checks the modified state indicator at two sizes. The [Linux results](linux.md) retain the separate timing and coverage failures from hosted runs.

Follow the [build guide](../../rust.md) to prepare the Studio, documentation and unpacked desktop app. Set `base` to the [frozen checkout](../../../tests/parity/upgrade.md#reproduce) and `torus` to the [reference instrument sources](../../../devices/torus/README.md) at `7602b3c`. The ISO checks in this list cover the test programs. The Linux workflow separately verifies the bootable image.

```sh
export WUBL_TEST_CLOCK=1 WUBL_TEST_HIDDEN=1 WUBL_BENCH_HARDWARE=0
export WUBL_ENGINES=chromium,firefox,webkit
```

| Area | Command | Result | Seconds |
| --- | --- | --- | ---: |
| Build and policy | `pnpm exec vitest run --project unit --no-fsModuleCache apps/studio/test/edits-authority.test.ts` | Passed | 1 |
| Build and policy | `pnpm exec tsc --noEmit -p tsconfig.json` | Passed | 2 |
| Build and policy | `pnpm exec tsc --noEmit -p apps/studio/tsconfig.json` | Passed | 3 |
| Build and policy | `node --test apps/desktop/test/*.test.*` | Passed | 12 |
| Build and policy | `pnpm slop --base origin/main` | Passed | 12 |
| Build and policy | `actionlint .github/workflows/{ci,deploy,desktop,docs,iso-verify,iso,release}.yml` | Passed | 0 |
| Build and policy | `pnpm slop:test` | Passed | 2 |
| Build and policy | `node --test tests/coverage/*.test.mjs` | Passed | 0 |
| Build and policy | `cargo +nightly-2026-12-18 test --manifest-path tests/coverage/rust-runtime/Cargo.toml --locked --bin scopes` | Passed | 0 |
| Build and policy | `node --test tests/bench/sweep/*.test.mjs tests/bench/router/*.test.mjs` | Passed | 1 |
| Build and policy | `node --test --experimental-test-coverage --test-coverage-include=iso/check-bundle.mjs --test-coverage-include=iso/playback.mjs --test-coverage-include=iso/boot-report.mjs --test-coverage-include=apps/desktop/asset-digest.mjs --test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100 iso/test/*.test.mjs` | Passed | 1 |
| Desktop | `node apps/desktop/test/smoke.mjs --web` | Passed | 6 |
| Desktop | `node apps/desktop/test/smoke.mjs --test-clock --unpacked` | Passed | 10 |
| Desktop | `node apps/desktop/test/devices.mjs --unpacked` | Passed | 4 |
| Desktop | `node apps/desktop/test/verification-smoke.mjs --unpacked` | Passed | 1 |
| Desktop | `node apps/desktop/test/relay-smoke.mjs --unpacked` | Passed | 2 |
| Desktop | `node apps/desktop/archive.mjs --manifest --unpacked` | Passed | 0 |
| Desktop | `node tests/bench/sweep/native-mixer.mjs --check` | Passed | 7 |
| Desktop | `pnpm test:rust` | Passed | 40 |
| Studio and packages | `pnpm check` | Passed | 92 |
| Studio and packages | `pnpm --filter @wubl/web build` | Passed | 0 |
| Studio and packages | `node scripts/build-site.mjs` | Passed | 0 |
| Studio and packages | `pnpm check:site` | Passed | 18 |
| Studio and packages | `pnpm test:tooling` | Passed | 9 |
| Studio and packages | `pnpm release:check` | Passed | 10 |
| Studio and packages | `pnpm --filter @wubl/nostr type-check` | Passed | 1 |
| Studio and packages | `pnpm --filter @wubl/nostr test:browser` | Passed | 1 |
| Studio and packages | `pnpm --filter @wubl/nostr test:coverage` | Passed | 7 |
| Static browser and parity | `pnpm test:static` | Passed | 42 |
| Static browser and parity | `node tests/e2e/worker-start.mjs` | Passed | 14 |
| Static browser and parity | `node tests/e2e/song-file-address.mjs` | Passed | 46 |
| Static browser and parity | `pnpm test:parity` | Passed | 0 |
| Static browser and parity | `PARITY_SEEDS=100 node tests/parity/engine.mjs "$base"` | Passed | 1 |
| Journeys | `node scripts/studio-journeys.mjs --skip-network` | Passed | 1570 |
| Supplemental | `node tests/e2e/chatgpt-plan.mjs` | Passed | 5 |
| Supplemental | `node tests/e2e/feedback.mjs` | Passed | 10 |
| Supplemental | `node tests/e2e/production.mjs` | Passed | 14 |
| Supplemental | `node tests/e2e/op1.mjs` | Passed | 94 |
| Supplemental | `node tests/e2e/stability.mjs` | Passed | 70 |
| Supplemental | `node tests/e2e/screenshots-groove.mjs` | Passed | 16 |
| Supplemental | `node tests/e2e/torus-parity.mjs "$torus"` | Passed | 2 |

## All Studio journeys

The [runner](../../../scripts/studio-journeys.mjs) executes these commands with Node. The acceptance check omits its public relay lookup. The other browser checks use their own local fixtures. The 12 control groups run the same script with different final arguments.

| Order | Script and arguments | Result |
| ---: | --- | --- |
| 1 | [tests/e2e/run.mjs](../../../tests/e2e/run.mjs) | Passed |
| 2 | [tests/e2e/acceptance.mjs --skip-network](../../../tests/e2e/acceptance.mjs) | Passed |
| 3 | [tests/e2e/demo.mjs](../../../tests/e2e/demo.mjs) | Passed |
| 4 | [tests/e2e/squash.mjs](../../../tests/e2e/squash.mjs) | Passed |
| 5 | [tests/e2e/routing.mjs](../../../tests/e2e/routing.mjs) | Passed |
| 6 | [tests/e2e/mixer.mjs](../../../tests/e2e/mixer.mjs) | Passed |
| 7 | [tests/e2e/vocoder.mjs](../../../tests/e2e/vocoder.mjs) | Passed |
| 8 | [tests/e2e/prism.mjs](../../../tests/e2e/prism.mjs) | Passed |
| 9 | [tests/e2e/torus.mjs](../../../tests/e2e/torus.mjs) | Passed |
| 10 | [tests/e2e/interactions.mjs](../../../tests/e2e/interactions.mjs) | Passed |
| 11 | [tests/e2e/viewport.mjs](../../../tests/e2e/viewport.mjs) | Passed |
| 12 | [tests/e2e/agent.mjs](../../../tests/e2e/agent.mjs) | Passed |
| 13 | [tests/e2e/levels.mjs](../../../tests/e2e/levels.mjs) | Passed |
| 14 | [tests/e2e/agent-passkey.mjs](../../../tests/e2e/agent-passkey.mjs) | Passed |
| 15 | [tests/e2e/agent-chat.mjs](../../../tests/e2e/agent-chat.mjs) | Passed |
| 16 | [tests/e2e/chat-ux.mjs](../../../tests/e2e/chat-ux.mjs) | Passed |
| 17 | [tests/e2e/chat-actions.mjs](../../../tests/e2e/chat-actions.mjs) | Passed |
| 18 | [tests/e2e/arrange.mjs](../../../tests/e2e/arrange.mjs) | Passed |
| 19 | [tests/e2e/timeline-zoom.mjs](../../../tests/e2e/timeline-zoom.mjs) | Passed |
| 20 | [tests/e2e/library.mjs](../../../tests/e2e/library.mjs) | Passed |
| 21 | [tests/e2e/push.mjs](../../../tests/e2e/push.mjs) | Passed |
| 22 | [tests/e2e/song-file.mjs](../../../tests/e2e/song-file.mjs) | Passed |
| 23 | [tests/e2e/song-file-address.mjs](../../../tests/e2e/song-file-address.mjs) | Passed |
| 24 | [tests/e2e/conversations-file.mjs](../../../tests/e2e/conversations-file.mjs) | Passed |
| 25 | [tests/e2e/audio.mjs](../../../tests/e2e/audio.mjs) | Passed |
| 26 | [tests/e2e/ears.mjs](../../../tests/e2e/ears.mjs) | Passed |
| 27 | [tests/e2e/live-listening.mjs](../../../tests/e2e/live-listening.mjs) | Passed |
| 28 | [tests/e2e/composition-memory.mjs](../../../tests/e2e/composition-memory.mjs) | Passed |
| 29 | [tests/e2e/musical-meter.mjs](../../../tests/e2e/musical-meter.mjs) | Passed |
| 30 | [tests/e2e/agent-proposals.mjs](../../../tests/e2e/agent-proposals.mjs) | Passed |
| 31 | [tests/e2e/workbench.mjs](../../../tests/e2e/workbench.mjs) | Passed |
| 32 | [tests/e2e/samples.mjs](../../../tests/e2e/samples.mjs) | Passed |
| 33 | [tests/e2e/mix-tools.mjs](../../../tests/e2e/mix-tools.mjs) | Passed |
| 34 | [tests/e2e/production-modules.mjs](../../../tests/e2e/production-modules.mjs) | Passed |
| 35 | [tests/e2e/sound.mjs](../../../tests/e2e/sound.mjs) | Passed |
| 36 | [tests/e2e/piano.mjs](../../../tests/e2e/piano.mjs) | Passed |
| 37 | [tests/e2e/freeze.mjs](../../../tests/e2e/freeze.mjs) | Passed |
| 38 | [tests/e2e/instruments.mjs](../../../tests/e2e/instruments.mjs) | Passed |
| 39 | [tests/e2e/agent-delegation.mjs](../../../tests/e2e/agent-delegation.mjs) | Passed |
| 40 | [tests/e2e/xruns.mjs](../../../tests/e2e/xruns.mjs) | Passed |
| 41 | [tests/e2e/performance.mjs](../../../tests/e2e/performance.mjs) | Passed |
| 42 | [tests/e2e/settings.mjs](../../../tests/e2e/settings.mjs) | Passed |
| 43 | [tests/e2e/export-dialog.mjs](../../../tests/e2e/export-dialog.mjs) | Passed |
| 44 | [tests/e2e/export-failure.mjs](../../../tests/e2e/export-failure.mjs) | Passed |
| 45 | [tests/e2e/render-controls.mjs](../../../tests/e2e/render-controls.mjs) | Passed |
| 46 | [tests/e2e/render-worker.mjs](../../../tests/e2e/render-worker.mjs) | Passed |
| 47 | [tests/e2e/nostr.mjs](../../../tests/e2e/nostr.mjs) | Passed |
| 48 | [tests/e2e/licensing.mjs](../../../tests/e2e/licensing.mjs) | Passed |
| 49 | [tests/e2e/discovery-world.mjs](../../../tests/e2e/discovery-world.mjs) | Passed |
| 50 | [tests/e2e/discover-previews.mjs](../../../tests/e2e/discover-previews.mjs) | Passed |
| 51 | [tests/e2e/hashtree.mjs](../../../tests/e2e/hashtree.mjs) | Passed |
| 52 | [tests/e2e/keystore.mjs](../../../tests/e2e/keystore.mjs) | Passed |
| 53 | [tests/e2e/feed.mjs](../../../tests/e2e/feed.mjs) | Passed |
| 54 | [tests/e2e/profile.mjs](../../../tests/e2e/profile.mjs) | Passed |
| 55 | [tests/e2e/publish-audio.mjs](../../../tests/e2e/publish-audio.mjs) | Passed |
| 56 | [tests/coverage/studio/check.mjs timeline](../../../tests/coverage/studio/check.mjs) | Passed |
| 57 | [tests/coverage/studio/check.mjs notes](../../../tests/coverage/studio/check.mjs) | Passed |
| 58 | [tests/coverage/studio/check.mjs mixer](../../../tests/coverage/studio/check.mjs) | Passed |
| 59 | [tests/coverage/studio/check.mjs outputs](../../../tests/coverage/studio/check.mjs) | Passed |
| 60 | [tests/coverage/studio/check.mjs sampling](../../../tests/coverage/studio/check.mjs) | Passed |
| 61 | [tests/coverage/studio/check.mjs monitor](../../../tests/coverage/studio/check.mjs) | Passed |
| 62 | [tests/coverage/studio/check.mjs workspace](../../../tests/coverage/studio/check.mjs) | Passed |
| 63 | [tests/coverage/studio/check.mjs assistants](../../../tests/coverage/studio/check.mjs) | Passed |
| 64 | [tests/coverage/studio/check.mjs signin](../../../tests/coverage/studio/check.mjs) | Passed |
| 65 | [tests/coverage/studio/check.mjs discover](../../../tests/coverage/studio/check.mjs) | Passed |
| 66 | [tests/coverage/studio/check.mjs torus](../../../tests/coverage/studio/check.mjs) | Passed |
| 67 | [tests/coverage/studio/check.mjs flow](../../../tests/coverage/studio/check.mjs) | Passed |
| 68 | [tests/e2e/op1.mjs test-results/op1](../../../tests/e2e/op1.mjs) | Passed |
