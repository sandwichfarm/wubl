// Private to the staged mixer and its reader. Never used on a device port.
// One stream preserves port delivery order relative to every rendered quantum.
// The next consumer cursor is implicit except on reset or a nonstandard write.
export const ENTRY = Object.freeze({
  block: 0, range: 1, epoch: 2, gains: 3, masks: 4, output: 5, partial: 6, activity: 7,
});
export const STATUS = Object.freeze([
  'accepted', 'replaced', 'stale', 'invalid', 'expired', 'duplicate', 'overflow',
]);
export const LANES = 73;
export const QUANTUM = 128;
export const RATE = 48000;
export const MASK_WORDS = 12;
export const DELTA = 65536;
export const RECORD_VERSION = 1;

// Reserve enough for the largest complete quantum before touching the stream.
// A gain delta is two words. Partial coverage costs one word per affected lane, a changing signal five.
export const RECORD_LIMIT = 9 + 2 * QUANTUM + MASK_WORDS + 2 + LANES * 10 + 8;
