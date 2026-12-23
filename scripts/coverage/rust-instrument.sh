#!/bin/sh
# RUSTC_WORKSPACE_WRAPPER keeps probes out of registry and git dependencies.
# Use exec so rustc retains Cargo's jobserver descriptors.
set -eu
case " $* " in
  *" --crate-name wubl_"*" --target wasm32-unknown-unknown "*) ;;
  # Include the selected integration binary where Cargo can instantiate
  # generic library operations. Keep test sources outside the library totals.
  *" --crate-name ${WUBL_WASM_TEST:-} "*" --target wasm32-unknown-unknown "*) ;;
  *) exec "$@" ;;
esac
# Keep profiling names from transitive Rust libraries. The verifier links an
# optional native clock through a third-party library. Its unused code must
# still be discarded, just as in the production WebAssembly build.
case " $* " in
  *" --crate-name wubl_verification "*) ;;
  *) set -- "$@" -Clink-arg=--no-gc-sections ;;
esac
exec "$@" -Cinstrument-coverage -Zno-profiler-runtime -Zcoverage-options=branch \
  -Zunstable-options -Clink-arg=--export=capture_profile \
  --extern "force:coverage_runtime=$WUBL_RUNTIME.rlib" \
  --extern "force:coverage_runtime=$WUBL_RUNTIME.rmeta" \
  -L "dependency=$(dirname "$WUBL_RUNTIME")" -L "dependency=$WUBL_MINICOV"
