import { B, harness } from '@wubl/device/conformance';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { definition, session, stage } from '../src/device.ts';
import { CavityWorld } from '../src/instrument/cavity.ts';
import { buildCustomPreset, type LiveSetupSnapshot } from '../src/instrument/presets.ts';
import { torusBody, torusScene, TORUS_LIMIT } from '../src/performance.ts';
import { bindControls, readSetup, saveSetup } from '../src/session.ts';

function controls(h: ReturnType<typeof harness>, apply: (id: string, value: number) => void) {
  const binding = bindControls({ ...h.core, saveState: vi.fn(), gesture: vi.fn() }, apply);
  session.receiveParam = binding.receive;
  return binding.sync;
}

beforeAll(async () => { await CavityWorld.prepare(); });
afterEach(() => {
  session.player?.stop();
  delete session.saved;
  delete session.restore;
  delete session.receiveParam;
  stage.panic();
  stage.wake();
});

it('round trips a named moving triad, its selection and the stage through the device protocol', () => {
  const snapshot: LiveSetupSnapshot = {
    detail: 12, merge: 3, spinLocked: true, pattern: 'steady', spatial: 'inside', zoomRatio: 0.9,
    pose: { yaw: 0, pitch: 1, roll: 0, lift: 0, vy: 0.8, vp: 0.2 },
    probes: [torusBody(), { ...torusBody(1, 'triangle'), pinned: true }],
  };
  const preset = buildCustomPreset({ snapshot, name: 'Glass and wood', id: 'custom-duet', createdAt: 123 });
  const state = saveSetup(snapshot, [preset], preset.id, 1);
  const h = harness(definition);
  h.send({ type: 'state.set', state: { device: state, params: { a4: 436 } } });
  h.send({ type: 'state.set', state: { device: { presets: [] } } });
  expect(h.send({ type: 'state.get', id: 'stage' })[0]).toMatchObject({
    type: 'state', id: 'stage', state: { device: state, params: { a4: 436 } },
  });
  const restored = readSetup(session.restore!);
  expect(restored).toMatchObject({ active: 'custom-duet', slot: 1, setup: { detail: 12, merge: 3 } });
  expect(restored!.presets[0]!.tags).toEqual(expect.arrayContaining(['Triads', 'Locked Spin', '1 Pinned']));
  expect(readSetup(state.slice(0, -1))).toBeNull();
  expect(readSetup('{"presets":false}')).toBeNull();
});

it('opens an empty setup with no active preset and ignores controls missing on the host', () => {
  const empty = { setup: null, presets: [], active: null, slot: 0 };
  expect(readSetup('')).toEqual(empty);
  expect(readSetup(saveSetup(null, [], null))).toEqual(empty);
  const h = harness(definition);
  const applied = vi.fn();
  const sync = controls(h, applied);
  sync({ unknown: 1 }, true);
  sync({ unknown: 2 }, false);
  expect(applied).not.toHaveBeenCalled();
  expect(h.out.filter(m => m.type === 'param')).toEqual([]);
});

it('distinguishes a local drag from a late host echo followed immediately by undo', () => {
  const h = harness(definition);
  const applied = vi.fn();
  const sync = controls(h, applied);
  const grid = (value: number) => h.render([{ kind: 'param', id: 'grid', value, t: h.t }]);
  sync({ grid: 6 }, true);
  sync({ grid: 10 }, false);
  sync({ grid: 10 }, false);
  expect(applied).not.toHaveBeenCalled();
  grid(10);
  sync({ grid: 10 }, false);
  grid(6);
  sync({ grid: 10 }, false);
  grid(8);
  sync({ grid: 6 }, false);
  expect(applied.mock.calls).toEqual([['grid', 6], ['grid', 8]]);
  expect(h.out.filter(m => m.type === 'param')).toEqual([{ type: 'param', id: 'grid', value: 10 }]);
});

it.each([
  { host: 0, restoring: false, applied: [], sent: [0, 7] },
  { host: 11, restoring: false, applied: [['voice', 11]], sent: [0] },
  { host: 0, restoring: true, applied: [['voice', 0]], sent: [0] },
])('reconciles a quick Bass recall with host voice $host (restore $restoring)', ({ host, restoring, applied, sent }) => {
  const h = harness(definition);
  const apply = vi.fn();
  const sync = controls(h, apply);
  const voice = (value: number) => h.render([{ kind: 'param', id: 'voice', value, t: h.t }]);
  voice(7);
  sync({ voice: 7 }, true);
  sync({ voice: 0 }, false); // Removing the final shape selects Glass.
  sync({ voice: 7 }, false); // Recall Bass before the next audio block.
  voice(host);
  sync({ voice: 7 }, restoring);
  expect(apply.mock.calls).toEqual(applied);
  expect(h.out.filter(m => m.type === 'param').map(m => m.value)).toEqual(sent);
});

