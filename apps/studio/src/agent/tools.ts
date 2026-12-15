/**
 * The studio's agent tools, defined once. Three adapters expose them: the studio's own agent (the Claude API,
 * browser and desktop), WebMCP (browser only, experimental) and the desktop's local MCP endpoint.
 *
 * Every handler validates its own input: a connected agent is not the UI, and Store methods trust their callers.
 * Tracks, chain slots, clip slots and scenes are numbered from 1 here, as the musician sees them.
 */
import { PPQ, SCENES, TICKS_PER_BAR, TRACKS, type DeviceRef, type Note } from '@wubl/engine';
import type { Hello } from '@wubl/protocol';
import { BUNDLED_DEVICES } from '../generated/devices.ts';
import { isLocalKind, moduleHtml } from '../modules.ts';
import type { Store } from '../state.svelte.ts';
import { MODULE_GUIDE } from './prompt.ts';

export interface JsonSchema { readonly type: 'object'; readonly properties: Record<string, unknown>; readonly required?: readonly string[]; readonly additionalProperties?: boolean }

export interface AgentTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
  /** Only reads the session. */
  readonly readOnly?: boolean;
  /** Runs code the studio didn't ship (sandboxed and quarantined, but still worth a human's yes). */
  readonly consequential?: boolean;
  run(store: Store, input: Record<string, unknown>): Promise<unknown> | unknown;
}

/** A tool's input was wrong: the message goes back to the agent so it can fix the call. */
export class ToolError extends Error {}

const obj = (properties: Record<string, unknown>, required: string[] = []): JsonSchema => ({ type: 'object', properties, required, additionalProperties: false });
const intIn = (v: unknown, lo: number, hi: number, what: string): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new ToolError(`${what} must be a whole number from ${lo} to ${hi}`);
  return v;
};
const numIn = (v: unknown, lo: number, hi: number, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new ToolError(`${what} must be a number from ${lo} to ${hi}`);
  return v;
};
const str = (v: unknown, what: string, max = 200_000): string => {
  if (typeof v !== 'string' || !v.trim()) throw new ToolError(`${what} must be a non-empty string`);
  if (v.length > max) throw new ToolError(`${what} is too long (${v.length} > ${max} characters)`);
  return v;
};
const opt = <T>(v: unknown, f: (v: unknown) => T): T | undefined => (v === undefined || v === null ? undefined : f(v));
const track0 = (v: unknown) => intIn(v, 1, TRACKS, 'track') - 1;
const slot0 = (v: unknown) => intIn(v, 1, SCENES, 'slot') - 1;
const beats = (ticks: number) => Math.round((ticks / PPQ) * 1000) / 1000;

function titleOf(store: Store, kind: string): string {
  return BUNDLED_DEVICES.find((d) => d.id === kind)?.title ?? store.loaded.find((m) => m.address === kind)?.title ?? kind;
}

function helloOf(store: Store, ref: DeviceRef): Hello | null {
  return store.hello(ref) ?? store.studio.helloOfKind(ref.kind) ?? null;
}

function moduleAt(store: Store, track: number, chain: number): DeviceRef {
  const t = store.project.tracks[track]!;
  const ref = chain === 0 ? t.instrument : t.effects[chain - 1];
  if (!ref) throw new ToolError(`track ${track + 1} has no module in chain slot ${chain}${chain === 0 ? ' (no instrument)' : ''}`);
  return ref;
}

function moduleSummary(store: Store, ref: DeviceRef, chain: number) {
  const info = store.devices.find((d) => d.instanceId === ref.id);
  const hello = helloOf(store, ref);
  return {
    chain, module: ref.kind, title: hello?.name ?? titleOf(store, ref.kind), status: info?.status ?? 'loading',
    ...(ref.bypass ? { bypassed: true } : {}),
    ...(hello?.voices ? { voices: hello.voices.map((v, i) => `${36 + i} ${v}`) } : {}),
  };
}

function availableModules(store: Store) {
  return [
    ...BUNDLED_DEVICES.map((d) => ({ module: d.id, title: d.title, role: d.role, source: 'bundled' })),
    ...store.loaded.map((m) => ({ module: m.address, title: m.title, role: m.role, source: m.local ? 'written' : 'loaded' })),
  ];
}

