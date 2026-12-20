#!/bin/sh
set -eu
cd "$(dirname "$0")"

case "${1:-}" in
  '') check=false ;;
  --check) check=true ;;
  *) printf 'Usage: %s [--check]\n' "$0" >&2; exit 2 ;;
esac

# The fixed linear memory includes two 64 KiB stereo buffers, DSP state, and a
# 64 KiB stack. The kernels import nothing and never allocate after instantiation.
export RUSTFLAGS='-C link-arg=--initial-memory=524288 -C link-arg=--max-memory=524288 -C link-arg=-z -C link-arg=stack-size=65536'
for kernel in poly fx-saturate; do
  # Channels occupy separate SIMD lanes. Do not enable relaxed SIMD or floating-point reassociation.
  features=''
  if [ "$kernel" = fx-saturate ]; then features='-C target-feature=+simd128'; fi
  RUSTFLAGS="$RUSTFLAGS $features" cargo +1.99.1 build --locked --release --target wasm32-unknown-unknown \
    --manifest-path kernels/Cargo.toml --target-dir target --features "$kernel"
  artifact=target/wasm32-unknown-unknown/release/wubl_dsp_kernel.wasm
  if "$check"; then
    cmp "$artifact" "wasm/$kernel.wasm"
  else
    cp "$artifact" "wasm/$kernel.wasm"
    chmod 644 "wasm/$kernel.wasm"
  fi
done
