// Preserve the two independent Acid scores from wubl#177, commit b77c1c45.
// Workbench sees absolute sample times. The live scheduler takes ticks in a one-bar loop.
export const config = Object.freeze({
  sampleRate: 48000, block: 512, blocks: 375, warm: 64, horizonMs: 40, liveSeconds: 4,
});
export const counts = Object.freeze([1, 4, 8, 16, 32]);
export const pairs = 6;

export const reference = {
  source: 'b77c1c45f827f990c494a2d0ea09f4d902c6d54f',
  guestHashes: {
    acid: 'eefa1640e6fceb84814c6dd7f35ce661c5cb4f8b34f8433ebf17f74411f74ecf',
    'acid-wasm': '33dab57494fc60bb748a27154159145cf1e43afba36f78e8678e72ae1a84bf45',
  },
  scoreHash: '4480cc8f5d3905b4aedebe6375061a6f9a311bf7d11e19dea5bb21c04a6997fa',
};

export const launchOptions = {
  headless: true,
  channel: 'chromium',
  chromiumSandbox: true,
  args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
};

// SHA-256 of #196's default Acid patch under this 375-block Workbench score, interleaved Float32 LE.
export const acidPcmSha256 = '8a8dfebfe9f5877f8a774822e124d5163a59cd699b495781c1c5578d6099b86e';

// Two bars of the Studio mix. The retained 60 D/E observations agree at
// each count. This is separate from the single-instrument Workbench score.
const referenceMixes = {
  1:'7906ecd10e994fbe589f8f7267073f868804a2f04ab417cc7e135d334125f9a7',
  4:'663da2774a5104e24cce653b95a978e29e86d585519ef036d3c60c7bc4866c0d',
  8:'5520ca21179532c19d6714d158b12a75298dd1ac053770d398f4634b7a789ada',
  16:'779a8d29b11abd5b0cf542664f418462e4484b39383f2b6102621d789c11335b',
  32:'ef1f04ed09c4657f69ef272b187a56bbcc063d871ad4af2bdff5e2671dce2c41',
};

export function referencePcm(count) {
  return referenceMixes[count];
}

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
