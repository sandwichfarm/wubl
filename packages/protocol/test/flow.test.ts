import { expect, it } from 'vitest';
import { flowPayload, WUBL_FLOW } from '../src/index.ts';

it('keeps clean render payloads and numeric views by reference until the Web binding takes ownership', () => {
  expect(WUBL_FLOW).toEqual({ format: 'wubl.device', ticksPerSecond: 48000, capacity: 256 });
  const input = new Float32Array(16);
  const event = { kind: 'data', data: { mod: [true, null, 2], raw: input.buffer } };
  const clean = { type: 'render', events: [event], input, sidechain: input.subarray(4, 8) };
  expect(flowPayload(clean)).toBe(clean);
});

it('omits absent object fields while retaining aliases, binary offsets and the original application state', () => {
  const storage = new Uint32Array([0, 0x7fc00003, 0x80000000, 0]);
  const view = new Float32Array(storage.buffer, 4, 2);
  const clean = { view, raw: storage.buffer, ['__proto__']: 'name' };
  const data = { ...clean, omitted: undefined };
  const input = { events: [{ data }, { data }], other: undefined, untouched: { valid: true } };
  const expected = { events: [{ data: clean }, { data: clean }], untouched: input.untouched };
  const output = flowPayload(input) as typeof expected;
  expect(output).toStrictEqual(expected);
  expect(output).not.toBe(input);
  expect(output).not.toHaveProperty('other');
  expect(output.events[0]!.data).not.toHaveProperty('omitted');
  expect(output.events[0]!.data).toBe(output.events[1]!.data);
  expect(output.events[0]!.data['__proto__']).toBe('name');
  expect(output.events[0]!.data.view).toBe(view);
  expect(output.events[0]!.data.raw).toBe(view.buffer);
  expect(output.untouched).toBe(input.untouched);
  expect(storage).toEqual(Uint32Array.of(0, 0x7fc00003, 0x80000000, 0));
  expect(Object.hasOwn(data, 'omitted')).toBe(true);
});

it('preserves aliases when the first event is also referenced in a later branch', () => {
  const pcm = Float32Array.of(0.25, -0.5);
  const event = { pcm, absent: undefined };
  const branch = { event, events: [event] };
  const shared = { pcm };
  const clean = { event: shared, events: [shared] };
  const expected = { event: shared, branch: clean, alias: clean };
  const result = flowPayload({ event, branch, alias: branch }) as typeof expected;
  expect(result).toStrictEqual(expected);
  expect(result.event.pcm).toBe(pcm);
  expect(result.event).toBe(result.branch.event);
  expect(result.event).toBe(result.branch.events[0]);
  expect(result.branch).toBe(result.alias);
  expect(Object.hasOwn(event, 'absent')).toBe(true);
});

it('rejects a cycle at the root, first child or a later child', () => {
  const loop: unknown[] = [];
  loop.push(loop);
  for (const payload of [loop, { events: loop }, { first: [], events: loop }]) {
    expect(() => flowPayload(payload)).toThrow('Cyclic device payload');
  }
});

it('rejects cyclic or unsupported controls before any backing store could be transferred', () => {
  const views = [new Uint8Array(8)];
  const cyclic: unknown[] = [views];
  cyclic.push({ nested: cyclic });
  expect(() => flowPayload(cyclic)).toThrow('Cyclic');
  for (const data of [[undefined], Array(2), Number.NaN, Infinity, new Map(), new DataView(views[0]!.buffer)]) {
    expect(() => flowPayload({ views, data })).toThrow(TypeError);
  }
  expect(views[0]!.byteLength).toBe(8);
});

it('ignores inherited enumerable members from guest scripts when visiting payload fields', () => {
  const guest = { type: 'state', state: { param: 2 } };
  const key = '__wubl_guest_method__';
  let result;
  Object.defineProperty(Object.prototype, key, { configurable: true, enumerable: true, value: () => 1 });
  try {
    result = flowPayload(guest);
  } finally {
    Reflect.deleteProperty(Object.prototype, key);
  }
  expect(result).toBe(guest);
});
