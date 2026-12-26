import { afterEach, expect, it, vi } from 'vitest';
import type { SurfaceApi } from '@wubl/device';
import { params } from '../src/params.ts';
import { PRESETS } from '../src/presets.ts';
import { Ui } from '../src/surface/kit.ts';

function controls(current: Record<string, number>, grouped = true) {
  const setParam = vi.fn<SurfaceApi['setParam']>();
  const setParams = vi.fn<NonNullable<SurfaceApi['setParams']>>();
  vi.stubGlobal('document', { createElement: () => Object.assign(new EventTarget(), { append: vi.fn() }) });
  const ui = new Ui({
    view: () => ({ params: current, activity: new Map() }),
    setParam, ...(grouped ? { setParams } : {}), gesture: vi.fn(), saveState: vi.fn(),
  }, document.createElement('div'));
  return { ui, setParam, setParams };
}

afterEach(() => vi.unstubAllGlobals());

it('resets every control in one declaration-ordered edit and skips an identical patch', () => {
  const current = Object.fromEntries(params.map(p => [p.id, p.default === p.max ? p.min : p.max]));
  const { ui, setParam, setParams } = controls(current);
  ui.loadPreset(PRESETS[0]!.values);
  const expected = params.map(p => ({ id: p.id, value: p.default }));
  expect(setParams.mock.calls).toEqual([[expected]]);
  for (const { id, value } of expected) current[id] = value;
  ui.loadPreset(PRESETS[0]!.values);
  expect(setParams).toHaveBeenCalledOnce();
  expect(setParam).not.toHaveBeenCalled();
});

it('clamps and rounds preset controls just like single gestures, also on an older surface', () => {
  const patch = { fcut: 25000, fres: 10, auni: 8.6, apos: -1 };
  const direct = controls({});
  for (const [id, value] of Object.entries(patch)) direct.ui.set(id, value);
  expect(direct.setParam.mock.calls).toEqual([['fcut', 20000], ['auni', 9], ['apos', 0]]);
  expect(direct.setParams).not.toHaveBeenCalled();
  const expected = [{ id: 'apos', value: 0 }, { id: 'auni', value: 9 }, { id: 'fcut', value: 20000 }];
  direct.ui.loadPreset(patch);
  expect(direct.setParams.mock.calls).toEqual([[expected]]);
  const legacy = controls({}, false);
  legacy.ui.loadPreset(patch);
  expect(legacy.setParam.mock.calls).toEqual(expected.map(({ id, value }) => [id, value]));
});

it('leaves a refused preset intact without replaying its changes individually', () => {
  const { ui, setParam, setParams } = controls({});
  setParams.mockImplementation(() => { throw new Error('refused'); });
  expect(() => ui.loadPreset(PRESETS[1]!.values)).toThrow('refused');
  expect(setParams).toHaveBeenCalledOnce();
  expect(setParam).not.toHaveBeenCalled();
});
