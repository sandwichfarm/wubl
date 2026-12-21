import { describe, expect, it } from 'vitest';
import { SettingError, SettingsRegistry, matches, slotOf, validate } from '../src/settings/registry.ts';
import { SECTIONS, studioRegistry } from '../src/settings/sections/index.ts';
import { field, flag, json, memoryKV, raw, SETTINGS_KEY } from '../src/settings/storage.ts';
import { Settings } from '../src/settings/store.ts';
import { accessOf, choice, defineSection, hasValue, link, number, toggle, type Value } from '../src/settings/types.ts';

const demo = () => defineSection({
  id: 'demo', title: 'Demo', help: 'a section for tests', order: 1,
  settings: {
    on: toggle({ label: 'On', help: 'a toggle', default: false, agent: 'write' }),
    size: number({ label: 'Size', help: 'a number', default: 4, min: 1, max: 8, integer: true, agent: 'write' }),
    mode: choice({ label: 'Mode', help: 'a choice the musician keeps', options: ['a', 'b'], default: 'a', agent: 'read', context: 'DEMO panel' }),
    secret: choice({ label: 'Secret', help: 'never shown to agents', options: [1, 2], default: 1 }),
    panel: link({ label: 'Panel', help: 'goes somewhere', button: 'OPEN' }),
  },
});

const setup = (init: Record<string, string> = {}) => {
  const kv = memoryKV(init);
  const s = new Settings(new SettingsRegistry().register(demo()), kv);
  return { kv, s };
};

describe('settings registry', () => {
  it('refuses a duplicate section, a bad id and a default its own declaration refuses', () => {
    const r = new SettingsRegistry().register(demo());
    expect(() => r.register(demo())).toThrow(/twice/);
    expect(() => new SettingsRegistry().register(defineSection({ id: 'Bad', title: 'x', help: 'x', order: 0, settings: {} }))).toThrow(/bad section id/);
    expect(() => new SettingsRegistry().register(defineSection({ id: 'x', title: 'x', help: 'x', order: 0, settings: { n: number({ label: 'n', help: 'n', default: 9, min: 0, max: 1 }) } }))).toThrow(SettingError);
  });

  it('orders sections and names settings section.name', () => {
    const r = studioRegistry();
    expect(r.sections().map((s) => s.id)).toEqual(['audio', 'keys', 'layout', 'agent', 'connect', 'sharing', 'sound']);
    expect(r.get('audio.count_in')?.def.label).toBe('Count-in');
  });

  it('validates by kind and says what would fit', () => {
    const r = new SettingsRegistry().register(demo());
    expect(validate(r.get('demo.size')!, 3)).toBe(3);
    expect(validate(studioRegistry().get('keys.velocity')!, 0.85)).toBe(0.85);
    expect(() => validate(r.get('demo.size')!, 3.5)).toThrow(/whole number/);
    expect(() => validate(r.get('demo.size')!, 99)).toThrow(/from 1 to 8/);
    expect(() => validate(r.get('demo.mode')!, 'c')).toThrow(/one of "a", "b"/);
    expect(() => validate(r.get('demo.on')!, 'yes')).toThrow(/true or false/);
  });

  it('keeps the audio horizon to its declared discrete choices', () => {
    const r = studioRegistry();
    const horizon = r.get('audio.horizon')!;
    expect([null, 150, 20].map((v) => validate(horizon, v))).toEqual([null, 150, 20]);
    expect(() => validate(horizon, 80)).toThrow(/one of null, 150, 20/);

    const kv = memoryKV();
    new Settings(r, kv).set('audio.horizon', 150);
    expect(new Settings(studioRegistry(), kv).get('audio.horizon')).toBe(150);
  });

  it('filters on label, help, id, section and keywords', () => {
    const r = studioRegistry();
    expect(matches(r.get('audio.horizon')!, 'latency')).toBe(true);
    expect(matches(r.get('audio.horizon')!, 'audio tight')).toBe(true);
    expect(matches(r.get('audio.horizon')!, 'velocity')).toBe(false);
  });
});

