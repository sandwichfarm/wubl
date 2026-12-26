// These two kernels are serialized verbatim into each arm's own production SDK.
export function pass(out, offset, frames, ctx) {
  out.set(ctx.input.subarray(2 * offset, 2 * (offset + frames)), 2 * offset);
}

export function clip(out, offset, frames, ctx) {
  for (let i = 2 * offset; i < 2 * (offset + frames); i++) {
    const x = ctx.input[i] * 2;
    out[i] = x / (1 + Math.abs(x));
  }
}
