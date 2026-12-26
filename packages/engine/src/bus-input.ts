// The Rust graph orders the edges and fixes both coefficients. A static
// bus accumulates into the transferable destination. Read src here only.
// It may be a short-lived view into the engine. As in mix_into,
// round only the destination write, including for negative and hot samples.
export const busInput = Object.freeze({
  add(dst: Float32Array, src: Float32Array, left: number, right: number) {
    for (let i = 0; i < dst.length; i += 2) {
      dst[i] = dst[i]! + src[i]! * left;
      dst[i + 1] = dst[i + 1]! + src[i + 1]! * right;
    }
  },
});