describe('settings store', () => {
  it('reads the default, keeps a change, and reads it back in a new session', () => {
    const { kv, s } = setup();
    expect(s.get('demo.size')).toBe(4);
    s.set('demo.size', 6);
    expect(JSON.parse(kv.getItem(SETTINGS_KEY)!)).toEqual({ 'demo.size': 6 });
    expect(new Settings(new SettingsRegistry().register(demo()), kv).get('demo.size')).toBe(6);
  });

  it('ignores a kept value its declaration no longer accepts', () => {
    const { s } = setup({ [SETTINGS_KEY]: JSON.stringify({ 'demo.size': 42 }) });
    expect(s.get('demo.size')).toBe(4);
  });

  it('lets an agent change only write settings, and tells it whose the others are', () => {
    const { s } = setup();
    expect(s.set('demo.size', 2, 'agent').now).toBe(2);
    expect(() => s.set('demo.mode', 'b', 'agent')).toThrow(/musician's to set \(SETTINGS › Demo › Mode, or the DEMO panel\)/);
    // A hidden setting does not exist for an agent: the message is the same as for a made-up id.
    expect(() => s.set('demo.secret', 2, 'agent')).toThrow(/there is no setting "demo.secret"/);
    expect(s.get('demo.mode')).toBe('a');
    expect(s.set('demo.secret', 2).now).toBe(2);
  });

  it('lists to agents only what they may see', () => {
    const { s } = setup();
    const ids = s.agentView().map((v) => v.id);
    expect(ids).toEqual(['demo.on', 'demo.size', 'demo.mode']);
    expect(s.agentView().find((v) => v.id === 'demo.mode')).toMatchObject({ access: 'read', options: ['a', 'b'], also_in: 'DEMO panel' });
  });

  it('remembers what an agent changed so the musician can put it back', () => {
    const { s } = setup();
    s.set('demo.on', true, 'agent');
    expect(s.byAgent.get('demo.on')).toMatchObject({ was: false, now: true });
    s.revert('demo.on');
    expect(s.get('demo.on')).toBe(false);
    expect(s.byAgent.has('demo.on')).toBe(false);
  });

  it('resets one setting or a whole section to the defaults', () => {
    const { s } = setup();
    s.set('demo.size', 7); s.set('demo.on', true);
    expect(s.reset('demo').map((c) => c.id).sort()).toEqual(['demo.on', 'demo.size']);
    expect(s.isDefault('demo.size') && s.isDefault('demo.on')).toBe(true);
  });

  it('goes through a binding: reads the live value, writes through it, and restores a kept value at bind', () => {
    const { s } = setup({ [SETTINGS_KEY]: JSON.stringify({ 'demo.size': 5 }) });
    let live: Value = 4;
    const writes: Value[] = [];
    s.bind('demo.size', { read: () => live, write: (v) => { writes.push(v); live = v; } });
    expect(writes).toEqual([5]);
    expect(s.get('demo.size')).toBe(5);
    live = 7; // changed by a contextual control
    s.persist('demo.size');
    expect(new Settings(new SettingsRegistry().register(demo()), (s as unknown as { kv: ReturnType<typeof memoryKV> }).kv).get('demo.size')).toBe(7);
  });

  it('leaves a kept value alone at bind when the owner restores it itself', () => {
    const { s } = setup({ [SETTINGS_KEY]: JSON.stringify({ 'demo.on': true }) });
    const writes: Value[] = [];
    s.bind('demo.on', { read: () => false, write: (v) => { writes.push(v); }, restore: false });
    expect(writes).toEqual([]);
    expect(s.kept('demo.on')).toBe(true);
  });

  it('hides a setting its binding says is unavailable, from the window, agents and set', () => {
    const { s } = setup();
    s.bind('demo.on', { available: () => false });
    expect(s.agentView().map((v) => v.id)).not.toContain('demo.on');
    expect(() => s.set('demo.on', true)).toThrow(/no setting/);
  });

  it('tells subscribers what changed, once per real change', () => {
    const { s } = setup();
    const seen: string[] = [];
    s.subscribe((c) => seen.push(`${c.id}:${String(c.was)}→${String(c.now)}:${c.actor}`));
    s.set('demo.on', true, 'agent');
    s.set('demo.on', true, 'agent');
    expect(seen).toEqual(['demo.on:false→true:agent']);
  });

  it('exports every value and imports them back, value by value', () => {
    const { s } = setup();
    s.set('demo.size', 3); s.set('demo.mode', 'b');
    const file = s.export();
    expect(file.values).toMatchObject({ 'demo.on': false, 'demo.size': 3, 'demo.mode': 'b', 'demo.secret': 1 });
    expect(Object.keys(file.values)).not.toContain('demo.panel');
    const other = setup().s;
    const r = other.import({ ...file, values: { ...file.values, 'demo.size': 99, 'demo.gone': 1 } });
    expect(other.get('demo.mode')).toBe('b');
    expect(r.skipped.map((x) => x.id).sort()).toEqual(['demo.gone', 'demo.size']);
    expect(() => other.import({ nope: true })).toThrow(/not a wubl settings file/);
  });
});

describe('slots keep today\'s keys and shapes', () => {
  it('reads and writes a raw key, a flag, a JSON key and one field of a JSON object', () => {
    const kv = memoryKV({ 'wubl.agentMode': 'assist', 'wubl.mcp': '1', 'wubl.agent.team': JSON.stringify({ max: 2, mode: 'read' }) });
    expect(raw('wubl.agentMode').read(kv)).toBe('assist');
    expect(flag('wubl.mcp').read(kv)).toBe(true);
    expect(flag('wubl.vault.skip', true).read(kv)).toBeUndefined();
    field('wubl.agent.team', 'max').write(kv, 6);
    expect(JSON.parse(kv.getItem('wubl.agent.team')!)).toEqual({ max: 6, mode: 'read' });
    json('wubl.x').write(kv, { a: 1 });
    expect(json('wubl.x').read(kv)).toEqual({ a: 1 });
    expect(raw('wubl.agent.budget', (s) => (s === 'auto' ? s : Number(s))).read(memoryKV({ 'wubl.agent.budget': '200' }))).toBe(200);
  });

  it('reads the preferences people already have', () => {
    const kv = memoryKV({
      'wubl.agentMode': 'autopilot', 'wubl.agent.budget': 'auto', 'wubl.agent.team': JSON.stringify({ max: 6, mode: 'read' }),
      'wubl.webmcp': '1', 'wubl.sound': JSON.stringify({ max_candidates: 3, max_cost_per_request: { USD: 0.5 } }),
    });
    const s = new Settings(studioRegistry(), kv);
    expect([s.get('agent.mode'), s.get('agent.budget'), s.get('agent.team_max'), s.get('agent.team_mode'), s.get('connect.webmcp')]).toEqual(['autopilot', 'auto', 6, 'read', true]);
    expect(s.get('sound.max_candidates')).toBe(3);
    expect(s.get('sound.max_cost_per_request')).toEqual({ USD: 0.5 });
    // The sound policy's other fields stay as they were when one changes.
    s.set('sound.keep_days', 3);
    expect(JSON.parse(kv.getItem('wubl.sound')!)).toEqual({ max_candidates: 3, max_cost_per_request: { USD: 0.5 }, keep_days: 3 });
  });
});

describe('the studio\'s declarations (guard)', () => {
  const r = studioRegistry();

  it('registers every section once', () => {
    expect(r.sections().length).toBe(SECTIONS.length);
  });

  it('gives every setting words, and every value a slot', () => {
    for (const s of r.all()) {
      expect(s.def.label.trim(), s.id).toBeTruthy();
      expect(s.def.help.length, `${s.id}: help`).toBeGreaterThan(8);
      if (hasValue(s.def)) expect(slotOf(s as never).key, s.id).toMatch(/^wubl\./);
    }
  });

  it('keeps the access the musician approved: agents write only working defaults', () => {
    const write = r.values().filter((s) => accessOf(s.def) === 'write').map((s) => s.id).sort();
    expect(write).toEqual(['audio.count_in', 'audio.horizon', 'audio.metronome', 'keys.octave', 'keys.velocity']);
    for (const id of ['agent.mode', 'agent.budget', 'agent.team_max', 'agent.team_mode', 'connect.webmcp', 'connect.mcp']) expect(accessOf(r.get(id)!.def), id).toBe('read');
    for (const s of r.values().filter((x) => x.section.id === 'sound')) expect(accessOf(s.def), s.id).toBe('hidden');
  });

  it('never puts two settings in one slot', () => {
    // Write a different marker through every slot into one store, then read each back: a shared slot loses one.
    const kv = memoryKV();
    for (const s of r.values()) slotOf(s).write(kv, `#${s.id}`);
    for (const s of r.values()) {
      const kept = kv.getItem(slotOf(s).key) ?? '';
      if (kept === '1' || kept === '0') continue; // a '1'/'0' flag can't hold a marker
      expect(kept, s.id).toContain(`#${s.id}`);
    }
  });
});
