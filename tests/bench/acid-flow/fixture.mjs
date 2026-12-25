// Preserve the two independent Acid scores from wubl#177, commit b77c1c45.
// Workbench sees absolute sample times. The live scheduler takes ticks in a one-bar loop.
export const config = Object.freeze({
  sampleRate: 48000, block: 512, blocks: 375, warm: 64, horizonMs: 40, liveSeconds: 4,
});
export const counts = Object.freeze([1, 4, 8, 16, 32]);
export const pairs = 6;

// SHA-256 of #196's default Acid patch under this 375-block Workbench score, interleaved Float32 LE.
export const acidPcmSha256 = '8a8dfebfe9f5877f8a774822e124d5163a59cd699b495781c1c5578d6099b86e';

// The old "acid-wasm" label is retained only in output tables. Both pins use the same device kind.
export const guests = [
  { arm: 'D', kind: 'acid', projection: 'iframe' },
  { arm: 'E', kind: 'acid-wasm', projection: 'wasm' },
];

export function schedule() {
  const planned = [];
  for (let pair = 0; pair < pairs; pair++) {
    for (let i = 0; i < counts.length; i++) {
      const index = (i + pair) % counts.length;
      const order = (pair + index) % 2 ? guests.toReversed() : guests;
      for (const guest of order) planned.push({ pair, count: counts[index], ...guest });
    }
  }
  return planned;
}

function eventsForBlock(index) {
  const t = index * config.block + 27;
  const note = 36 + Math.floor(index / 8) % 12;
  const events = [];
  if (index % 64 === 0) {
    events.push({ kind: 'param', t, id: 'wave', value: (index / 64) % 2 });
    events.push({ kind: 'param', t, id: 'poles', value: Math.floor(index / 128) % 2 });
  }
  if (index % 16 === 0) events.push({ kind: 'fx', t, note, id: 'accent', value: 0.9 });
  if (index % 8 === 0) events.push({ kind: 'on', note, t, vel: 0.65 });
  if (index % 8 === 6) events.push({ kind: 'off', note, t });
  return events;
}

export const events = Array.from({ length: config.blocks }, (_, index) => eventsForBlock(index));

export function bassline(offset = 0) {
  return [36, 36, 48, 36, 39, 43, 46, 43, 36, 48, 39, 36, 43, 36, 34, 36].map((p, i) => ({
    tick: i * 240, dur: i % 4 === 1 ? 300 : 180, pitch: p + offset, vel: i % 4 === 0 ? 1 : 0.55,
    ...(i === 6 ? { fx: [{ id: 'slide', value: 1 }] }
      : i === 9 ? { fx: [{ id: 'accent', value: 0.9 }] }
      : i === 12 ? { fx: [{ id: 'p:cutoff', value: 1800 }] } : {}),
  }));
}
