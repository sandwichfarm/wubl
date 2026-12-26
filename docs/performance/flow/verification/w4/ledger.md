# Local verification ledger

Each command ran against the source inventory in the [receipts](README.md). The duration is wall time for the test command. It does not measure application performance. Full timestamps, exit codes and SHA-256 digests of the private logs are in the archive.

| Suite | Source files | All mapped lines | Added mapped lines |
| --- | ---: | ---: | ---: |
| build | 7 | 148 / 148 | 98 / 98 |
| desktop | 12 | 1,030 / 1,030 | 26 / 26 |
| rust | 125 | 10,126 / 10,126 | 330 / 330 |
| guests | 11 | 1,064 / 1,064 | 1,064 / 1,064 |
| extended | 781 | 62,257 / 62,257 | 3,821 / 3,821 |

The two CLI launchers appear in Web and desktop. Do not sum those rows. The two Rust rows count distinct source lines across the indicated targets. The archive retains per-target and per-instance data.

## f1 · f40b3873

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| flowcore-1.log | <code>pnpm install --frozen-lockfile</code> | 0.358 | 0 |
| flowcore-2.log | <code>cargo fmt --all --check</code> | 0.242 | 0 |
| flowcore-3.log | <code>cargo clippy --workspace --locked --all-targets -- -D warnings</code> | 0.196 | 0 |
| flowcore-4.log | <code>cargo test --workspace --locked</code> | 5.285 | 0 |
| flowcore-5.log | <code>cargo doc --workspace --locked --no-deps</code> | 0.145 | 0 |
| flowcore-6.log | <code>pnpm build</code> | 2.511 | 0 |
| flowcore-7.log | <code>cargo run --locked -p flow-meter --bin flow-validate -- target/wasm32-unknown-unknown/release/flow_histogram.wasm</code> | 1.847 | 0 |
| flowcore-8.log | <code>pnpm pack:browser</code> | 1.917 | 0 |
| flowcore-9.log | <code>pnpm test</code> | 1.052 | 0 |
| flowcore-10.log | <code>pnpm docs:build</code> | 2.997 | 0 |
| flowweb-1.log | <code>pnpm test:browser</code> | 61.793 | 0 |
| flowweb-2.log | <code>node web/browser/wasm-webkit-probe.mjs</code> | 0.708 | 0 |
| flowweb-3.log | <code>pnpm docs:test</code> | 27.077 | 0 |
| flowcov-1.log | <code>pnpm coverage --with-site</code> | 86.611 | 0 |

## f2 · a77880bc

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| flowcore-1.log | <code>pnpm install --frozen-lockfile</code> | 0.369 | 0 |
| flowcore-2.log | <code>cargo fmt --all --check</code> | 0.100 | 0 |
| flowcore-3.log | <code>cargo clippy --workspace --locked --all-targets -- -D warnings</code> | 0.173 | 0 |
| flowcore-4.log | <code>cargo test --workspace --locked</code> | 3.474 | 0 |
| flowcore-5.log | <code>cargo doc --workspace --locked --no-deps</code> | 0.044 | 0 |
| flowcore-6.log | <code>pnpm build</code> | 2.003 | 0 |
| flowcore-7.log | <code>cargo run --locked -p flow-meter --bin flow-validate -- target/wasm32-unknown-unknown/release/flow_histogram.wasm</code> | 0.664 | 0 |
| flowcore-8.log | <code>pnpm pack:browser</code> | 1.877 | 0 |
| flowcore-9.log | <code>pnpm test</code> | 1.077 | 0 |
| flowcore-10.log | <code>pnpm docs:build</code> | 3.167 | 0 |
| flowweb-1.log | <code>pnpm test:browser</code> | 62.632 | 0 |
| flowweb-2.log | <code>node web/browser/wasm-webkit-probe.mjs</code> | 0.688 | 0 |
| flowweb-3.log | <code>pnpm docs:test</code> | 27.415 | 0 |
| flowcov-1.log | <code>pnpm coverage --with-site</code> | 84.396 | 0 |

