# Local verification ledger

Each command ran against the source inventory in the [receipts](README.md). The duration is wall time for the test command. It does not measure application performance. Full timestamps, exit codes and SHA-256 digests of the private logs are in the archive.

| Suite | Source files | All mapped lines | Added mapped lines |
| --- | ---: | ---: | ---: |
| build | 7 | 148 / 148 | 98 / 98 |
| desktop | 12 | 1,030 / 1,030 | 26 / 26 |
| rust | 129 | 10,386 / 10,386 | 728 / 728 |
| guests | 11 | 1,064 / 1,064 | 1,064 / 1,064 |
| extended | 783 | 62,366 / 62,366 | 3,977 / 3,977 |

The two CLI launchers appear in Web and desktop. Do not sum those rows. The two Rust rows count distinct source lines across the indicated targets. The archive retains per-target and per-instance data.

## w5-build · a92266a6

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wbuild-1.log | <code>pnpm install --frozen-lockfile</code> | 0.515 | 0 |
| wbuild-2.log | <code>pnpm desktop:build</code> | 17.832 | 0 |
| wbuild-3.log | <code>node apps/desktop/archive.mjs</code> | 11.751 | 0 |
| wbuild-4.log | <code>pnpm --filter @wubl/web build</code> | 0.467 | 0 |
| wbuild-5.log | <code>node scripts/build-site.mjs</code> | 0.247 | 0 |
| wbuild-6.log | <code>pnpm check:site</code> | 17.968 | 0 |
| wstatic-1.log | <code>pnpm slop --base feat/rust-port</code> | 10.879 | 0 |
| wstatic-2.log | <code>pnpm slop:test</code> | 0.840 | 0 |
| wstatic-3.log | <code>actionlint .github/workflows/{ci,deploy,desktop,docs,iso-verify,iso,release}.yml</code> | 0.300 | 0 |
| wstatic-4.log | <code>node --test apps/desktop/test/*.test.* tests/coverage/*.test.mjs tests/bench/sweep/*.test.mjs tests/bench/router/*.test.mjs</code> | 11.592 | 0 |
| wstatic-5.log | <code>/usr/bin/python3 -ISB tests/bench/standalone/process-coverage.test.py</code> | 1.057 | 0 |
| wstatic-6.log | <code>node --test --experimental-test-coverage --test-coverage-include=iso/check-bundle.mjs --test-coverage-include=iso/playback.mjs --test-coverage-include=iso/boot-report.mjs --test-coverage-include=apps/desktop/asset-digest.mjs "--test-coverage-include=iso/flow-*.mjs" --test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100 iso/test/*.test.mjs</code> | 5.767 | 0 |
| wstatic-7.log | <code>pnpm exec tsc --noEmit -p apps/studio/tsconfig.json</code> | 3.439 | 0 |
| wstatic-8.log | <code>cargo fmt --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --check</code> | 0.249 | 0 |
| wstatic-9.log | <code>cargo clippy --frozen --target wasm32-unknown-unknown --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --target-dir "$HOME/.worktrees/flow-proof/production/scratch/clippy" -- -D warnings</code> | 0.064 | 0 |
| wbuildcov-1.log | <code>node scripts/coverage/build.mjs --base=feat/rust-port</code> | 5.326 | 0 |
| wbuildcov-2.log | <code>pnpm --filter @wubl/nostr test:coverage</code> | 6.785 | 0 |

## w5-desktop · a92266a6

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wdesk-1.log | <code>node apps/desktop/test/smoke.mjs --web</code> | 6.049 | 0 |
| wdesk-2.log | <code>node apps/desktop/test/smoke.mjs --test-clock --unpacked</code> | 11.994 | 0 |
| wdesk-3.log | <code>node apps/desktop/test/devices.mjs --unpacked</code> | 3.885 | 0 |
| wdesk-4.log | <code>node apps/desktop/test/flow-smoke.mjs --unpacked</code> | 6.543 | 0 |
| wdesk-5.log | <code>node apps/desktop/test/flow-history.mjs --unpacked</code> | 3.776 | 0 |
| wdesk-6.log | <code>node apps/desktop/test/verification-smoke.mjs --unpacked</code> | 0.907 | 0 |
| wdesk-7.log | <code>node apps/desktop/test/relay-smoke.mjs --unpacked</code> | 1.954 | 0 |
| wdesk-8.log | <code>node apps/desktop/archive.mjs --manifest --unpacked</code> | 0.391 | 0 |
| wdesk-9.log | <code>node tests/bench/sweep/native-mixer.mjs --check</code> | 6.007 | 0 |
| wdesk-10.log | <code>pnpm test:rust</code> | 5.623 | 0 |
| wdesk-11.log | <code>TARGET=desktop node tests/e2e/headroom.mjs --unpacked</code> | 12.626 | 0 |
| wdeskcov-1.log | <code>pnpm coverage:web --desktop-only --unpacked --require-full --base=feat/rust-port</code> | 23.678 | 0 |

## w5-rust · a92266a6

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wrustcov-1.log | <code>cargo +nightly-2026-12-18 test --manifest-path tests/coverage/rust-runtime/Cargo.toml --locked --bin scopes</code> | 0.110 | 0 |
| wrustcov-2.log | <code>pnpm coverage:rust --require-full --base=feat/rust-port</code> | 262.057 | 1 |
| wrustcov-3.log | <code>pnpm coverage:guests --base=feat/rust-port</code> | 13.797 | 0 |

## v5-build · 38d48ff0

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wbuild-1.log | <code>pnpm install --frozen-lockfile</code> | 0.531 | 0 |
| wbuild-2.log | <code>pnpm desktop:build</code> | 19.772 | 0 |
| wbuild-3.log | <code>node apps/desktop/archive.mjs</code> | 16.250 | 0 |
| wbuild-4.log | <code>pnpm --filter @wubl/web build</code> | 1.004 | 0 |
| wbuild-5.log | <code>node scripts/build-site.mjs</code> | 0.462 | 0 |
| wbuild-6.log | <code>pnpm check:site</code> | 39.461 | 0 |
| wstatic-1.log | <code>pnpm slop --base feat/rust-port</code> | 17.446 | 0 |
| wstatic-2.log | <code>pnpm slop:test</code> | 0.955 | 0 |
| wstatic-3.log | <code>actionlint .github/workflows/{ci,deploy,desktop,docs,iso-verify,iso,release}.yml</code> | 0.347 | 0 |
| wstatic-4.log | <code>node --test apps/desktop/test/*.test.* tests/coverage/*.test.mjs tests/bench/sweep/*.test.mjs tests/bench/router/*.test.mjs</code> | 11.615 | 0 |
| wstatic-5.log | <code>/usr/bin/python3 -ISB tests/bench/standalone/process-coverage.test.py</code> | 1.113 | 0 |
| wstatic-6.log | <code>node --test --experimental-test-coverage --test-coverage-include=iso/check-bundle.mjs --test-coverage-include=iso/playback.mjs --test-coverage-include=iso/boot-report.mjs --test-coverage-include=apps/desktop/asset-digest.mjs "--test-coverage-include=iso/flow-*.mjs" --test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100 iso/test/*.test.mjs</code> | 6.080 | 0 |
| wstatic-7.log | <code>pnpm exec tsc --noEmit -p apps/studio/tsconfig.json</code> | 4.338 | 0 |
| wstatic-8.log | <code>cargo fmt --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --check</code> | 0.323 | 0 |
| wstatic-9.log | <code>cargo clippy --frozen --target wasm32-unknown-unknown --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --target-dir "$HOME/.worktrees/flow-proof/production/scratch/clippy" -- -D warnings</code> | 0.065 | 0 |
| wbuildcov-1.log | <code>node scripts/coverage/build.mjs --base=feat/rust-port</code> | 5.852 | 0 |
| wbuildcov-2.log | <code>pnpm --filter @wubl/nostr test:coverage</code> | 7.237 | 0 |

## v5-desktop · 38d48ff0

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wdesk-1.log | <code>node apps/desktop/test/smoke.mjs --web</code> | 6.123 | 0 |
| wdesk-2.log | <code>node apps/desktop/test/smoke.mjs --test-clock --unpacked</code> | 13.511 | 0 |
| wdesk-3.log | <code>node apps/desktop/test/devices.mjs --unpacked</code> | 5.096 | 0 |
| wdesk-4.log | <code>node apps/desktop/test/flow-smoke.mjs --unpacked</code> | 7.621 | 0 |
| wdesk-5.log | <code>node apps/desktop/test/flow-history.mjs --unpacked</code> | 5.905 | 0 |
| wdesk-6.log | <code>node apps/desktop/test/verification-smoke.mjs --unpacked</code> | 1.169 | 0 |
| wdesk-7.log | <code>node apps/desktop/test/relay-smoke.mjs --unpacked</code> | 3.037 | 0 |
| wdesk-8.log | <code>node apps/desktop/archive.mjs --manifest --unpacked</code> | 0.515 | 0 |
| wdesk-9.log | <code>node tests/bench/sweep/native-mixer.mjs --check</code> | 9.304 | 0 |
| wdesk-10.log | <code>pnpm test:rust</code> | 4.820 | 0 |
| wdesk-11.log | <code>TARGET=desktop node tests/e2e/headroom.mjs --unpacked</code> | 23.831 | 0 |
| wdeskcov-1.log | <code>pnpm coverage:web --desktop-only --unpacked --require-full --base=feat/rust-port</code> | 32.432 | 0 |

## v5-rust · 38d48ff0

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wrustcov-1.log | <code>cargo +nightly-2026-12-18 test --manifest-path tests/coverage/rust-runtime/Cargo.toml --locked --bin scopes</code> | 0.114 | 0 |
| wrustcov-2.log | <code>pnpm coverage:rust --require-full --base=feat/rust-port</code> | 269.541 | 0 |
| wrustcov-3.log | <code>pnpm coverage:guests --base=feat/rust-port</code> | 13.785 | 0 |

## v5-main · 38d48ff0

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wparity-1.log | <code>pnpm test:parity</code> | 0.341 | 1 |
| wparity-2.log | <code>PARITY_SEEDS=100 node tests/parity/engine.mjs "$TEST_CONTROL"</code> | 0.358 | 1 |
| wparity-3.log | <code>node tests/parity/devices/compare.mjs --reference="$TEST_CONTROL" --rows</code> | 5.772 | 0 |
| wparity-4.log | <code>node --test tests/parity/actions/bindings.test.mjs</code> | 0.115 | 0 |
| wparity-5.log | <code>node tests/parity/actions.mjs --reference="$TEST_CONTROL" --platform=both</code> | 88.376 | 0 |
| wparity-6.log | <code>node tests/parity/upgrade.mjs --reference="$TEST_CONTROL" --platform=both --browser=chromium</code> | 33.197 | 0 |
| wparity-7.log | <code>node tests/parity/upgrade.mjs --reference="$TEST_CONTROL" --platform=web --browser=firefox</code> | 21.440 | 0 |
| wbrowser-1.log | <code>pnpm test:static</code> | 42.021 | 0 |
| wbrowser-2.log | <code>node tests/e2e/worker-start.mjs</code> | 13.832 | 0 |
| wbrowser-3.log | <code>node tests/e2e/song-file-address.mjs</code> | 47.818 | 0 |
| wbrowser-4.log | <code>node tests/e2e/flow-host.mjs</code> | 15.637 | 0 |
| wbrowser-5.log | <code>node tests/e2e/flow-processor.mjs</code> | 11.426 | 0 |
| wbrowser-6.log | <code>node tests/e2e/flow-history.mjs</code> | 23.195 | 0 |
| wbrowser-7.log | <code>node tests/e2e/flow-studio.mjs</code> | 40.168 | 0 |
| wbrowser-8.log | <code>node tests/e2e/flow-studio-freeze-sender.mjs</code> | 1.465 | 0 |
| wbrowser-9.log | <code>node tests/e2e/flow-acid.mjs</code> | 5.515 | 0 |
| wbrowser-10.log | <code>node tests/e2e/flow-authoring.mjs</code> | 21.190 | 0 |
| wbrowser-11.log | <code>node tests/e2e/flow-studio-samples.mjs</code> | 11.603 | 0 |
| wbrowser-12.log | <code>node tests/e2e/headroom.mjs</code> | 11.964 | 0 |
| wunit-1.log | <code>pnpm check</code> | 99.505 | 0 |
| wunit-2.log | <code>pnpm test:flow</code> | 17.814 | 0 |
| wtools-1.log | <code>pnpm test:tooling</code> | 34.361 | 0 |
| wtools-2.log | <code>pnpm --filter @wubl/nostr type-check</code> | 1.506 | 0 |
| wtools-3.log | <code>pnpm --filter @wubl/nostr test:browser</code> | 1.031 | 0 |
| wtools-4.log | <code>pnpm --filter @wubl/nostr test:coverage</code> | 6.464 | 0 |
| wrelease-1.log | <code>pnpm release:check</code> | 4.891 | 1 |

## w6-build · 839b9a04

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wbuild-1.log | <code>pnpm install --frozen-lockfile</code> | 0.433 | 0 |
| wbuild-2.log | <code>pnpm desktop:build</code> | 15.230 | 0 |
| wbuild-3.log | <code>node apps/desktop/archive.mjs</code> | 9.587 | 0 |
| wbuild-4.log | <code>pnpm --filter @wubl/web build</code> | 0.420 | 0 |
| wbuild-5.log | <code>node scripts/build-site.mjs</code> | 0.230 | 0 |
| wbuild-6.log | <code>pnpm check:site</code> | 17.880 | 0 |
| wstatic-1.log | <code>pnpm slop --base feat/rust-port</code> | 10.397 | 0 |
| wstatic-2.log | <code>pnpm slop:test</code> | 0.817 | 0 |
| wstatic-3.log | <code>actionlint .github/workflows/{ci,deploy,desktop,docs,iso-verify,iso,release}.yml</code> | 0.296 | 0 |
| wstatic-4.log | <code>node --test apps/desktop/test/*.test.* tests/coverage/*.test.mjs tests/bench/sweep/*.test.mjs tests/bench/router/*.test.mjs</code> | 11.627 | 0 |
| wstatic-5.log | <code>/usr/bin/python3 -ISB tests/bench/standalone/process-coverage.test.py</code> | 1.101 | 0 |
| wstatic-6.log | <code>node --test --experimental-test-coverage --test-coverage-include=iso/check-bundle.mjs --test-coverage-include=iso/playback.mjs --test-coverage-include=iso/boot-report.mjs --test-coverage-include=apps/desktop/asset-digest.mjs "--test-coverage-include=iso/flow-*.mjs" --test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100 iso/test/*.test.mjs</code> | 5.574 | 0 |
| wstatic-7.log | <code>pnpm exec tsc --noEmit -p apps/studio/tsconfig.json</code> | 3.354 | 0 |
| wstatic-8.log | <code>cargo fmt --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --check</code> | 0.053 | 0 |
| wstatic-9.log | <code>cargo clippy --frozen --target wasm32-unknown-unknown --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --target-dir "$HOME/.worktrees/flow-proof/production/scratch/clippy" -- -D warnings</code> | 0.049 | 0 |
| wbuildcov-1.log | <code>node scripts/coverage/build.mjs --base=feat/rust-port</code> | 5.109 | 0 |
| wbuildcov-2.log | <code>pnpm --filter @wubl/nostr test:coverage</code> | 6.681 | 0 |

## w6-desktop · 839b9a04

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wdesk-1.log | <code>node apps/desktop/test/smoke.mjs --web</code> | 5.820 | 0 |
| wdesk-2.log | <code>node apps/desktop/test/smoke.mjs --test-clock --unpacked</code> | 11.616 | 0 |
| wdesk-3.log | <code>node apps/desktop/test/devices.mjs --unpacked</code> | 3.877 | 0 |
| wdesk-4.log | <code>node apps/desktop/test/flow-smoke.mjs --unpacked</code> | 6.518 | 0 |
| wdesk-5.log | <code>node apps/desktop/test/flow-history.mjs --unpacked</code> | 3.717 | 0 |
| wdesk-6.log | <code>node apps/desktop/test/verification-smoke.mjs --unpacked</code> | 0.864 | 0 |
| wdesk-7.log | <code>node apps/desktop/test/relay-smoke.mjs --unpacked</code> | 1.689 | 0 |
| wdesk-8.log | <code>node apps/desktop/archive.mjs --manifest --unpacked</code> | 0.172 | 0 |
| wdesk-9.log | <code>node tests/bench/sweep/native-mixer.mjs --check</code> | 5.466 | 0 |
| wdesk-10.log | <code>pnpm test:rust</code> | 5.490 | 0 |
| wdesk-11.log | <code>TARGET=desktop node tests/e2e/headroom.mjs --unpacked</code> | 12.471 | 0 |
| wdeskcov-1.log | <code>pnpm coverage:web --desktop-only --unpacked --require-full --base=feat/rust-port</code> | 22.262 | 0 |

## w6-rust · 839b9a04

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wrustcov-1.log | <code>cargo +nightly-2026-12-18 test --manifest-path tests/coverage/rust-runtime/Cargo.toml --locked --bin scopes</code> | 0.109 | 0 |
| wrustcov-2.log | <code>pnpm coverage:rust --require-full --base=feat/rust-port</code> | 232.557 | 1 |
| wrustcov-3.log | <code>pnpm coverage:guests --base=feat/rust-port</code> | 12.714 | 0 |

## w6-main · 839b9a04

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wparity-1.log | <code>pnpm test:parity</code> | 0.470 | 0 |
| wparity-2.log | <code>PARITY_SEEDS=100 node tests/parity/engine.mjs "$TEST_CONTROL"</code> | 0.973 | 0 |
| wparity-3.log | <code>node tests/parity/devices/compare.mjs --reference="$TEST_CONTROL" --rows</code> | 5.717 | 0 |
| wparity-4.log | <code>node --test tests/parity/actions/bindings.test.mjs</code> | 0.114 | 0 |
| wparity-5.log | <code>node tests/parity/actions.mjs --reference="$TEST_CONTROL" --platform=both</code> | 86.142 | 0 |
| wparity-6.log | <code>node tests/parity/upgrade.mjs --reference="$TEST_CONTROL" --platform=both --browser=chromium</code> | 32.573 | 0 |
| wparity-7.log | <code>node tests/parity/upgrade.mjs --reference="$TEST_CONTROL" --platform=web --browser=firefox</code> | 20.267 | 0 |
| wbrowser-1.log | <code>pnpm test:static</code> | 41.830 | 0 |
| wbrowser-2.log | <code>node tests/e2e/worker-start.mjs</code> | 13.488 | 0 |
| wbrowser-3.log | <code>node tests/e2e/song-file-address.mjs</code> | 46.661 | 0 |
| wbrowser-4.log | <code>node tests/e2e/flow-host.mjs</code> | 14.531 | 0 |
| wbrowser-5.log | <code>node tests/e2e/flow-processor.mjs</code> | 11.130 | 0 |
| wbrowser-6.log | <code>node tests/e2e/flow-history.mjs</code> | 22.776 | 0 |
| wbrowser-7.log | <code>node tests/e2e/flow-studio.mjs</code> | 39.232 | 0 |
| wbrowser-8.log | <code>node tests/e2e/flow-studio-freeze-sender.mjs</code> | 1.390 | 0 |
| wbrowser-9.log | <code>node tests/e2e/flow-acid.mjs</code> | 5.123 | 0 |
| wbrowser-10.log | <code>node tests/e2e/flow-authoring.mjs</code> | 20.449 | 0 |
| wbrowser-11.log | <code>node tests/e2e/flow-studio-samples.mjs</code> | 11.008 | 0 |
| wbrowser-12.log | <code>node tests/e2e/headroom.mjs</code> | 11.105 | 0 |
| wunit-1.log | <code>pnpm check</code> | 92.937 | 0 |
| wunit-2.log | <code>pnpm test:flow</code> | 16.792 | 0 |
| wtools-1.log | <code>pnpm test:tooling</code> | 31.882 | 0 |
| wtools-2.log | <code>pnpm --filter @wubl/nostr type-check</code> | 1.350 | 0 |
| wtools-3.log | <code>pnpm --filter @wubl/nostr test:browser</code> | 0.941 | 0 |
| wtools-4.log | <code>pnpm --filter @wubl/nostr test:coverage</code> | 6.088 | 0 |
| wrelease-1.log | <code>pnpm release:check</code> | 19.199 | 0 |

## w7-build · 480db1fc

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wbuild-1.log | <code>pnpm install --frozen-lockfile</code> | 0.454 | 0 |
| wbuild-2.log | <code>pnpm desktop:build</code> | 13.512 | 0 |
| wbuild-3.log | <code>node apps/desktop/archive.mjs</code> | 9.340 | 0 |
| wbuild-4.log | <code>pnpm --filter @wubl/web build</code> | 0.406 | 0 |
| wbuild-5.log | <code>node scripts/build-site.mjs</code> | 0.186 | 0 |
| wbuild-6.log | <code>pnpm check:site</code> | 17.822 | 0 |
| wstatic-1.log | <code>pnpm slop --base feat/rust-port</code> | 10.600 | 0 |
| wstatic-2.log | <code>pnpm slop:test</code> | 0.918 | 0 |
| wstatic-3.log | <code>actionlint .github/workflows/{ci,deploy,desktop,docs,iso-verify,iso,release}.yml</code> | 0.309 | 0 |
| wstatic-4.log | <code>node --test apps/desktop/test/*.test.* tests/coverage/*.test.mjs tests/bench/sweep/*.test.mjs tests/bench/router/*.test.mjs</code> | 11.590 | 0 |
| wstatic-5.log | <code>/usr/bin/python3 -ISB tests/bench/standalone/process-coverage.test.py</code> | 1.139 | 0 |
| wstatic-6.log | <code>node --test --experimental-test-coverage --test-coverage-include=iso/check-bundle.mjs --test-coverage-include=iso/playback.mjs --test-coverage-include=iso/boot-report.mjs --test-coverage-include=apps/desktop/asset-digest.mjs "--test-coverage-include=iso/flow-*.mjs" --test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100 iso/test/*.test.mjs</code> | 5.823 | 0 |
| wstatic-7.log | <code>pnpm exec tsc --noEmit -p apps/studio/tsconfig.json</code> | 3.378 | 0 |
| wstatic-8.log | <code>cargo fmt --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --check</code> | 0.051 | 0 |
| wstatic-9.log | <code>cargo clippy --frozen --target wasm32-unknown-unknown --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --target-dir "$HOME/.worktrees/flow-proof/production/scratch/clippy" -- -D warnings</code> | 0.046 | 0 |
| wbuildcov-1.log | <code>node scripts/coverage/build.mjs --base=feat/rust-port</code> | 5.318 | 0 |
| wbuildcov-2.log | <code>pnpm --filter @wubl/nostr test:coverage</code> | 6.683 | 0 |

## w7-rust · 480db1fc

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wrustcov-1.log | <code>cargo +nightly-2026-12-18 test --manifest-path tests/coverage/rust-runtime/Cargo.toml --locked --bin scopes</code> | 0.100 | 0 |
| wrustcov-2.log | <code>pnpm coverage:rust --require-full --base=feat/rust-port</code> | 229.576 | 1 |
| wrustcov-3.log | <code>pnpm coverage:guests --base=feat/rust-port</code> | 12.348 | 0 |

## w8-build · acd831bf

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wbuild-1.log | <code>pnpm install --frozen-lockfile</code> | 0.425 | 0 |
| wbuild-2.log | <code>pnpm desktop:build</code> | 13.838 | 0 |
| wbuild-3.log | <code>node apps/desktop/archive.mjs</code> | 12.906 | 0 |
| wbuild-4.log | <code>pnpm --filter @wubl/web build</code> | 0.415 | 0 |
| wbuild-5.log | <code>node scripts/build-site.mjs</code> | 0.150 | 0 |
| wbuild-6.log | <code>pnpm check:site</code> | 17.878 | 0 |
| wstatic-1.log | <code>pnpm slop --base feat/rust-port</code> | 9.983 | 0 |
| wstatic-2.log | <code>pnpm slop:test</code> | 0.739 | 0 |
| wstatic-3.log | <code>actionlint .github/workflows/{ci,deploy,desktop,docs,iso-verify,iso,release}.yml</code> | 0.291 | 0 |
| wstatic-4.log | <code>node --test apps/desktop/test/*.test.* tests/coverage/*.test.mjs tests/bench/sweep/*.test.mjs tests/bench/router/*.test.mjs</code> | 12.262 | 0 |
| wstatic-5.log | <code>/usr/bin/python3 -ISB tests/bench/standalone/process-coverage.test.py</code> | 1.010 | 0 |
| wstatic-6.log | <code>node --test --experimental-test-coverage --test-coverage-include=iso/check-bundle.mjs --test-coverage-include=iso/playback.mjs --test-coverage-include=iso/boot-report.mjs --test-coverage-include=apps/desktop/asset-digest.mjs "--test-coverage-include=iso/flow-*.mjs" --test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100 iso/test/*.test.mjs</code> | 8.554 | 0 |
| wstatic-7.log | <code>pnpm exec tsc --noEmit -p apps/studio/tsconfig.json</code> | 3.178 | 0 |
| wstatic-8.log | <code>cargo fmt --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --check</code> | 0.049 | 0 |
| wstatic-9.log | <code>cargo clippy --frozen --target wasm32-unknown-unknown --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --target-dir "$HOME/.worktrees/flow-proof/production/scratch/clippy" -- -D warnings</code> | 0.045 | 0 |
| wbuildcov-1.log | <code>node scripts/coverage/build.mjs --base=feat/rust-port</code> | 4.997 | 0 |
| wbuildcov-2.log | <code>pnpm --filter @wubl/nostr test:coverage</code> | 6.409 | 0 |

## w8-desktop · acd831bf

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wdesk-1.log | <code>node apps/desktop/test/smoke.mjs --web</code> | 5.809 | 0 |
| wdesk-2.log | <code>node apps/desktop/test/smoke.mjs --test-clock --unpacked</code> | 11.419 | 0 |
| wdesk-3.log | <code>node apps/desktop/test/devices.mjs --unpacked</code> | 3.790 | 0 |
| wdesk-4.log | <code>node apps/desktop/test/flow-smoke.mjs --unpacked</code> | 6.444 | 0 |
| wdesk-5.log | <code>node apps/desktop/test/flow-history.mjs --unpacked</code> | 3.638 | 0 |
| wdesk-6.log | <code>node apps/desktop/test/verification-smoke.mjs --unpacked</code> | 0.804 | 0 |
| wdesk-7.log | <code>node apps/desktop/test/relay-smoke.mjs --unpacked</code> | 1.793 | 0 |
| wdesk-8.log | <code>node apps/desktop/archive.mjs --manifest --unpacked</code> | 0.168 | 0 |
| wdesk-9.log | <code>node tests/bench/sweep/native-mixer.mjs --check</code> | 5.396 | 0 |
| wdesk-10.log | <code>pnpm test:rust</code> | 5.685 | 0 |
| wdesk-11.log | <code>TARGET=desktop node tests/e2e/headroom.mjs --unpacked</code> | 12.569 | 0 |
| wdeskcov-1.log | <code>pnpm coverage:web --desktop-only --unpacked --require-full --base=feat/rust-port</code> | 22.398 | 0 |

## w8-rust · acd831bf

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wrustcov-1.log | <code>cargo +nightly-2026-12-18 test --manifest-path tests/coverage/rust-runtime/Cargo.toml --locked --bin scopes</code> | 0.044 | 0 |
| wrustcov-2.log | <code>pnpm coverage:rust --require-full --base=feat/rust-port</code> | 221.900 | 0 |
| wrustcov-3.log | <code>pnpm coverage:guests --base=feat/rust-port</code> | 11.260 | 0 |

## w8-main · acd831bf

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wparity-1.log | <code>pnpm test:parity</code> | 0.381 | 0 |
| wparity-2.log | <code>PARITY_SEEDS=100 node tests/parity/engine.mjs "$TEST_CONTROL"</code> | 0.867 | 0 |
| wparity-3.log | <code>node tests/parity/devices/compare.mjs --reference="$TEST_CONTROL" --rows</code> | 5.697 | 0 |
| wparity-4.log | <code>node --test tests/parity/actions/bindings.test.mjs</code> | 0.109 | 0 |
| wparity-5.log | <code>node tests/parity/actions.mjs --reference="$TEST_CONTROL" --platform=both</code> | 85.785 | 0 |
| wparity-6.log | <code>node tests/parity/upgrade.mjs --reference="$TEST_CONTROL" --platform=both --browser=chromium</code> | 32.566 | 0 |
| wparity-7.log | <code>node tests/parity/upgrade.mjs --reference="$TEST_CONTROL" --platform=web --browser=firefox</code> | 20.240 | 0 |
| wbrowser-1.log | <code>pnpm test:static</code> | 41.111 | 0 |
| wbrowser-2.log | <code>node tests/e2e/worker-start.mjs</code> | 13.745 | 0 |
| wbrowser-3.log | <code>node tests/e2e/song-file-address.mjs</code> | 46.425 | 0 |
| wbrowser-4.log | <code>node tests/e2e/flow-host.mjs</code> | 13.968 | 0 |
| wbrowser-5.log | <code>node tests/e2e/flow-processor.mjs</code> | 10.912 | 0 |
| wbrowser-6.log | <code>node tests/e2e/flow-history.mjs</code> | 22.299 | 0 |
| wbrowser-7.log | <code>node tests/e2e/flow-studio.mjs</code> | 39.107 | 0 |
| wbrowser-8.log | <code>node tests/e2e/flow-studio-freeze-sender.mjs</code> | 1.424 | 0 |
| wbrowser-9.log | <code>node tests/e2e/flow-acid.mjs</code> | 5.219 | 0 |
| wbrowser-10.log | <code>node tests/e2e/flow-authoring.mjs</code> | 20.373 | 0 |
| wbrowser-11.log | <code>node tests/e2e/flow-studio-samples.mjs</code> | 11.162 | 0 |
| wbrowser-12.log | <code>node tests/e2e/headroom.mjs</code> | 10.970 | 0 |
| wunit-1.log | <code>pnpm check</code> | 90.803 | 0 |
| wunit-2.log | <code>pnpm test:flow</code> | 16.671 | 0 |
| wtools-1.log | <code>pnpm test:tooling</code> | 31.710 | 0 |
| wtools-2.log | <code>pnpm --filter @wubl/nostr type-check</code> | 1.352 | 0 |
| wtools-3.log | <code>pnpm --filter @wubl/nostr test:browser</code> | 0.936 | 0 |
| wtools-4.log | <code>pnpm --filter @wubl/nostr test:coverage</code> | 6.162 | 0 |
| wrelease-1.log | <code>pnpm release:check</code> | 17.895 | 0 |

## w8-full · acd831bf

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wwebcov-1.log | <code>pnpm coverage:web --extended-journeys --require-full --base=feat/rust-port</code> | 2028.451 | 0 |
| wevidence-1.log | <code>pnpm coverage:evidence</code> | 5.482 | 0 |

## w8_faults · acd831bf

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| faults-1.log | <code>CHANNEL=chromium node tests/e2e/headroom.mjs</code> | 12.311 | 0 |
| faults-2.log | <code>CHANNEL=chromium DIST="$PWD/apps/studio/dist" TARGET=web MODE=sink FAULT=held TRIALS=1 PROBES=12 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/web-held.jsonl" node tests/bench/sweep/sink.mjs</code> | 18.515 | 0 |
| faults-3.log | <code>CHANNEL=chromium DIST="$PWD/apps/studio/dist" TARGET=web MODE=sink FAULT=held TRIALS=1 PROBES=12 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/flow-web-held.jsonl" node "$FLOW_RECOVERY_RUNNER"</code> | 18.512 | 0 |
| faults-4.log | <code>WUBL_BENCH_DIR="$WUBL_BUNDLE" DIST="$PWD/apps/studio/dist" TARGET=desktop MODE=sink FAULT=held TRIALS=1 PROBES=12 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/desktop-held.jsonl" node tests/bench/sweep/sink.mjs</code> | 18.744 | 0 |
| faults-5.log | <code>WUBL_BENCH_DIR="$WUBL_BUNDLE" DIST="$PWD/apps/studio/dist" TARGET=desktop MODE=sink FAULT=held TRIALS=1 PROBES=12 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/flow-desktop-held.jsonl" node "$FLOW_RECOVERY_RUNNER"</code> | 18.736 | 0 |
| faults-6.log | <code>CHANNEL=chromium DIST="$PWD/apps/studio/dist" TARGET=web MODE=sink FAULT=on TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/web-on.jsonl" node tests/bench/sweep/sink.mjs</code> | 10.716 | 0 |
| faults-7.log | <code>CHANNEL=chromium DIST="$PWD/apps/studio/dist" TARGET=web MODE=sink FAULT=on TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/flow-web-on.jsonl" node "$FLOW_RECOVERY_RUNNER"</code> | 10.675 | 0 |
| faults-8.log | <code>WUBL_BENCH_DIR="$WUBL_BUNDLE" DIST="$PWD/apps/studio/dist" TARGET=desktop MODE=sink FAULT=on TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/desktop-on.jsonl" node tests/bench/sweep/sink.mjs</code> | 10.894 | 0 |
| faults-9.log | <code>WUBL_BENCH_DIR="$WUBL_BUNDLE" DIST="$PWD/apps/studio/dist" TARGET=desktop MODE=sink FAULT=on TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/flow-desktop-on.jsonl" node "$FLOW_RECOVERY_RUNNER"</code> | 10.872 | 0 |
| faults-10.log | <code>CHANNEL=chromium DIST="$PWD/apps/studio/dist" TARGET=web MODE=sink FAULT=off TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/web-off.jsonl" node tests/bench/sweep/sink.mjs</code> | 11.048 | 0 |
| faults-11.log | <code>CHANNEL=chromium DIST="$PWD/apps/studio/dist" TARGET=web MODE=sink FAULT=off TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/flow-web-off.jsonl" node "$FLOW_RECOVERY_RUNNER"</code> | 10.953 | 0 |
| faults-12.log | <code>WUBL_BENCH_DIR="$WUBL_BUNDLE" DIST="$PWD/apps/studio/dist" TARGET=desktop MODE=sink FAULT=off TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/desktop-off.jsonl" node tests/bench/sweep/sink.mjs</code> | 11.187 | 0 |
| faults-13.log | <code>WUBL_BENCH_DIR="$WUBL_BUNDLE" DIST="$PWD/apps/studio/dist" TARGET=desktop MODE=sink FAULT=off TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/flow-desktop-off.jsonl" node "$FLOW_RECOVERY_RUNNER"</code> | 11.208 | 0 |
