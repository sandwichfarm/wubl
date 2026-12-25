import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PARITY } from '../../../apps/studio/src/agent/parity.ts';
import { checkPin, commonResult } from './bindings.mjs';

function state() {
  const s = window.__wubl;
  return JSON.stringify({
    project: s.project, openId: localStorage.getItem('wubl.openProject'), mode: s.agentMode, scope: s.agentScope,
    history: s.history.map(({ index, label, actor, state }) => ({ index, label, actor, state })),
    undo: s.undoCount, redo: s.redoCount,
    proposals: s.proposals.map(({ id, status, label, tracks, parts }) => ({ id, status, label, tracks, parts })),
    audition: s.audition?.id, clipboard: s.clipboard, regionClipboard: s.regionClipboard, paramClipboard: s.paramClipboard,
    selected: { track: s.track, scene: s.scene, chain: s.deviceSlot, page: s.page, bus: s.bus, region: s.region },
    controls: { metronome: s.metronome, octave: s.octave, velocity: s.velocity, horizon: s.studio.horizonLock, rec: s.rec, cue: s.cue },
    playing: s.studio.scheduler.playing,
    recording: { armed: s.armed, live: s.studio.live, takes: s.takes, phase: s.take?.phase },
    views: { right: s.rightView, centre: s.layout.centre.view, finder: s.finder, help: s.help },
    layout: s.layout, presets: s.userPresets, bottomHeight: localStorage.getItem('wubl.bottomH'),
    zoom: { across: s.timelineZoom.barPx !== null, follow: s.timelineZoom.follow }, automation: s.autoShown,
  });
}

// Preserve generated-ID prefixes, aliasing and every reference to an ID, including
// refs inside lock strings. Project creation must stay fixed for each project.
class Symbols {
  names = new Map();
  projects = new Map();
  freezes = new Map();
  dates = new Map();
  builds = new Map();

  project(id) {
    if (!/^p[0-9a-z]{12}$/.test(id)) return id;
    if (!this.projects.has(id)) this.projects.set(id, 'project#' + this.projects.size);
    return this.projects.get(id);
  }

  fixed(key, value) {
    assert.ok(Number.isSafeInteger(value) && value > 0);
    if (!this.dates.has(key)) this.dates.set(key, value);
    assert.equal(this.dates.get(key), value, 'Expected a stable creation time');
  }

  remember(value) {
    if (!value || typeof value !== 'object') return;
    const id = value.id;
    if (typeof id === 'string' && /-[0-9a-z]{9,}$/.test(id) && !this.names.has(id)) {
      this.names.set(id, id.slice(0, id.lastIndexOf('-')) + '#' + this.names.size);
    }
    for (const field of Object.values(value)) this.remember(field);
  }

  encode(current, result, instrument) {
    this.fixed(current.openId, current.project.meta.created);
    const iterations = new Map();
    const symbols = this;
    const json = JSON.stringify({ current, result }, function (k, v) {
      if (instrument && k === 'pin') {
        checkPin(this, instrument);
        return;
      }
      if (k === 'iterations' && Array.isArray(v) && /^obj-/.test(this.id)) {
        for (const attempt of v) iterations.set(attempt, this.id + '#' + attempt.n);
      }
      if (k === 'frozen' && v?.sample && !symbols.freezes.has(v.at)) {
        assert.ok(Number.isSafeInteger(v.at) && v.at > 0);
        symbols.freezes.set(v.at, '<freeze ' + symbols.freezes.size + '>');
      }
      if (k === 'at' && this.sample && this.frames && symbols.freezes.has(v)) return symbols.freezes.get(v);
      if (k === 'openId' || k === 'id') return symbols.project(v);
      if (k === 'created' && typeof v === 'number') {
        assert.ok([...symbols.dates.values()].includes(v));
        return '<project time>';
      }
      if (k === 'at' && (/^(var|note|obj)-/.test(this.id) || iterations.has(this))) {
        symbols.fixed(iterations.get(this) ?? this.id, v);
        return '<context time>';
      }
      if (k !== 'seconds_ago') return v;
      assert.ok(Number.isSafeInteger(v) && v >= 0);
      return '<history age>';
    });
    return json.replace(/sha256:[0-9a-f]{64}/g, id => this.builds.get(id) ?? id)
      .replace(/[a-z0-9-]+-[a-z0-9]{9,}/gi, id => this.names.get(id) ?? id);
  }
}

function registryRows(selector, actions) {
  const matches = PARITY.filter(row => row.tool === selector);
  if (!actions) {
    assert.equal(matches.length, 1, 'Name the exact action for ' + selector);
    return [PARITY.indexOf(matches[0]) + 1];
  }
  return [actions].flat().map(action => {
    const items = PARITY.filter(row => row.action === action && (!selector || row.tool === selector));
    assert.equal(items.length, 1, 'Expected one registry row for ' + action);
    return PARITY.indexOf(items[0]) + 1;
  });
}

