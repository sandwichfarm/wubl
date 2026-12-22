import { expect, it, vi } from 'vitest';
import type { DeviceRef } from '@wubl/engine';
import type { Hello, ParamSpec } from '@wubl/protocol';
import type { MenuEntry } from '../src/ui/gesture.ts';
import { automationMenu, moduleMenu, moduleTarget, paramMenu, trackMenu } from '../src/ui/menus.ts';
import { song } from './agent-session.ts';

function entry(menu: MenuEntry[], label: string) {
  const item = menu.find(m => 'label' in m && m.label.startsWith(label));
  if (!item || 'sep' in item) throw new Error('missing menu item: ' + label);
  return item;
}

function action(menu: MenuEntry[], label: string) {
  const item = entry(menu, label);
  if ('row' in item) throw new Error('expected a command: ' + label);
  return item;
}

function choices(menu: MenuEntry[], label: string) {
  const item = entry(menu, label);
  if (!('row' in item)) throw new Error('expected a row: ' + label);
  return item.row;
}

const depth: ParamSpec = { id: 'depth', name: 'Depth', min: 0, max: 1, default: 0 };
const tone: ParamSpec = { id: 'tone', name: 'Tone', min: 10, max: 1000, default: 10, curve: 'exp' };
const echo = (id: string, value: number): DeviceRef => ({ id, kind: 'echo', params: { depth: value } });

function studio() {
  const s = song();
  const hello: Hello = {
    type: 'hello', protocol: '0.6.0', name: 'Echo', role: 'effect', params: [depth, tone],
    pages: [], encodings: [], surface: { w: 240, h: 90 },
  };
  vi.spyOn(s, 'hello').mockImplementation(ref => ref ? hello : null);
  vi.spyOn(s, 'flash').mockImplementation(() => {});
  Object.assign(s.studio, {
    performanceReport: { active: false }, reload: vi.fn(), resume: vi.fn(),
    enableLive: vi.fn().mockResolvedValue(true), disableLive: vi.fn(),
  });
  Object.assign(s.studio.scheduler, { launch: vi.fn(), backToTimeline: vi.fn(), param: vi.fn() });
  s.editTrack(0, t => ({ ...t, effects: [echo('a', 0.5), echo('b', 0.25)] }));
  return s;
}

it('keeps track commands on the clicked strip and updates the next menu with its current settings', () => {
  const s = studio();
  const menu = () => trackMenu(s, 0);
  const color = choices(menu(), 'Colour').find(c => !c.on)!;
  color.run();
  choices(menu(), 'Editor').find(c => c.label === 'TRK')!.run();
  action(menu(), 'Mute').run!();
  action(menu(), 'Solo').run!();
  expect(s.project.tracks[0]).toMatchObject({ color: color.label, editor: 'tracker', mute: true, solo: true });
  expect(action(menu(), 'Unmute').on).toBe(true);
  expect(action(menu(), 'Unsolo').on).toBe(true);
  action(menu(), 'Duplicate track').run!();
  expect(s.project.tracks[1]!.effects[0]!.kind).toBe('echo');
  expect(s.project.tracks[1]!.effects[0]!.id).not.toBe('a');
  action(menu(), 'Clear track').run!();
  expect(s.project.tracks[0]!.effects).toEqual([]);
  expect(s.project.tracks[1]!.effects).toHaveLength(2);
});

it('routes session commands, arm and bounce to the chosen track', () => {
  const s = studio();
  Object.assign(s, { tracks: [{ source: 'session' }] });
  const menu = () => trackMenu(s, 0);
  action(menu(), 'Back to the timeline').run!();
  action(menu(), 'Stop its clip').run!();
  expect(s.studio.scheduler.backToTimeline).toHaveBeenCalledWith(0);
  expect(s.studio.scheduler.launch).toHaveBeenCalledWith(0, null);
  action(menu(), 'Arm for recording').run!();
  expect(s.studio.enableLive).toHaveBeenCalledOnce();
  action(menu(), 'Disarm recording').run!();
  expect(s.studio.disableLive).toHaveBeenCalledOnce();
  s.scene = 2;
  action(menu(), 'Bounce to audio').run!();
  expect(s.bounceDialog).toEqual({ track: 0, slot: 2, what: 'scene' });
});

it('blocks destructive clearing of a freeze until unfreezing and dissolves a group without losing the chain', () => {
  const s = studio();
  const menu = () => trackMenu(s, 0);
  Object.assign(s, { freeze: vi.fn(), flatten: vi.fn() });
  action(menu(), 'Freeze').run!();
  expect(s.freeze).toHaveBeenCalledWith(0);
  s.editTrack(0, t => ({ ...t, frozen: { sample: 'rendered', frames: 48000 } }));
  expect(action(menu(), 'Clear track').run).toBeUndefined();
  action(menu(), 'Flatten to audio').run!();
  expect(s.flatten).toHaveBeenCalledWith(0);
  action(menu(), 'Unfreeze').run!();
  expect(s.project.tracks[0]!.frozen).toBeUndefined();
  action(menu(), 'Put in new group').run!();
  const group = s.project.tracks.findIndex(t => t.group);
  expect(group).toBeGreaterThanOrEqual(0);
  action(trackMenu(s, group), 'Ungroup').run!();
  expect(s.project.tracks.some(t => t.group)).toBe(false);
  expect(s.project.tracks[0]!.effects.map(fx => fx.id)).toEqual(['a', 'b']);
});