it('ignores malformed clip messages, reuses an absent reserved slot and stops on the requested frame', () => {
  const h = harness(definition);
  const data = (data: unknown, offset = 0) => ({ kind: 'data' as const, data, t: h.t + offset });
  const scene = torusScene();
  const body = { ...torusBody(2), instrument: 'string' };
  const start = { action: 'begin', scene, mode: 'free' };
  const reserved = Array.from({ length: TORUS_LIMIT }, (_, i) => i);
  const empty = h.render([data({ ...start, reserved: [TORUS_LIMIT] }), data({ action: 'spawn', body })]);
  expect(empty.every(x => x === 0)).toBe(true);
  expect(session.player!.active).toBe(false);
  const sounding = h.render([data({ ...start, reserved }), data({ action: 'spawn', body }, 80)]);
  expect(sounding.subarray(0, 160).every(x => x === 0)).toBe(true);
  expect(sounding.subarray(160).some(x => Math.abs(x) > 0.0001)).toBe(true);
  expect(session.player!.nextSlot([0, 1, 2, 4])).toBe(3);
  const pin = { ...body, pinned: true, u: 1.7 };
  h.render([data({ action: 'spawn', body: pin }), data({ action: 'snapshot', bodies: [body, body], scene })]);
  expect(session.player!.bodies).toMatchObject([pin]);
  const stopped = h.render([data({ action: 'stop' }, 96)]);
  expect(stopped.subarray(0, 192).some(x => x !== 0)).toBe(true);
  expect(stopped.subarray(192).every(x => x === 0)).toBe(true);
  expect(session.player!.active).toBe(false);
});

it('steals the quietest of sixteen keys and releases a detuned chord without leaving a stuck voice', () => {
  const chord = (releaseStolen: boolean) => {
    const h = harness(definition);
    const notes = Array.from({ length: 16 }, (_, i) => ({
      kind: 'on' as const, note: 42 + i, vel: i === 6 ? 0.05 : 0.7, t: 0,
    }));
    h.render([{ kind: 'param', id: 'voice', value: 4, t: 0 }, ...notes]);
    h.render([{ kind: 'on', note: 70, vel: 1, t: h.t }]);
    const out = h.render(releaseStolen ? [{ kind: 'off', note: 48, t: h.t }] : []);
    const keys = [...notes.map(n => n.note).filter(n => n !== 48), 70];
    h.render(keys.map(note => ({ kind: 'off', t: h.t, note })));
    for (let i = 0; i < 80; i++) h.render();
    expect(h.render()).toEqual(new Float32Array(2 * B));
    return out;
  };
  const reference = chord(false);
  expect(reference.some(x => Math.abs(x) > 0.01)).toBe(true);
  expect(chord(true)).toEqual(reference);
});

function gainDrag() {
  const h = harness(definition);
  const applied: number[] = [];
  let midGain = 0;
  const sync = controls(h, (_, gain) => {
    applied.push(gain);
    midGain = gain;
  });
  sync({ midGain }, true);
  return {
    applied,
    drag(value: number) {
      midGain = value;
      sync({ midGain }, false);
    },
    render(...gains: number[]) {
      h.render(gains.map(value => ({ kind: 'param', id: 'midGain', value, t: h.t })));
      sync({ midGain }, false);
      return midGain;
    },
    sent: () => h.out.filter(m => m.type === 'param').map(m => m.value),
  };
}

it('keeps the final EQ gain visible to a preset saved between two replies', () => {
  const stage = gainDrag();
  stage.drag(2);
  stage.drag(2.5);
  expect(stage.render(2)).toBe(2.5);
  expect(stage.render()).toBe(2.5);
  expect(stage.render(2.5)).toBe(2.5);
  expect(stage.applied).toEqual([]);
  expect(stage.sent()).toEqual([2, 2.5]);
  expect(stage.render(2)).toBe(2); // A later edit to an earlier value is real.
});

it.each([
  [[2], [2.5], [2]],
  [[2, 2.5], [2]],
  [[2], [2.5, 2]],
  [[2, 2.5, 2]],
].map(blocks => ({ blocks })))('matches a reversing drag across render blocks $blocks', ({ blocks }) => {
  const stage = gainDrag();
  for (const gain of [2, 2.5, 2]) stage.drag(gain);
  for (const block of blocks) expect(stage.render(...block)).toBe(2);
  expect(stage.applied).toEqual([]);
  expect(stage.sent()).toEqual([2, 2.5, 2]);
  expect(stage.render(2.5)).toBe(2.5);
});

it('applies host automation after an echo even when both arrive before the next draw', () => {
  const stage = gainDrag();
  stage.drag(2);
  expect(stage.render(2, 0)).toBe(0);
  expect(stage.applied).toEqual([0]);
  expect(stage.sent()).toEqual([2]);
});

it('gives an unrelated host change priority over a pending drag', () => {
  const stage = gainDrag();
  stage.drag(2);
  stage.drag(2.5);
  expect(stage.render(-1)).toBe(-1);
  expect(stage.render(2)).toBe(2);
  expect(stage.applied).toEqual([-1, 2]);
  expect(stage.sent()).toEqual([2, 2.5]);
});

it('lets the host take over when a suspended render outlasts the edit history', () => {
  const stage = gainDrag();
  stage.drag(-3);
  for (let i = 0; i < 256; i++) stage.drag(i % 2 + 1);
  expect(stage.render(-3)).toBe(-3);
  expect(stage.applied).toEqual([-3]);
  stage.drag(3);
  expect(stage.render(3)).toBe(3);
  expect(stage.sent()).toHaveLength(258);
});

it('waits for all echoes before reasserting a return to the original gain', () => {
  const stage = gainDrag();
  for (const gain of [1, 2, 0]) stage.drag(gain);
  expect(stage.render(1)).toBe(0);
  expect(stage.sent()).toEqual([1, 2]);
  expect(stage.render(2)).toBe(0);
  expect(stage.sent()).toEqual([1, 2, 0]);
  expect(stage.render(0)).toBe(0);
  expect(stage.applied).toEqual([]);
});