// Only report known test arguments. Definition bodies, results, credential
// material and generated IDs never go into the replay reports.
function describe(selector, args) {
  const keys = ['action', 'id', 'track', 'chain', 'slot', 'scene', 'bar', 'at_bar', 'to', 'to_track',
    'to_slot', 'to_chain', 'name', 'module', 'param', 'shape', 'bpm', 'step', 'label', 'dry_run'];
  const fields = keys.filter(k => Object.hasOwn(args, k)).map(k => k + '=' + args[k]);
  return [selector, ...fields].join(' ');
}

export class Replay {
  steps = [];
  snapshots = [];
  symbols = new Symbols();
  extra = [];

  constructor(page, call, ported, instrument) {
    this.page = page;
    this.call = call;
    this.ported = ported;
    this.instrument = ported ? instrument : undefined;
  }

  async capture() {
    return JSON.parse(await this.page.evaluate(state));
  }

  async connected(on, web) {
    if (on && web) await this.mark('musician', 'Shift resumes suspended web audio', registryRows(null, 'Start audio'));
    const rows = registryRows(null, 'Connect an outside agent (WebMCP, MCP endpoint)');
    return this.mark('musician', (on ? 'Enable' : 'Disconnect') + ' the agent endpoint', rows);
  }

  async mark(kind, label, rows, result) {
    const current = await this.capture();
    this.symbols.remember(current);
    const snapshot = this.symbols.encode(current, this.ported ? commonResult(label, result) : result, this.instrument);
    this.snapshots.push(snapshot);
    const sha = createHash('sha256').update(snapshot).digest('hex');
    this.steps.push({ kind, label, rows, sha });
    return current;
  }

  async human(action, apply, detail = action, route = 'musician') {
    await apply();
    return this.mark(route, detail, registryRows(null, action));
  }

  async press(shortcut) {
    await this.page.evaluate(() => document.activeElement?.blur());
    await this.page.keyboard.press(shortcut);
  }

  shortcut(action, keys) {
    return this.human(action, () => this.press(keys), keys + ' · ' + action);
  }

  async find(label) {
    await this.press('ControlOrMeta+k');
    const dialog = this.page.getByRole('dialog', { name: 'Find' });
    await dialog.getByLabel('Find').fill(label);
    await dialog.getByText(label, { exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  }

  async setting(id, apply) {
    const [section] = id.split('.');
    await this.page.locator('[data-settings-open]').click();
    await this.page.locator('[data-settings-section="' + section + '"]').click();
    await apply(this.page.locator('[data-setting-row="' + id + '"]'));
    await this.page.getByRole('button', { name: 'Close settings' }).click();
    await this.page.locator('[data-settings]').waitFor({ state: 'detached' });
  }

  async run(selector, input = {}, actions, compare = result => result) {
    const [name, action] = selector.split('.');
    const result = await this.call(name, action ? { action, ...input } : input);
    assert.ok(!result.error, selector + ' failed: ' + result.error);
    assert.notEqual(result.ok, false, selector + ' refused: ' + result.reason);
    const label = input.id ? { ...input, id: this.symbols.project(input.id) } : input;
    await this.mark('tool', describe(selector, label), registryRows(selector, actions), compare(result));
    return result;
  }

  async denied(selector, input, pattern, detail) {
    const before = await this.capture();
    const [name, action] = selector.split('.');
    const result = await this.call(name, action ? { action, ...input } : input);
    const refusal = result.error ?? (result.ok === false ? result.reason : '');
    assert.match(refusal ?? '', pattern, detail + ' did not return the expected denial');
    const after = await this.capture();
    for (const key of ['project', 'openId', 'history', 'undo', 'redo', 'proposals', 'mode', 'scope', 'controls', 'playing']) {
      assert.deepEqual(after[key], before[key], detail + ' changed ' + key);
    }
    return result;
  }

  async refuse(selector, input, pattern, detail, related) {
    const result = await this.denied(selector, input, pattern, detail);
    const rows = new Set(related ? registryRows(null, related) : []);
    const matches = PARITY.filter(row => row.tool === selector);
    if (matches.length === 1) rows.add(PARITY.indexOf(matches[0]) + 1);
    const label = input.id ? { ...input, id: this.symbols.project(input.id) } : input;
    await this.mark('denial', describe(selector, label) + ' · ' + detail, [...rows], result);
  }

  async candidateDenial(selector, input, pattern, detail) {
    if (!this.ported) return;
    await this.denied(selector, input, pattern, detail);
    this.extra.push({ after: this.steps.length, selector, detail });
  }
}