async function waitStreaming(store: Store, track: number, chain: number, ms = 6000): Promise<string> {
  const end = performance.now() + ms;
  for (;;) {
    const ref = store.project.tracks[track]?.[chain === 0 ? 'instrument' : 'effects'];
    const r = chain === 0 ? (ref as DeviceRef | null) : (ref as readonly DeviceRef[])[chain - 1];
    const st = r ? store.devices.find((d) => d.instanceId === r.id)?.status : undefined;
    if (st === 'streaming' || st === 'stopped' || performance.now() > end) return st ?? 'loading';
    await new Promise((res) => setTimeout(res, 50));
  }
}

const installed = (store: Store, r: Awaited<ReturnType<Store['loadBytes']>>) => (r.ok
  ? { ok: true, module: r.kind, title: r.title, role: r.role, track: r.track + 1, peak: Math.round((r.peak ?? 0) * 1000) / 1000, params: r.params, note: r.peak === 0 ? 'it made no sound when played: check it' : undefined }
  : { ok: false, reason: r.reason, verdict: r.compatible ? 'a wubl module, but it failed the check' : 'not a wubl module', fix: 'fix the code and try again' });

export const TOOLS: readonly AgentTool[] = [
  {
    name: 'get_session',
    description: 'Read the session: tempo, transport, each track with its modules (instrument at chain slot 0, effects at 1–2), mix settings and clips, and what is selected.',
    inputSchema: obj({}),
    readOnly: true,
    run(store) {
      const p = store.project;
      return {
        bpm: p.bpm, playing: store.playing, selected: { track: store.track + 1, slot: store.scene + 1 },
        tracks: p.tracks.map((t, i) => ({
          track: i + 1, name: t.name, volume_db: t.volume, pan: t.pan, mute: t.mute, solo: t.solo,
          playing_slot: store.tracks[i]?.slot != null ? store.tracks[i]!.slot! + 1 : null,
          instrument: t.instrument ? moduleSummary(store, t.instrument, 0) : null,
          effects: t.effects.map((e, j) => moduleSummary(store, e, j + 1)),
          clips: t.slots.flatMap((c, s) => (c ? [{ slot: s + 1, name: c.name, bars: c.lengthTicks / TICKS_PER_BAR, notes: c.notes.length }] : [])),
        })),
        scenes: p.scenes.map((s, i) => ({ scene: i + 1, name: s.name })),
      };
    },
  },
  {
    name: 'list_modules',
    description: 'List the modules that can be put on a track: the bundled ones, ones loaded by address and ones written in this studio. Use the `module` value with add_module.',
    inputSchema: obj({}),
    readOnly: true,
    run: (store) => ({ modules: availableModules(store) }),
  },
  {
    name: 'describe_module',
    description: 'List a module\'s parameters (id, range, unit, options, current value) and pages. chain 0 is the instrument, 1–2 the effects.',
    inputSchema: obj({ track: { type: 'integer', minimum: 1, maximum: TRACKS }, chain: { type: 'integer', minimum: 0, maximum: 2 } }, ['track', 'chain']),
    readOnly: true,
    run(store, a) {
      const ref = moduleAt(store, track0(a.track), intIn(a.chain, 0, 2, 'chain'));
      const h = helloOf(store, ref);
      if (!h) throw new ToolError('the module has not started yet: try again in a moment');
      return {
        module: ref.kind, title: h.name, role: h.role,
        params: h.params.map((p) => ({ id: p.id, name: p.name, min: p.min, max: p.max, value: store.paramValue(ref, p), ...(p.unit ? { unit: p.unit } : {}), ...(p.options ? { options: p.options } : {}) })),
        pages: h.pages.map((pg) => ({ name: pg.name, params: pg.params })),
      };
    },
  },
  {
    name: 'add_module',
    description: 'Put a module on a track. An instrument replaces the track\'s instrument; an effect is added after the others (two at most). `module` is a value from list_modules.',
    inputSchema: obj({ track: { type: 'integer', minimum: 1, maximum: TRACKS }, module: { type: 'string' } }, ['track', 'module']),
    async run(store, a) {
      const track = track0(a.track);
      const kind = str(a.module, 'module', 400).trim();
      const m = availableModules(store).find((x) => x.module === kind);
      if (!m) throw new ToolError(`no module "${kind}": call list_modules`);
      const t = store.project.tracks[track]!;
      if (m.role === 'effect' && t.effects.length >= 2) throw new ToolError(`track ${track + 1} already has two effects: remove one first`);
      const chain = m.role === 'instrument' ? 0 : t.effects.length + 1;
      const before = new Set([t.instrument, ...t.effects].filter(Boolean).map((d) => d!.id));
      store.addModuleAt(kind, { track, slot: chain });
      const after = store.project.tracks[track]!;
      const added = [after.instrument, ...after.effects].find((d) => d && !before.has(d.id) && d.kind === kind);
      if (!added) throw new ToolError(`could not put ${m.title} on track ${track + 1}`);
      return { ok: true, track: track + 1, chain, title: m.title, status: await waitStreaming(store, track, chain) };
    },
  },
  {
    name: 'remove_module',
    description: 'Remove a module from a track. chain 0 is the instrument, 1–2 the effects.',
    inputSchema: obj({ track: { type: 'integer', minimum: 1, maximum: TRACKS }, chain: { type: 'integer', minimum: 0, maximum: 2 } }, ['track', 'chain']),
    run(store, a) {
      const track = track0(a.track);
      const chain = intIn(a.chain, 0, 2, 'chain');
      moduleAt(store, track, chain);
      store.removeDevice(track, chain);
      return { ok: true };
    },
  },
  {
    name: 'set_param',
    description: 'Set a module parameter in its own units (Hz, ms, an option index…). The value is clamped to the parameter\'s range. Use describe_module for ids and ranges.',
    inputSchema: obj({ track: { type: 'integer', minimum: 1, maximum: TRACKS }, chain: { type: 'integer', minimum: 0, maximum: 2 }, param: { type: 'string' }, value: { type: 'number' } }, ['track', 'chain', 'param', 'value']),
    run(store, a) {
      const ref = moduleAt(store, track0(a.track), intIn(a.chain, 0, 2, 'chain'));
      const h = helloOf(store, ref);
      const spec = h?.params.find((p) => p.id === a.param);
      if (!spec) throw new ToolError(`no param "${String(a.param)}"${h ? `; it has ${h.params.map((p) => p.id).join(', ')}` : ' (the module has not started yet)'}`);
      const v = Math.min(spec.max, Math.max(spec.min, numIn(a.value, -1e9, 1e9, 'value')));
      store.setParam(ref.id, spec.id, spec.options || spec.step === 1 ? Math.round(v) : v);
      return { ok: true, param: spec.id, value: store.paramValue(store.findDevice(ref.id)?.ref ?? ref, spec) };
    },
  },
  {
    name: 'set_track',
    description: 'Change a track\'s name, volume (dB, -70 to 6), pan (-1 left to 1 right), mute or solo.',
    inputSchema: obj({ track: { type: 'integer', minimum: 1, maximum: TRACKS }, name: { type: 'string' }, volume_db: { type: 'number' }, pan: { type: 'number' }, mute: { type: 'boolean' }, solo: { type: 'boolean' } }, ['track']),
    run(store, a) {
      const track = track0(a.track);
      const name = opt(a.name, (v) => str(v, 'name', 12));
      const volume = opt(a.volume_db, (v) => numIn(v, -70, 6, 'volume_db'));
      const pan = opt(a.pan, (v) => numIn(v, -1, 1, 'pan'));
      const bool = (v: unknown, w: string) => { if (typeof v !== 'boolean') throw new ToolError(`${w} must be true or false`); return v; };
      const mute = opt(a.mute, (v) => bool(v, 'mute'));
      const solo = opt(a.solo, (v) => bool(v, 'solo'));
      if (name) store.renameTrack(track, name);
      store.editTrack(track, (t) => ({ ...t, ...(volume !== undefined ? { volume } : {}), ...(pan !== undefined ? { pan } : {}), ...(mute !== undefined ? { mute } : {}), ...(solo !== undefined ? { solo } : {}) }));
      const t = store.project.tracks[track]!;
      return { ok: true, name: t.name, volume_db: t.volume, pan: t.pan, mute: t.mute, solo: t.solo };
    },
  },
  {
    name: 'write_clip',
    description: 'Write the notes of a clip in a track\'s slot, making the clip if the slot is empty. Notes start and last in beats (quarter notes) from the clip start; pitch is MIDI 0–127 (drums: 36 + voice); velocity 0–1. Replaces the clip\'s notes.',
    inputSchema: obj({
      track: { type: 'integer', minimum: 1, maximum: TRACKS }, slot: { type: 'integer', minimum: 1, maximum: SCENES },
      bars: { type: 'integer', minimum: 1, maximum: 16 },
      notes: { type: 'array', maxItems: 1024, items: obj({ start: { type: 'number', minimum: 0 }, length: { type: 'number', exclusiveMinimum: 0 }, pitch: { type: 'integer', minimum: 0, maximum: 127 }, velocity: { type: 'number', minimum: 0, maximum: 1 } }, ['start', 'length', 'pitch']) },
    }, ['track', 'slot', 'bars', 'notes']),
    run(store, a) {
      const track = track0(a.track);
      const slot = slot0(a.slot);
      const bars = intIn(a.bars, 1, 16, 'bars');
      if (!Array.isArray(a.notes) || a.notes.length > 1024) throw new ToolError('notes must be a list of at most 1024 notes');
      const len = bars * TICKS_PER_BAR;
      const notes: Note[] = a.notes.map((n: Record<string, unknown>, i: number) => {
        if (typeof n !== 'object' || n === null) throw new ToolError(`note ${i + 1} must be an object`);
        const tick = Math.round(numIn(n.start, 0, bars * 4, `note ${i + 1} start`) * PPQ);
        if (tick >= len) throw new ToolError(`note ${i + 1} starts at or after the clip's end (${bars * 4} beats)`);
        const dur = Math.max(1, Math.min(len - tick, Math.round(numIn(n.length, 0.001, 64, `note ${i + 1} length`) * PPQ)));
        return { tick, dur, pitch: intIn(n.pitch, 0, 127, `note ${i + 1} pitch`), vel: n.velocity === undefined ? 0.8 : numIn(n.velocity, 0, 1, `note ${i + 1} velocity`) };
      });
      notes.sort((x, y) => x.tick - y.tick || x.pitch - y.pitch);
      if (!store.project.tracks[track]!.slots[slot]) store.createClip(track, slot, bars);
      else store.setClipBarsAt(track, slot, bars);
      store.setClipNotes(track, slot, () => notes);
      const c = store.project.tracks[track]!.slots[slot]!;
      return { ok: true, track: track + 1, slot: slot + 1, clip: c.name, bars: c.lengthTicks / TICKS_PER_BAR, notes: c.notes.length };
    },
  },
  {
    name: 'read_clip',
    description: 'Read the notes of the clip in a track\'s slot, in beats.',
    inputSchema: obj({ track: { type: 'integer', minimum: 1, maximum: TRACKS }, slot: { type: 'integer', minimum: 1, maximum: SCENES } }, ['track', 'slot']),
    readOnly: true,
    run(store, a) {
      const c = store.project.tracks[track0(a.track)]!.slots[slot0(a.slot)];
      if (!c) return { empty: true };
      return { name: c.name, bars: c.lengthTicks / TICKS_PER_BAR, notes: c.notes.map((n) => ({ start: beats(n.tick), length: beats(n.dur), pitch: n.pitch, velocity: n.vel })) };
    },
  },
  {
    name: 'transport',
    description: 'Run the transport: play or stop, launch a clip (track + slot) or a scene, stop every clip, or set the tempo.',
    inputSchema: obj({
      action: { type: 'string', enum: ['play', 'stop', 'launch_clip', 'launch_scene', 'stop_clips', 'tempo'] },
      track: { type: 'integer', minimum: 1, maximum: TRACKS }, slot: { type: 'integer', minimum: 1, maximum: SCENES },
      scene: { type: 'integer', minimum: 1, maximum: SCENES }, bpm: { type: 'number', minimum: 20, maximum: 300 },
    }, ['action']),
    run(store, a) {
      switch (a.action) {
        // The scheduler's own state, not the UI's (which updates once a frame): calls can come back to back.
        case 'play': if (!store.studio.scheduler.playing) store.togglePlay(); break;
        case 'stop': if (store.studio.scheduler.playing) store.togglePlay(); break;
        case 'launch_clip': {
          const track = track0(a.track), slot = slot0(a.slot);
          if (!store.project.tracks[track]!.slots[slot]) throw new ToolError(`track ${track + 1} slot ${slot + 1} is empty`);
          void store.studio.resume();
          store.studio.scheduler.launch(track, slot);
          break;
        }
        case 'launch_scene': store.launchScene(intIn(a.scene, 1, SCENES, 'scene') - 1); break;
        case 'stop_clips': store.stopAll(); break;
        case 'tempo': store.setBpm(numIn(a.bpm, 20, 300, 'bpm')); break;
        default: throw new ToolError('action must be play, stop, launch_clip, launch_scene, stop_clips or tempo');
      }
      return { ok: true, bpm: store.project.bpm, playing: store.studio.scheduler.playing };
    },
  },
  {
    name: 'create_module',
    description: `Write a new module (instrument or effect) as plain JavaScript and put it on a track. The studio wraps the code with its device SDK, starts it in quarantine, plays it once, and only then places it. If it is refused, the reason comes back: fix the code and call again.\n\n${MODULE_GUIDE}`,
    inputSchema: obj({ name: { type: 'string', maxLength: 24 }, code: { type: 'string' }, track: { type: 'integer', minimum: 1, maximum: TRACKS } }, ['name', 'code']),
    consequential: true,
    async run(store, a) {
      const name = str(a.name, 'name', 24).trim();
      const code = str(a.code, 'code', 400_000);
      const track = opt(a.track, track0);
      return installed(store, await store.loadBytes(moduleHtml(name, code), { title: name, track }));
    },
  },
  {
    name: 'load_module',
    description: 'Load a module someone built: either a published address (naddr1… / nevent1…) or the complete single-file HTML of a module. It is checked in quarantine (and played once, for HTML) before it goes on a track. Anything that fails is refused with the reason.',
    inputSchema: obj({ address: { type: 'string' }, html: { type: 'string' }, title: { type: 'string', maxLength: 24 }, track: { type: 'integer', minimum: 1, maximum: TRACKS } }),
    consequential: true,
    async run(store, a) {
      const track = opt(a.track, track0);
      if (typeof a.html === 'string') {
        const html = str(a.html, 'html', 8 * 1024 * 1024);
        return installed(store, await store.loadBytes(html, { title: opt(a.title, (v) => str(v, 'title', 24)), track }));
      }
      const address = str(a.address, 'address (or html)', 2000).trim();
      if (isLocalKind(address)) throw new ToolError('that is a module already in this studio: use add_module');
      if (track !== undefined) store.track = track;
      const ok = await store.loadAddress(address);
      return ok ? { ok: true, message: store.load?.msg, detail: store.load?.sub } : { ok: false, reason: store.load?.sub ?? 'refused', verdict: store.load?.msg };
    },
  },
];

/** Run a tool by name; errors come back as `{ error }` so every adapter can hand them to the agent. */
export async function runTool(store: Store, name: string, input: unknown): Promise<{ ok: true; result: unknown } | { ok: false; error: string }> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { ok: false, error: `no tool "${name}"` };
  if (input !== undefined && (typeof input !== 'object' || input === null || Array.isArray(input))) return { ok: false, error: 'input must be an object' };
  try {
    const args = (input ?? {}) as Record<string, unknown>;
    // One call is one undo step, marked as the agent's, whatever it changes.
    const result = tool.readOnly ? await tool.run(store, args) : await store.transact(() => tool.run(store, args), { actor: 'agent' });
    return { ok: true, result };
  } catch (e) {
    if (e instanceof ToolError) return { ok: false, error: e.message };
    console.warn('[wubl] agent tool failed', name, e);
    return { ok: false, error: `${name} failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}