it('distinguishes one visible lane per track from every automated parameter on a track', () => {
  const s = studio();
  const menu = () => automationMenu(s, 0);
  s.addAutoPoint('a', 'depth', { tick: 0, value: 0.25 });
  s.addAutoPoint('b', 'tone', { tick: 24, value: 200 });
  action(menu(), 'Show automation (2 automated)').run!();
  expect(s.layout.centre.view).toBe('timeline');
  expect(s.lanesOf(0)).toHaveLength(1);
  action(menu(), 'Show all 2 automated lanes').run!();
  expect(s.allAutomatedShown(0)).toBe(true);
  action(menu(), 'Hide all automation').run!();
  expect(s.anyAutoShown).toBe(false);
  action(menu(), 'Show all automation').run!();
  expect(s.allAutoShown).toBe(true);
  expect(s.everyAutomatedShown).toBe(false);
  action(menu(), 'Show every automated lane').run!();
  expect(s.everyAutomatedShown).toBe(true);
});

it('moves a single surface between its window and card, and pastes settings without changing slot processing', () => {
  const s = studio();
  const fx = (i: number) => s.project.tracks[0]!.effects[i]!;
  const menu = (i: number) => moduleMenu(s, 0, i + 1, fx(i));
  action(menu(0), 'Open its window').run!();
  expect(s.windows.map(w => w.id)).toEqual(['a']);
  action(menu(0), 'Show its interface here').run!();
  expect(s.windows).toEqual([]);
  expect(s.cardSurface).toContain('a');
  choices(menu(1), 'Process').find(c => c.label === 'SIDE')!.run();
  action(menu(1), 'Mix to 50%').run!();
  action(menu(0), 'Copy settings').run!();
  action(menu(1), 'Paste settings').run!();
  expect(fx(1)).toMatchObject({ id: 'b', params: { depth: 0.5 }, mix: 0.5, ms: 'side' });
  action(menu(1), 'Mix to 100% wet').run!();
  expect(action(menu(1), 'Mix to 100% wet').run).toBeUndefined();
  action(menu(1), 'Reload').run!();
  expect(s.studio.reload).toHaveBeenCalledWith('b');
});

it('preserves device identity on reorder and gives a duplicate its own identity', () => {
  const s = studio();
  const chain = () => s.project.tracks[0]!.effects;
  const menu = (i: number) => moduleMenu(s, 0, i + 1, chain()[i]!);
  expect(action(menu(0), 'Move left').run).toBeUndefined();
  action(menu(0), 'Move right').run!();
  expect(chain().map(fx => fx.id)).toEqual(['b', 'a']);
  action(menu(1), 'Move left').run!();
  action(menu(0), 'Duplicate').run!();
  expect(chain()).toHaveLength(3);
  expect(chain()[1]!.id).not.toBe('a');
  action(menu(1), 'Remove').run!();
  expect(chain().map(fx => fx.id)).toEqual(['a', 'b']);
});

it('previews instrument swaps and rejects an instrument dropped on itself or an effect', () => {
  const s = studio();
  const place = vi.fn();
  const from = { track: 0, slot: 0 };
  const rect = { left: 20, top: 10 };
  const dataset = { dropChain: '1:0' };
  const el: Partial<Element> = { closest: vi.fn().mockReturnValue({ dataset, getBoundingClientRect: () => rect }) };
  const target = () => moduleTarget(s, el as Element, 30, 20, 'instrument', place, from);
  expect(target()!.verb!(false)).toBe('MOVE');
  s.editTrack(1, t => ({ ...t, instrument: { id: 'i', kind: 'keys', params: {} } }));
  expect(target()!.verb!(false)).toBe('SWAP');
  expect(target()!.verb!(true)).toBe('REPLACE');
  target()!.apply(true);
  expect(place).toHaveBeenCalledExactlyOnceWith({ track: 1, slot: 0 }, true);
  dataset.dropChain = '0:0';
  expect(target()).toBeNull();
  dataset.dropChain = '1:1';
  expect(target()).toBeNull();
});

it('pastes encoder travel across linear and exponential scales and resets to the target default', () => {
  const s = studio();
  const fx = () => s.project.tracks[0]!.effects[0]!;
  const menu = (spec: ParamSpec) => paramMenu(s, fx(), spec);
  expect(action(menu(tone), 'Paste value').run).toBeUndefined();
  action(menu(depth), 'Copy value').run!();
  action(menu(tone), 'Paste value').run!();
  expect(fx().params.tone).toBeCloseTo(100);
  expect(s.studio.scheduler.param).toHaveBeenCalledWith('a', 'tone', expect.closeTo(100));
  action(menu(tone), 'Reset').run!();
  expect(fx().params.tone).toBe(10);
  expect(action(menu(tone), 'Reset').run).toBeUndefined();
});
