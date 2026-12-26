import { createHash } from 'node:crypto';
import { encodePcm } from '../../../packages/protocol/src/index.ts';

const lengths = [128, 512, 256, 1024, 64, 512, 512, 1024, 256, 128, 512, 1024, 1024, 512, 1024, 64];

export function samples(frames, seed) {
  return Float32Array.from({ length: 2 * frames }, (_, i) => Math.sin((seed + 1) * (i + 1) * 0.007899) * 0.0625);
}

function notes(definition, index, t0, frames) {
  const events = [];
  const group = Math.floor(index / 4);
  const note = (definition.voices ? 36 : 60) + [0, 2, 4, 5][group];
  const instrument = definition.role === 'instrument';
  if (index % 4 === 0) {
    const p = definition.params.length && definition.params[group % definition.params.length];
    if (p) events.push({ kind: 'param', id: p.id, t: t0 + 3, value: p.default });
    if (instrument) {
      const t = t0 + [17, 39, 11, 45][group];
      if (definition.samples) events.push({
        kind: 'zone', t, note, sample: 's', start: 16, frames: 2300, semis: group, gain: 0.875, reverse: group % 2 === 1,
      });
      const fx = definition.noteFx?.[0];
      if (fx) events.push({ kind: 'fx', t, note, id: fx.id, value: fx.default });
      events.push({ kind: 'on', t, note, vel: 0.7 });
    }
  } else if (index % 4 === 2 && instrument) events.push({ kind: 'off', t: t0 + 8, note });
  if (index % 8 === 7) events.push({ kind: 'panic', t: t0 + frames - 1 });
  return events;
}

/** Seek halfway through. A matching clock position can never substitute for a pull id. */
export function* renders(definition, encoding, offline) {
  let t0 = 0;
  for (const [index, frames] of lengths.entries()) {
    if (index === lengths.length / 2) t0 = 0;
    const events = notes(definition, index, t0, frames);
    const payload = { type: 'render', t0, frames, events, bpm: 120, playing: true, offline };
    // Two views on one backing store exercise the binary path when both inputs are enabled.
    const data = samples(frames * 2, index);
    if (definition.role === 'effect') payload.input = encodePcm(data.subarray(0, frames * 2), encoding);
    if (definition.sidechain) payload.sidechain = encodePcm(data.subarray(frames * 2), encoding);
    yield { id: 'r' + index, start: t0, length: frames, payload };
    t0 += frames;
  }
}

// Compare decoded application fields, preserving order of all controls and nested arrays.
// CBOR orders map keys canonically. The original, order-sensitive NAP checks still run separately.
export function controlHash(controls) {
  function stable(_key, v) {
    if (Object.is(v, -0)) return { number: '-0' };
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    return Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]]));
  }
  return createHash('sha256').update(JSON.stringify(controls, stable)).digest('hex');
}
