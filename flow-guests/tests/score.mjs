// Reuse the authored Acid score and xorshift stream from Wubl #177.
import { acid as definition } from '../device/tests/reference.mjs';

export function score(origin) {
  const events = [];
  const param = (t, id, value) => events.push({ t, kind: 'param', id, value });
  const fx = (t, note, id, value) => events.push({ t, kind: 'fx', note, id, value });
  const on = (t, note, vel) => events.push({ t, kind: 'on', note, vel });
  const off = (t, note) => events.push({ t, kind: 'off', note });
  on(17, 40, 0.4);
  on(419, 52, 1);
  off(533, 52); // slide back to the held note
  off(1100, 40);
  fx(1199, 48, 'slide', 1); // re-open during release
  fx(1199, 48, 'accent', 0.9);
  on(1199, 48, 0.3);
  off(1789, 48);
  for (const [id, value] of Object.entries({
    cutoff: 7800, reso: 1, envmod: 0.9, decay: 30, wave: 1, slide: 180,
    accent: 1, tune: 4, drive: 0.95, poles: 1, level: 1,
  })) param(4154, id, value);
  fx(4219, 36, 'slide', 1); // retrigger from idle at the old pitch
  on(4219, 36, 0.5);
  fx(4803, 38, 'accent', 1); // FX for a different note must not leak
  on(4803, 42, 0.3);
  off(4909, 36);
  off(5311, 42);
  param(7177, 'cutoff', 60);
  param(7177, 'poles', 0);
  for (let note = 30; note < 48; note++) on(7200 + note, note, 0.95);
  for (let note = 47; note >= 30; note--) off(7500 - note, note);
  on(7921, 33, 1);
  events.push({ t: 10333, kind: 'panic' });
  return events.map((e) => ({ ...e, t: origin + e.t }));
}

// A single seeded stream drives block lengths, automation and notes across
// all sample rates. Sort stably so each note's effects precede its attack.
export function stressEvents(t0, frames, random) {
  const events = [];
  for (let i = 0; i < 6; i++) {
    const at = t0 + Math.floor(random() * frames);
    const choice = random();
    const note = 24 + Math.floor(random() * 48);
    if (choice < 0.37) {
      const p = definition.params[Math.floor(random() * definition.params.length)];
      const v = p.min + random() * (p.max - p.min);
      events.push({ t: at, kind: 'param', id: p.id, value: p.step || p.options ? Math.round(v) : v });
    } else if (choice < 0.66) {
      if (random() < 0.5) events.push({ t: at, kind: 'fx', id: 'slide', note, value: 1 });
      if (random() < 0.5) events.push({ t: at, kind: 'fx', id: 'accent', note, value: random() });
      events.push({ t: at, kind: 'on', note, vel: random() });
    } else if (choice < 0.98) events.push({ t: at, kind: 'off', note });
    else events.push({ t: at, kind: 'panic' });
  }
  return events.sort((a, b) => a.t - b.t);
}

export function stream() {
  let seed = 12345678;
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 2 ** 32;
  };
}