## w3-release · 81748594

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wstatic-1.log | <code>pnpm slop --base feat/rust-port</code> | 10.194 | 0 |
| wstatic-2.log | <code>pnpm slop:test</code> | 0.792 | 0 |
| wstatic-3.log | <code>actionlint .github/workflows/{ci,deploy,desktop,docs,iso-verify,iso,release}.yml</code> | 0.177 | 0 |
| wstatic-4.log | <code>node --test apps/desktop/test/*.test.* tests/coverage/*.test.mjs tests/bench/sweep/*.test.mjs tests/bench/router/*.test.mjs</code> | 10.884 | 0 |
| wstatic-5.log | <code>/usr/bin/python3 -ISB tests/bench/standalone/process-coverage.test.py</code> | 0.988 | 0 |
| wstatic-6.log | <code>node --test --experimental-test-coverage --test-coverage-include=iso/check-bundle.mjs --test-coverage-include=iso/playback.mjs --test-coverage-include=iso/boot-report.mjs --test-coverage-include=apps/desktop/asset-digest.mjs "--test-coverage-include=iso/flow-*.mjs" --test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100 iso/test/*.test.mjs</code> | 5.709 | 0 |
| wstatic-7.log | <code>pnpm exec tsc --noEmit -p apps/studio/tsconfig.json</code> | 3.283 | 0 |
| wstatic-8.log | <code>cargo fmt --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --check</code> | 0.070 | 0 |
| wstatic-9.log | <code>cargo clippy --frozen --target wasm32-unknown-unknown --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --target-dir "$HOME/.worktrees/flow-proof/production/scratch/clippy" -- -D warnings</code> | 0.060 | 0 |
| wunit-1.log | <code>pnpm check</code> | 98.107 | 0 |
| wunit-2.log | <code>pnpm test:flow</code> | 17.416 | 0 |
| wtools-1.log | <code>pnpm test:tooling</code> | 32.989 | 0 |
| wtools-2.log | <code>pnpm --filter @wubl/nostr type-check</code> | 1.436 | 0 |
| wtools-3.log | <code>pnpm --filter @wubl/nostr test:browser</code> | 0.999 | 0 |
| wtools-4.log | <code>pnpm --filter @wubl/nostr test:coverage</code> | 6.265 | 0 |
| wbuild-1.log | <code>pnpm install --frozen-lockfile</code> | 0.421 | 0 |
| wbuild-2.log | <code>pnpm desktop:build</code> | 10.074 | 0 |
| wbuild-3.log | <code>node apps/desktop/archive.mjs</code> | 9.051 | 0 |
| wbuild-4.log | <code>pnpm --filter @wubl/web build</code> | 0.436 | 0 |
| wbuild-5.log | <code>node scripts/build-site.mjs</code> | 0.130 | 0 |
| wbuild-6.log | <code>pnpm check:site</code> | 17.937 | 0 |
| wrelease-1.log | <code>pnpm release:check</code> | 18.995 | 0 |
| wdesk-1.log | <code>node apps/desktop/test/smoke.mjs --web</code> | 5.942 | 0 |
| wdesk-2.log | <code>node apps/desktop/test/smoke.mjs --test-clock --unpacked</code> | 11.588 | 0 |
| wdesk-3.log | <code>node apps/desktop/test/devices.mjs --unpacked</code> | 3.863 | 0 |
| wdesk-4.log | <code>node apps/desktop/test/flow-smoke.mjs --unpacked</code> | 6.482 | 0 |
| wdesk-5.log | <code>node apps/desktop/test/flow-history.mjs --unpacked</code> | 3.742 | 0 |
| wdesk-6.log | <code>node apps/desktop/test/verification-smoke.mjs --unpacked</code> | 0.913 | 0 |
| wdesk-7.log | <code>node apps/desktop/test/relay-smoke.mjs --unpacked</code> | 2.153 | 0 |
| wdesk-8.log | <code>node apps/desktop/archive.mjs --manifest --unpacked</code> | 0.316 | 0 |
| wdesk-9.log | <code>node tests/bench/sweep/native-mixer.mjs --check</code> | 6.802 | 0 |
| wdesk-10.log | <code>pnpm test:rust</code> | 2.946 | 0 |
| wdesk-11.log | <code>TARGET=desktop node tests/e2e/headroom.mjs --unpacked</code> | 12.662 | 0 |

## w3-main · 81748594

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wparity-1.log | <code>pnpm test:parity</code> | 0.422 | 0 |
| wparity-2.log | <code>PARITY_SEEDS=100 node tests/parity/engine.mjs "$TEST_CONTROL"</code> | 0.897 | 0 |
| wparity-3.log | <code>node tests/parity/devices/compare.mjs --reference="$TEST_CONTROL" --rows</code> | 5.725 | 0 |
| wparity-4.log | <code>node --test tests/parity/actions/bindings.test.mjs</code> | 0.112 | 0 |
| wparity-5.log | <code>node tests/parity/actions.mjs --reference="$TEST_CONTROL" --platform=both</code> | 86.304 | 0 |
| wparity-6.log | <code>node tests/parity/upgrade.mjs --reference="$TEST_CONTROL" --platform=both --browser=chromium</code> | 32.924 | 0 |
| wparity-7.log | <code>node tests/parity/upgrade.mjs --reference="$TEST_CONTROL" --platform=web --browser=firefox</code> | 20.583 | 0 |
| wbrowser-1.log | <code>pnpm test:static</code> | 42.983 | 0 |
| wbrowser-2.log | <code>node tests/e2e/worker-start.mjs</code> | 13.912 | 0 |
| wbrowser-3.log | <code>node tests/e2e/song-file-address.mjs</code> | 48.236 | 0 |
| wbrowser-4.log | <code>node tests/e2e/flow-host.mjs</code> | 15.664 | 0 |
| wbrowser-5.log | <code>node tests/e2e/flow-processor.mjs</code> | 11.443 | 0 |
| wbrowser-6.log | <code>node tests/e2e/flow-history.mjs</code> | 23.278 | 0 |
| wbrowser-7.log | <code>node tests/e2e/flow-studio.mjs</code> | 39.771 | 0 |
| wbrowser-8.log | <code>node tests/e2e/flow-studio-freeze-sender.mjs</code> | 1.394 | 0 |
| wbrowser-9.log | <code>node tests/e2e/flow-acid.mjs</code> | 5.274 | 0 |
| wbrowser-10.log | <code>node tests/e2e/flow-authoring.mjs</code> | 20.969 | 0 |
| wbrowser-11.log | <code>node tests/e2e/flow-studio-samples.mjs</code> | 11.398 | 0 |
| wbrowser-12.log | <code>node tests/e2e/headroom.mjs</code> | 12.512 | 0 |
| wbuildcov-1.log | <code>node scripts/coverage/build.mjs --base=feat/rust-port</code> | 5.756 | 0 |
| wbuildcov-2.log | <code>pnpm --filter @wubl/nostr test:coverage</code> | 6.941 | 0 |
| wdeskcov-1.log | <code>pnpm coverage:web --desktop-only --unpacked --require-full --base=feat/rust-port</code> | 23.607 | 0 |
| wrustcov-1.log | <code>cargo +nightly-2026-12-18 test --manifest-path tests/coverage/rust-runtime/Cargo.toml --locked --bin scopes</code> | 0.796 | 0 |
| wrustcov-2.log | <code>pnpm coverage:rust --require-full --base=feat/rust-port</code> | 259.153 | 0 |
| wrustcov-3.log | <code>pnpm coverage:guests --base=feat/rust-port</code> | 12.253 | 0 |
| wwebcov-1.log | <code>pnpm coverage:web --extended-journeys --require-full --base=feat/rust-port</code> | 686.077 | -15 |
| wevidence-1.log | <code>pnpm coverage:evidence</code> | 0.883 | 1 |

## w3-full · 81748594

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wwebcov-1.log | <code>pnpm coverage:web --extended-journeys --require-full --base=feat/rust-port</code> | 1790.297 | 1 |
| wevidence-1.log | <code>pnpm coverage:evidence</code> | 0.909 | 1 |

## q1-static · 300c27ef

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| qstatic-1.log | <code>git diff --check 81748594 HEAD</code> | 0.017 | 0 |
| qstatic-2.log | <code>node --test tests/coverage/*.test.mjs</code> | 0.993 | 0 |
| qstatic-3.log | <code>pnpm slop --base feat/rust-port</code> | 10.708 | 0 |

## w4-build · 3b59dea8

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wbuild-1.log | <code>pnpm install --frozen-lockfile</code> | 0.499 | 0 |
| wbuild-2.log | <code>pnpm desktop:build</code> | 12.165 | 0 |
| wbuild-3.log | <code>node apps/desktop/archive.mjs</code> | 9.652 | 0 |
| wbuild-4.log | <code>pnpm --filter @wubl/web build</code> | 0.415 | 0 |
| wbuild-5.log | <code>node scripts/build-site.mjs</code> | 0.133 | 0 |
| wbuild-6.log | <code>pnpm check:site</code> | 17.914 | 0 |
| wstatic-1.log | <code>pnpm slop --base feat/rust-port</code> | 12.630 | 0 |
| wstatic-2.log | <code>pnpm slop:test</code> | 1.049 | 0 |
| wstatic-3.log | <code>actionlint .github/workflows/{ci,deploy,desktop,docs,iso-verify,iso,release}.yml</code> | 0.314 | 0 |
| wstatic-4.log | <code>node --test apps/desktop/test/*.test.* tests/coverage/*.test.mjs tests/bench/sweep/*.test.mjs tests/bench/router/*.test.mjs</code> | 11.617 | 0 |
| wstatic-5.log | <code>/usr/bin/python3 -ISB tests/bench/standalone/process-coverage.test.py</code> | 1.448 | 0 |
| wstatic-6.log | <code>node --test --experimental-test-coverage --test-coverage-include=iso/check-bundle.mjs --test-coverage-include=iso/playback.mjs --test-coverage-include=iso/boot-report.mjs --test-coverage-include=apps/desktop/asset-digest.mjs "--test-coverage-include=iso/flow-*.mjs" --test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100 iso/test/*.test.mjs</code> | 8.789 | 0 |
| wstatic-7.log | <code>pnpm exec tsc --noEmit -p apps/studio/tsconfig.json</code> | 3.476 | 0 |
| wstatic-8.log | <code>cargo fmt --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --check</code> | 0.099 | 0 |
| wstatic-9.log | <code>cargo clippy --frozen --target wasm32-unknown-unknown --manifest-path tests/e2e/fixtures/sample-proof/Cargo.toml --target-dir "$HOME/.worktrees/flow-proof/production/scratch/clippy" -- -D warnings</code> | 0.054 | 0 |
| wbuildcov-1.log | <code>node scripts/coverage/build.mjs --base=feat/rust-port</code> | 5.691 | 0 |
| wbuildcov-2.log | <code>pnpm --filter @wubl/nostr test:coverage</code> | 7.111 | 0 |

## w4-desktop · 3b59dea8

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wdesk-1.log | <code>node apps/desktop/test/smoke.mjs --web</code> | 5.928 | 0 |
| wdesk-2.log | <code>node apps/desktop/test/smoke.mjs --test-clock --unpacked</code> | 11.993 | 0 |
| wdesk-3.log | <code>node apps/desktop/test/devices.mjs --unpacked</code> | 3.982 | 0 |
| wdesk-4.log | <code>node apps/desktop/test/flow-smoke.mjs --unpacked</code> | 6.571 | 0 |
| wdesk-5.log | <code>node apps/desktop/test/flow-history.mjs --unpacked</code> | 3.839 | 0 |
| wdesk-6.log | <code>node apps/desktop/test/verification-smoke.mjs --unpacked</code> | 0.913 | 0 |
| wdesk-7.log | <code>node apps/desktop/test/relay-smoke.mjs --unpacked</code> | 1.860 | 0 |
| wdesk-8.log | <code>node apps/desktop/archive.mjs --manifest --unpacked</code> | 0.314 | 0 |
| wdesk-9.log | <code>node tests/bench/sweep/native-mixer.mjs --check</code> | 6.262 | 0 |
| wdesk-10.log | <code>pnpm test:rust</code> | 3.411 | 0 |
| wdesk-11.log | <code>TARGET=desktop node tests/e2e/headroom.mjs --unpacked</code> | 12.773 | 0 |
| wdeskcov-1.log | <code>pnpm coverage:web --desktop-only --unpacked --require-full --base=feat/rust-port</code> | 22.625 | 0 |

## w4-main · 3b59dea8

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wparity-1.log | <code>pnpm test:parity</code> | 0.450 | 0 |
| wparity-2.log | <code>PARITY_SEEDS=100 node tests/parity/engine.mjs "$TEST_CONTROL"</code> | 0.937 | 0 |
| wparity-3.log | <code>node tests/parity/devices/compare.mjs --reference="$TEST_CONTROL" --rows</code> | 5.742 | 0 |
| wparity-4.log | <code>node --test tests/parity/actions/bindings.test.mjs</code> | 0.114 | 0 |
| wparity-5.log | <code>node tests/parity/actions.mjs --reference="$TEST_CONTROL" --platform=both</code> | 87.301 | 0 |
| wparity-6.log | <code>node tests/parity/upgrade.mjs --reference="$TEST_CONTROL" --platform=both --browser=chromium</code> | 32.994 | 0 |
| wparity-7.log | <code>node tests/parity/upgrade.mjs --reference="$TEST_CONTROL" --platform=web --browser=firefox</code> | 21.169 | 0 |
| wbrowser-1.log | <code>pnpm test:static</code> | 43.608 | 0 |
| wbrowser-2.log | <code>node tests/e2e/worker-start.mjs</code> | 13.721 | 0 |
| wbrowser-3.log | <code>node tests/e2e/song-file-address.mjs</code> | 48.690 | 0 |
| wbrowser-4.log | <code>node tests/e2e/flow-host.mjs</code> | 15.435 | 0 |
| wbrowser-5.log | <code>node tests/e2e/flow-processor.mjs</code> | 11.554 | 0 |
| wbrowser-6.log | <code>node tests/e2e/flow-history.mjs</code> | 23.357 | 0 |
| wbrowser-7.log | <code>node tests/e2e/flow-studio.mjs</code> | 40.969 | 0 |
| wbrowser-8.log | <code>node tests/e2e/flow-studio-freeze-sender.mjs</code> | 1.504 | 0 |
| wbrowser-9.log | <code>node tests/e2e/flow-acid.mjs</code> | 5.432 | 0 |
| wbrowser-10.log | <code>node tests/e2e/flow-authoring.mjs</code> | 22.565 | 0 |
| wbrowser-11.log | <code>node tests/e2e/flow-studio-samples.mjs</code> | 12.557 | 0 |
| wbrowser-12.log | <code>node tests/e2e/headroom.mjs</code> | 12.714 | 0 |
| wunit-1.log | <code>pnpm check</code> | 108.167 | 0 |
| wunit-2.log | <code>pnpm test:flow</code> | 18.078 | 0 |
| wtools-1.log | <code>pnpm test:tooling</code> | 34.096 | 0 |
| wtools-2.log | <code>pnpm --filter @wubl/nostr type-check</code> | 1.606 | 0 |
| wtools-3.log | <code>pnpm --filter @wubl/nostr test:browser</code> | 1.006 | 0 |
| wtools-4.log | <code>pnpm --filter @wubl/nostr test:coverage</code> | 6.899 | 0 |
| wrelease-1.log | <code>pnpm release:check</code> | 18.941 | 0 |

## w4_faults · 3b59dea8

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| faults-1.log | <code>CHANNEL=chromium node tests/e2e/headroom.mjs</code> | 12.251 | 0 |
| faults-2.log | <code>CHANNEL=chromium DIST="$PWD/apps/studio/dist" TARGET=web MODE=sink FAULT=held TRIALS=1 PROBES=12 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/web-held.jsonl" node tests/bench/sweep/sink.mjs</code> | 18.359 | 0 |
| faults-3.log | <code>CHANNEL=chromium DIST="$PWD/apps/studio/dist" TARGET=web MODE=sink FAULT=held TRIALS=1 PROBES=12 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/flow-web-held.jsonl" node "$FLOW_RECOVERY_RUNNER"</code> | 18.594 | 0 |
| faults-4.log | <code>WUBL_BENCH_DIR="$WUBL_BUNDLE" DIST="$PWD/apps/studio/dist" TARGET=desktop MODE=sink FAULT=held TRIALS=1 PROBES=12 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/desktop-held.jsonl" node tests/bench/sweep/sink.mjs</code> | 19.364 | 0 |
| faults-5.log | <code>WUBL_BENCH_DIR="$WUBL_BUNDLE" DIST="$PWD/apps/studio/dist" TARGET=desktop MODE=sink FAULT=held TRIALS=1 PROBES=12 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/flow-desktop-held.jsonl" node "$FLOW_RECOVERY_RUNNER"</code> | 18.874 | 0 |
| faults-6.log | <code>CHANNEL=chromium DIST="$PWD/apps/studio/dist" TARGET=web MODE=sink FAULT=on TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/web-on.jsonl" node tests/bench/sweep/sink.mjs</code> | 10.757 | 0 |
| faults-7.log | <code>CHANNEL=chromium DIST="$PWD/apps/studio/dist" TARGET=web MODE=sink FAULT=on TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/flow-web-on.jsonl" node "$FLOW_RECOVERY_RUNNER"</code> | 10.575 | 0 |
| faults-8.log | <code>WUBL_BENCH_DIR="$WUBL_BUNDLE" DIST="$PWD/apps/studio/dist" TARGET=desktop MODE=sink FAULT=on TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/desktop-on.jsonl" node tests/bench/sweep/sink.mjs</code> | 10.941 | 0 |
| faults-9.log | <code>WUBL_BENCH_DIR="$WUBL_BUNDLE" DIST="$PWD/apps/studio/dist" TARGET=desktop MODE=sink FAULT=on TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/flow-desktop-on.jsonl" node "$FLOW_RECOVERY_RUNNER"</code> | 10.890 | 0 |
| faults-10.log | <code>CHANNEL=chromium DIST="$PWD/apps/studio/dist" TARGET=web MODE=sink FAULT=off TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/web-off.jsonl" node tests/bench/sweep/sink.mjs</code> | 10.979 | 0 |
| faults-11.log | <code>CHANNEL=chromium DIST="$PWD/apps/studio/dist" TARGET=web MODE=sink FAULT=off TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/flow-web-off.jsonl" node "$FLOW_RECOVERY_RUNNER"</code> | 10.897 | 0 |
| faults-12.log | <code>WUBL_BENCH_DIR="$WUBL_BUNDLE" DIST="$PWD/apps/studio/dist" TARGET=desktop MODE=sink FAULT=off TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/desktop-off.jsonl" node tests/bench/sweep/sink.mjs</code> | 11.183 | 0 |
| faults-13.log | <code>WUBL_BENCH_DIR="$WUBL_BUNDLE" DIST="$PWD/apps/studio/dist" TARGET=desktop MODE=sink FAULT=off TRIALS=1 PROBES=6 RECOVERY_MAX_GAP_MS=250 OUT="$FAULT_ROOT/flow-desktop-off.jsonl" node "$FLOW_RECOVERY_RUNNER"</code> | 11.209 | 0 |

## w4-full · 3b59dea8

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| wwebcov-1.log | <code>pnpm coverage:web --extended-journeys --require-full --base=feat/rust-port</code> | 2106.159 | 0 |
| wevidence-1.log | <code>pnpm coverage:evidence</code> | 7.312 | 0 |

## q4-ownership · 1b558141

| Group | Command | Seconds | Exit |
| --- | --- | ---: | ---: |
| supplement-1.log | <code>pnpm exec vitest run --project unit --no-file-parallelism --no-fsModuleCache --coverage.enabled --coverage.provider=v8 --coverage.reporter=json --coverage.reportsDirectory="$V8_CHECK" --coverage.include=apps/studio/src/audio/studio.ts apps/studio/test/processor-ownership.test.ts packages/host/test/flow-saturation.test.ts</code> | 2.429 | 0 |
| supplement-2.log | <code>pnpm exec tsc --noEmit -p apps/studio/tsconfig.json</code> | 5.655 | 0 |
| supplement-3.log | <code>pnpm exec tsc --ignoreConfig --noEmit --target ES2023 --module ESNext --moduleResolution Bundler --lib ES2023,DOM,DOM.Iterable --skipLibCheck --strict --noUncheckedIndexedAccess --allowImportingTsExtensions packages/host/test/flow-saturation.test.ts</code> | 1.067 | 0 |
| supplement-4.log | <code>pnpm slop --base feat/rust-port</code> | 11.772 | 0 |
