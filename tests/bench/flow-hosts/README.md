# Compare local FLOW hosts

Run from the workspace root on macOS with the locked Playwright dependencies and full Chromium installed. Use a clean checkout of each revision.

| Variable | Checkout or directory |
|---|---|
| `KEHTO_WEB` | kehto/web `2c51137c137fd9fff0124160fe7c755e4ce8dcdd` |
| `KEHTO_RUST` | kehto/rust `b05f31eb67641a06eac37c14af18dbc4289cf251` |
| `KEHTO_FLOW_RELEASE` | Web-target wasm-bindgen assets and the pinned Rust example's host.js |

Both hosts use the napplet/web guest binding from `08cd0ade620126edac8a1ea089c4583a261d2100`. The Wasm runs in the trusted parent. Each opaque guest uses the Web projection with only FLOW granted.

## Prepare the pinned packages

Set `KEHTO_WEB` and `KEHTO_RUST` to absolute paths. The Web checkout uses its pinned pnpm version. Rust needs 1.95 or newer, the wasm32-unknown-unknown target, wasm-bindgen-cli 0.2.130 and Clang with WebAssembly support. On macOS select the Homebrew LLVM tools when Apple Clang lacks that target.

```sh
(cd "$KEHTO_WEB" && pnpm install --frozen-lockfile &&
  pnpm exec turbo run build --filter=@kehto/shell... --filter=@kehto/nip...)
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
export CC_wasm32_unknown_unknown="$(brew --prefix llvm)/bin/clang"
export AR_wasm32_unknown_unknown="$(brew --prefix llvm)/bin/llvm-ar"
export KEHTO_FLOW_RELEASE="$KEHTO_RUST/target/flow-web"
(
  set -e
  cd "$KEHTO_RUST"
  cargo build --locked --release --target-dir target --target wasm32-unknown-unknown -p kehto-flow-web
  wasm-bindgen --target web --out-dir "$KEHTO_FLOW_RELEASE" \
    target/wasm32-unknown-unknown/release/kehto_flow_web.wasm
  cp examples/flow-web/host.js "$KEHTO_FLOW_RELEASE/"
)
```

The runner validates source revisions, package files, the release JS and the Wasm digest before launching Chromium. Rust can embed local paths. For a trusted fresh build whose Wasm bytes differ, record that digest explicitly. Preserve the digest with the results and distinguish it from the reference release.

```sh
export KEHTO_FLOW_WASM_SHA256="$(shasum -a 256 "$KEHTO_FLOW_RELEASE/kehto_flow_web_bg.wasm" | awk '{print $1}')"
```

## Run

```sh
bench=tests/bench/flow-hosts
QUICK=1 node "$bench/bench.mjs" check && node "$bench/report.mjs" check
node "$bench/bench.mjs" paired && node "$bench/report.mjs" paired
```

Use a new label each time. The quick check exercises all six arms. Reserve the full comparison for a quiet host. The default eight adjacent alternating pairs at each of 16, 64 and 128 frames use 48 fresh muted browsers. Phase order is balanced. Each arm warms up, runs 750 paced batches at 512 frames per 48 kHz interval, and also runs a bounded burst of 32,768 replies. Both hosts load the same locally signed guest. All routes are fulfilled in memory and the browser goes offline before any guest mounts.

Every lane connects one source to one effect. The shared timed work checks IDs, transfers and every stereo sample. Untimed checks cover signature and byte rejection, cancellation, ownership, credit exhaustion, guest receipts and retirement. The main thread includes same-process guest work. Browser CPU uses process-tree samples and an independent CDP reading. Each aggregate metric includes only pairs with both PID sets stable. Overruns describe synthetic deadlines. They do not measure an audio device.

`test-results/flow-hosts/<label>/` contains inputs, the launch order, raw counters, failures, digests and `results.md` plus `results.json`. The private key is discarded after signing. The macOS process sampler expects fractional CPU seconds. GNU ps may round to whole seconds and Windows needs a compatible sampler. Do not compare these aggregate numbers across platforms.
