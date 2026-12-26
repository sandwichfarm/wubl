import { MEMORY_TOOLS } from './tools-memory.ts';
import { LISTEN_TOOLS } from './tools-listen.ts';
import { COMPOSITION_SCRIPT_TOOLS } from './tools-composition-script.ts';
/**
 * The studio's agent tools, defined once. Three adapters expose them: the studio's own agent (the Claude API,
 * browser and desktop), WebMCP (browser only, experimental) and the desktop's local MCP endpoint.
 *
 * Every handler validates its own input: a connected agent is not the UI, and Store methods trust their callers.
 * Tracks, chain slots, clip slots and scenes are numbered from 1 here, as the musician sees them.
 */
import { PROPOSAL_TOOLS } from './tools-proposals.ts';
import { MAX_RETURNS, RETURN_NAMES, chainCapacity, chainEffects, chainInstrument, clipBars, emptyClip, isBus, returnsOf, PPQ, SCENES, TICKS_PER_BAR, MAX_CLIP_BARS, MAX_TRACKS, METER_UNITS, meterBar, validMeter, type Meter, type DeviceRef, type Note } from '@wubl/engine';
import { BUNDLED_DEVICES } from '../generated/devices.ts';
import { isLocalKind } from '../modules.ts';
import { consumeSwitchApproval } from './module-revisions.ts';
import { samePin } from '../module-kind.ts';
import { authorModule, copyRefusal, FORMAT, instanceHello } from './module-authoring.ts';
import type { Store } from '../state.svelte.ts';
import { MODULE_GUIDE } from './prompt.ts';
import { MAX_CHAIN, barTicks, beats, bindProject, bool, intIn, mediaOf, numIn, obj, opt, slot0, str, ToolError, track0, type AgentTool, type Media } from './args.ts';
import { offersOf, type ChatActionRef } from '../chat-actions/registry.ts';
import { LIBRARY_TOOLS } from './tools-library.ts';
import { STUDIO_TOOLS } from './tools-studio.ts';
import { ARRANGE_TOOLS } from './tools-arrange.ts';
import { AUDIO_TOOLS, audioOut } from './tools-audio.ts';
import { LEVEL_TOOLS } from './tools-levels.ts';
import { BATCH_TOOLS } from './tools-batch.ts';
import { isDryRun } from './dry-run.ts';
import { checkLiveAction } from './live-tools.ts';
import { CONTEXT_TOOLS } from './tools-context.ts';
import { EARS_TOOLS } from './tools-ears.ts';
import { OBJECTIVE_TOOLS } from './tools-objective.ts';
import { HEALTH_TOOLS } from './tools-health.ts';
import { COMPOSE_TOOLS } from './tools-compose.ts';
import { outputLabel, RETURN_TOOLS } from './tools-structure.ts';
import { WORKBENCH_TOOLS } from './tools-workbench.ts';
import { SOUND_READ, SOUND_TOOLS } from './tools-sound.ts';
import { DELEGATE_TOOLS } from './tools-delegate.ts';
import { PERFORMANCE_TOOLS, performanceOut } from './tools-performance.ts';
import { SETTINGS_TOOLS } from './tools-settings.ts';
import { bindReturns, busesOut, CHAIN_ARG, chain0, chainLabel, chainWords, latencyMs, moduleIn, sendsOut, setStrip, STRIP_ARG, stripOut } from './routing.ts';

export { ToolError, type AgentTool, type JsonSchema, type Media } from './args.ts';

function titleOf(store: Store, kind: string): string {
  return BUNDLED_DEVICES.find((d) => d.id === kind)?.title ?? store.loaded.find((m) => m.address === kind)?.title ?? kind;
}

// A greeting alone cannot tell the historical direct route from standalone FLOW.
function upgradeHint(store: Store, ref: DeviceRef) {
  const live = store.studio.deviceInfo(ref.id);
  if (live?.kind !== ref.kind || live.status === 'stopped' || !live.hello) return;
  const { pin } = live;
  if (pin?.protocol === 'flow' || ref.pin?.protocol === 'flow') return;
  if (ref.pin && !samePin(pin, ref.pin)) return;
  const transport = live.hello.transport;
  if (!pin && transport !== 'legacy') return;
  const source = isLocalKind(ref.kind)
    ? 'Check get_module_source for editable code.'
    : 'Check get_module_source or ask for editable source. Preserve the signed original.';
  const route = transport === 'flow' ? 'Historical direct binding' : 'Guest compatibility adapter';
  return {
    transport, ...(pin ? { binding: pin.protocol, hash: pin.hash, event_id: pin.eventId } : {}),
    upgrade: `${route} active. ${source} Get explicit consent to make a separate FLOW fork. Compare it before offering a switch.`,
  };
}

/** `track` is a chain index: a track 0–31, a return RETURN_A.. or the master chain MASTER_CHAIN. */
function moduleAt(store: Store, track: number, chain: number): DeviceRef {
  return moduleIn(store.project, track, chain);
}

function moduleSummary(store: Store, ref: DeviceRef, chain: number) {
  const error = copyRefusal(ref);
  if (error !== undefined) return { chain, module: ref.kind, title: ref.kind, status: 'stopped', error };
  const info = store.devices.find((d) => d.instanceId === ref.id);
  const hello = instanceHello(store, ref);
  return {
    chain, module: ref.kind, title: hello?.name ?? titleOf(store, ref.kind), status: info?.status ?? 'loading',
    ...upgradeHint(store, ref),
    ...(ref.bypass ? { bypassed: true } : {}),
    ...(chain > 0 && ref.mix !== undefined ? { mix: ref.mix } : {}),
    ...(chain > 0 && ref.ms ? { mode: ref.ms } : {}),
    ...(hello?.latency ? { latency_frames: hello.latency } : {}),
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
  if (isDryRun(store)) return 'checked';
  const end = performance.now() + ms;
  for (;;) {
    const r = chain === 0 ? chainInstrument(store.project, track) : chainEffects(store.project, track)?.[chain - 1];
    const st = r ? store.devices.find((d) => d.instanceId === r.id)?.status : undefined;
    if (st === 'streaming' || st === 'stopped' || performance.now() > end) return st ?? 'loading';
    await new Promise((res) => setTimeout(res, 50));
  }
}

/** write_clip's per-note values: `{ id: value }` (note fx ids or `p:<param>`), as read_clip shows them. */
function noteFxIn(v: unknown, i: number): { fx?: { id: string; value: number }[] } {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw new ToolError(`note ${i + 1} fx must be an object { id: value }`);
  const fx = Object.entries(v as Record<string, unknown>).map(([id, value]) => {
    if (!id || id.length > 64) throw new ToolError(`note ${i + 1} fx: bad id "${id}"`);
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new ToolError(`note ${i + 1} fx ${id} must be a number`);
    return { id, value };
  });
  if (fx.length > 32) throw new ToolError(`note ${i + 1}: at most 32 fx`);
  return fx.length ? { fx } : {};
}

const clipTrack = { type: 'integer', minimum: 1, maximum: MAX_TRACKS };
const clipSlot = { type: 'integer', minimum: 1, maximum: SCENES };
const clipRegion = { type: 'string', maxLength: 80 };

function timelineClip(store: Store, track: number, id: unknown) {
  const name = str(id, 'region', 80);
  const r = store.arrangement.lanes[track]?.find((x) => x.id === name);
  if (!r?.clip) throw new ToolError('region must be the id of an independent timeline clip (get_timeline lists them)');
  return { region: r, clip: r.clip };
}

const SEND = { type: ['object', 'null'], properties: { db: { type: ['number', 'null'], minimum: -70, maximum: 6 }, pre: { type: 'boolean' } }, additionalProperties: false };

const installed = (store: Store, r: Awaited<ReturnType<Store['loadBytes']>>) => (r.ok
  ? { ok: true, module: r.kind, title: r.title, role: r.role, track: r.track + 1, peak: Math.round((r.peak ?? 0) * 1000) / 1000, params: r.params, note: r.peak === 0 ? 'it made no sound when played: check it' : undefined }
  : { ok: false, reason: r.reason, verdict: r.compatible ? 'a wubl module, but it failed the check' : 'not a wubl module', fix: 'fix the code and try again' });

export const TOOLS: readonly AgentTool[] = [
  {
    name: 'get_session',
    description: `Read the session: tempo, transport, each track (up to ${MAX_TRACKS}; a group is a track with group: true, no instrument and no clips) with its modules (instrument at chain slot 0, effects at 1–${MAX_CHAIN}), mix settings, strip tone and width (hpf_hz, lpf_hz, width; shown only when set), output (a group's track number or "master"), frozen (when it plays a frozen render), sends to every return (dB, pre or post fader; null = off) and clips; for a group, the tracks in it; every return, "A".."${RETURN_NAMES[MAX_RETURNS - 1]}" (volume, pan, mute, solo, tone, effects, which tracks feed them); the master chain (volume and effects); and what is selected. An effect shows mix (dry/wet 0..1) and mode ("mid" / "side") when not full-wet stereo. latency_frames / latency_ms (at 48 kHz) appear on a module, a chain and the whole mix (mix_latency_*) when its modules declare latency: the studio delays the other strips to line them up.`,
    inputSchema: obj({}),
    readOnly: true,
    run(store) {
      const p = store.project;
      const lat = (c: number) => store.chainLatency(c);
      const ml = store.studio.mixLatency;
      return {
        bpm: p.bpm, playing: store.playing, selected: { track: store.track + 1, slot: store.scene + 1 },
        ...(ml > 0 ? { mix_latency_frames: ml, mix_latency_ms: latencyMs(ml) } : {}),
        tracks: p.tracks.map((t, i) => ({
          track: i + 1, name: t.name, ...(t.group ? { group: true, members: p.tracks.flatMap((_, j) => (outputLabel(p, j) === i + 1 ? [j + 1] : [])) } : {}),
          output: outputLabel(p, i), ...(t.frozen ? { frozen: { frames: t.frozen.frames, ...(t.frozen.at ? { at: new Date(t.frozen.at).toISOString() } : {}) } } : {}),
          volume_db: t.volume, pan: t.pan, mute: t.mute, solo: t.solo, ...stripOut(t, lat(i)),
          playing_slot: store.tracks[i]?.slot != null ? store.tracks[i]!.slot! + 1 : null,
          instrument: t.instrument ? moduleSummary(store, t.instrument, 0) : null,
          effects: t.effects.map((e, j) => moduleSummary(store, e, j + 1)),
          sends: sendsOut(t, p),
          clips: t.slots.flatMap((c, s) => (c ? [{ slot: s + 1, name: c.name, bars: clipBars(c), ...(c.meter ? { meter: c.meter } : {}), notes: c.notes.length, ...(c.audio ? { audio: true } : {}) }] : [])),
        })),
        ...busesOut(p, (e, chain) => moduleSummary(store, e, chain), lat),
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
    description: `List a module's parameters (id, range, unit, options, current value) and pages. chain 0 is the instrument, 1–${MAX_CHAIN} the effects. track is a track from 1, a return "A".."H" or "master" (effects only: chain 1–${MAX_CHAIN}). note_fx: per-note values the instrument takes (write_pattern fx sets them per note). performance (instruments that describe themselves): the current model and identity, range (comfortable part too), articulations (articulation_fx: the note fx that asks for one), expression controls, performer modes (and the current one), physical polyphony, and reports: true when it reports what it inferred, adjusted or could not play (check_performance).`,
    inputSchema: obj({ track: CHAIN_ARG, chain: { type: 'integer', minimum: 0, maximum: MAX_CHAIN } }, ['track', 'chain']),
    readOnly: true,
    run(store, a) {
      const ref = moduleAt(store, chain0(a.track), intIn(a.chain, 0, MAX_CHAIN, 'chain'));
      const h = instanceHello(store, ref);
      if (!h) throw new ToolError('the module has not started yet: try again in a moment');
      return {
        module: ref.kind, title: h.name, role: h.role,
        ...upgradeHint(store, ref),
        params: h.params.map((p) => ({ id: p.id, name: p.name, min: p.min, max: p.max, value: store.paramValue(ref, p), ...(p.unit ? { unit: p.unit } : {}), ...(p.options ? { options: p.options } : {}) })),
        pages: h.pages.map((pg) => ({ name: pg.name, params: pg.params })),
        ...(h.noteFx?.length ? { note_fx: h.noteFx.map((f) => ({ id: f.id, name: f.name, min: f.min, max: f.max, default: f.default, ...(f.options ? { options: f.options } : {}), ...(f.unit ? { unit: f.unit } : {}) })) } : {}),
        ...((): { performance?: unknown } => {
          const perf = performanceOut(h, (id) => { const p = h.params.find((x) => x.id === id); return p ? store.paramValue(ref, p) : undefined; });
          return perf ? { performance: perf } : {};
        })(),
      };
    },
  },
  {
    name: 'add_module',
    description: `Put a module on a track, a return ("A".."H") or the master chain ("master"). An instrument replaces the track's instrument; an effect is added after the others (${MAX_CHAIN} at most). Groups take effects only. Returns and the master take effects only. \`module\` is a value from list_modules.`,
    inputSchema: obj({ track: CHAIN_ARG, module: { type: 'string' } }, ['track', 'module']),
    async run(store, a) {
      const track = chain0(a.track);
      const kind = str(a.module, 'module', 400).trim();
      const m = availableModules(store).find((x) => x.module === kind);
      if (!m) throw new ToolError(`no module "${kind}": call list_modules`);
      if (m.role === 'instrument' && isBus(track)) throw new ToolError(`${chainWords(track)} takes effects only: ${m.title} is an instrument`);
      const fx = chainEffects(store.project, track) ?? [];
      if (m.role === 'effect' && fx.length >= chainCapacity(track)) throw new ToolError(`${chainWords(track)} already has ${chainCapacity(track)} effects: remove one first`);
      const chain = m.role === 'instrument' ? 0 : fx.length + 1;
      const ids = () => [chainInstrument(store.project, track), ...(chainEffects(store.project, track) ?? [])].filter((d): d is DeviceRef => !!d);
      const before = new Set(ids().map((d) => d.id));
      store.addModuleAt(kind, { track, slot: chain });
      const added = ids().find((d) => !before.has(d.id) && d.kind === kind);
      if (!added) throw new ToolError(`could not put ${m.title} on ${chainWords(track)}${store.status ? `: ${store.status}` : ''}`);
      return { ok: true, track: chainLabel(track), chain, title: m.title, status: await waitStreaming(store, track, chain) };
    },
  },
  {
    name: 'remove_module',
    description: `Remove a module from a track, a return ("A".."H") or the master chain ("master"). chain 0 is the instrument, 1–${MAX_CHAIN} the effects.`,
    inputSchema: obj({ track: CHAIN_ARG, chain: { type: 'integer', minimum: 0, maximum: MAX_CHAIN } }, ['track', 'chain']),
    run(store, a) {
      const track = chain0(a.track);
      const chain = intIn(a.chain, 0, MAX_CHAIN, 'chain');
      moduleAt(store, track, chain);
      store.removeDevice(track, chain);
      return { ok: true };
    },
  },
  {
    name: 'set_param',
    description: 'Set a module parameter in its own units (Hz, ms, an option index…). The value is clamped to the parameter\'s range. Use describe_module for ids and ranges. track is a track from 1, a return "A".."H" or "master".',
    inputSchema: obj({ track: CHAIN_ARG, chain: { type: 'integer', minimum: 0, maximum: MAX_CHAIN }, param: { type: 'string' }, value: { type: 'number' } }, ['track', 'chain', 'param', 'value']),
    run(store, a) {
      const ref = moduleAt(store, chain0(a.track), intIn(a.chain, 0, MAX_CHAIN, 'chain'));
      const h = instanceHello(store, ref);
      const spec = h?.params.find((p) => p.id === a.param);
      if (!spec) throw new ToolError(`no param "${String(a.param)}"${h ? `; it has ${h.params.map((p) => p.id).join(', ')}` : ' (the module has not started yet)'}`);
      const v = Math.min(spec.max, Math.max(spec.min, numIn(a.value, -1e9, 1e9, 'value')));
      store.setParam(ref.id, spec.id, spec.options || spec.step === 1 ? Math.round(v) : v);
      return { ok: true, param: spec.id, value: store.paramValue(store.findDevice(ref.id)?.ref ?? ref, spec) };
    },
  },
  {
    name: 'set_track',
    description: 'Change a track\'s (or group\'s) name, volume (dB, -70 to 6), pan (-1 left to 1 right), mute, solo, strip tone and width, or sends: sends.A … sends.H (one per return that exists; returns adds one) are { db (-70 to 6; null or -70 = off), pre (true = pre-fader, default post) }, or null to turn the send off; pre alone on a send that is off turns it on at -12 dB. Strip tone: hpf_hz (high-pass, 20–20000 Hz, 12 dB/oct; null or 0 = off), lpf_hz (low-pass, 20–20000 Hz; null, 0 or 20000 = off), width (0 mono, 1 unchanged, 2 double the side; null = 1); they run after the chain, before the fader, and stay live on a frozen track. track "A".."H" is a return: volume_db, pan, mute, solo, hpf_hz, lpf_hz and width. The master volume is set_studio master_db (the master has no strip tone).',
    inputSchema: obj({
      track: STRIP_ARG, name: { type: 'string' }, volume_db: { type: 'number' }, pan: { type: 'number' }, mute: { type: 'boolean' }, solo: { type: 'boolean' },
      hpf_hz: { type: ['number', 'null'], minimum: 0, maximum: 20000 }, lpf_hz: { type: ['number', 'null'], minimum: 0, maximum: 20000 }, width: { type: ['number', 'null'], minimum: 0, maximum: 2 },
      sends: { type: 'object', properties: Object.fromEntries(RETURN_NAMES.map((n) => [n, SEND])), additionalProperties: false },
    }, ['track']),
    run: (store, a) => setStrip(store, a),
  },
  {
    name: 'write_clip',
    description: 'Write ordinary editable notes. Pass slot for a Groove clip, at_bar to create an independent timeline clip, or region to edit an independent clip from get_timeline. The optional meter {beats, unit, groups?} gives bars a separate size and grouping; at_bar otherwise uses the song signature there. Notes start and last in beats (quarter notes) from the clip start; pitch is MIDI 0–127 (drums: 36 + voice); velocity 0–1; fx (optional) per-note values by id: the instrument\'s note fx (describe_module note_fx; an option\'s index) or p:PARAM to lock a param on that note, as read_clip shows them. Replaces the clip\'s notes.',
    inputSchema: obj({
      track: clipTrack, slot: clipSlot, region: clipRegion, at_bar: { type: 'number', minimum: 1 },
      bars: { type: 'integer', minimum: 1, maximum: MAX_CLIP_BARS },
      meter: obj({ beats: { type: 'integer', minimum: 1, maximum: 32 }, unit: { type: 'integer', enum: METER_UNITS }, groups: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'integer', minimum: 1 } } }, ['beats', 'unit']),
      notes: { type: 'array', maxItems: 1024, items: obj({ start: { type: 'number', minimum: 0 }, length: { type: 'number', exclusiveMinimum: 0 }, pitch: { type: 'integer', minimum: 0, maximum: 127 }, velocity: { type: 'number', minimum: 0, maximum: 1 }, fx: { type: 'object', additionalProperties: { type: 'number' } } }, ['start', 'length', 'pitch']) },
    }, ['track', 'bars', 'notes']),
    run(store, a) {
      const track = track0(a.track);
      if ([a.slot, a.region, a.at_bar].filter((v) => v !== undefined).length !== 1) throw new ToolError('pass one of slot, region, or at_bar');
      if (store.project.tracks[track]!.group || store.project.tracks[track]!.frozen) throw new ToolError('choose an unfrozen musical track');
      const slot = a.slot === undefined ? undefined : slot0(a.slot);
      const at = a.at_bar === undefined ? undefined : barTicks(a.at_bar, 'at_bar');
      const embedded = a.region === undefined ? undefined : timelineClip(store, track, a.region);
      const bars = intIn(a.bars, 1, MAX_CLIP_BARS, 'bars');
      const old = slot === undefined ? embedded?.clip : store.project.tracks[track]!.slots[slot];
      const specified = a.meter as Meter | undefined;
      if (a.meter !== undefined && !validMeter({ ...specified!, bar: 1 })) throw new ToolError('meter needs beats 1–32, unit 2/4/8/16/32, and any groups must add up to beats');
      const effective = specified ?? old?.meter ?? (at === undefined ? undefined : store.meter.meter(at));
      const signature = effective ? { beats: effective.beats, unit: effective.unit, ...(effective.groups ? { groups: effective.groups } : {}) } : undefined;
      if (!Array.isArray(a.notes) || a.notes.length > 1024) throw new ToolError('notes must be a list of at most 1024 notes');
      const len = bars * (signature ? meterBar(signature) : TICKS_PER_BAR);
      const notes: Note[] = a.notes.map((n: Record<string, unknown>, i: number) => {
        if (typeof n !== 'object' || n === null) throw new ToolError(`note ${i + 1} must be an object`);
        const tick = Math.round(numIn(n.start, 0, len / PPQ, `note ${i + 1} start`) * PPQ);
        if (tick >= len) throw new ToolError(`note ${i + 1} starts at or after the clip's end (${len / PPQ} quarter notes)`);
        const dur = Math.max(1, Math.min(len - tick, Math.round(numIn(n.length, 0.001, Math.max(64, len / PPQ), `note ${i + 1} length`) * PPQ)));
        return { tick, dur, pitch: intIn(n.pitch, 0, 127, `note ${i + 1} pitch`), vel: n.velocity === undefined ? 0.8 : numIn(n.velocity, 0, 1, `note ${i + 1} velocity`), ...noteFxIn(n.fx, i) };
      });
      notes.sort((x, y) => x.tick - y.tick || x.pitch - y.pitch);
      if (slot !== undefined && !old) store.createClip(track, slot, bars);
      const target = old ?? (slot === undefined ? emptyClip(store.project.tracks[track]!.name) : store.project.tracks[track]!.slots[slot]);
      if (!target) throw new ToolError('no clip could be created on that track');
      const c = { ...target, lengthTicks: len, notes, ...(signature ? { meter: signature } : {}) };
      if (slot !== undefined) store.setClip(track, slot, c);
      else if (embedded) {
        store.selectRegion(track, embedded.region.id);
        store.setSelectedClip(c);
      } else if (!store.placeTimelineClip(track, at!, c)) throw new ToolError('no timeline clip could be created on that track');
      return { ok: true, track: track + 1, ...(slot !== undefined ? { slot: slot + 1 } : { region: store.selectedRegion?.id }),
        clip: c.name, bars, ...(c.meter ? { meter: c.meter } : {}), notes: c.notes.length };
    },
  },
  {
    name: 'read_clip',
    description: 'Read the notes of a Groove slot or an independent timeline region, in quarter notes; for an audio clip also its sample, region, gain, warp and slices.',
    inputSchema: obj({ track: clipTrack, slot: clipSlot, region: clipRegion }, ['track']),
    readOnly: true,
    run(store, a) {
      const track = track0(a.track);
      if (a.region !== undefined && a.slot !== undefined) throw new ToolError('pass slot or region');
      const c = a.region === undefined ? store.project.tracks[track]!.slots[slot0(a.slot)] : timelineClip(store, track, a.region).clip;
      if (!c) return { empty: true };
      return { name: c.name, bars: clipBars(c), ...(c.meter ? { meter: c.meter } : {}), notes: c.notes.map((n) => ({ start: beats(n.tick), length: beats(n.dur), pitch: n.pitch, velocity: n.vel, ...(n.fx?.length ? { fx: Object.fromEntries(n.fx.map((f) => [f.id, f.value])) } : {}) })), ...(c.audio ? { audio: audioOut(store, c) } : {}) };
    },
  },
  {
    name: 'transport',
    description: 'Run the transport: play or stop, launch a clip (track + slot) or a scene, stop every clip, or set the tempo. A clip launched while stopped plays groove-only: the timeline stays silent and the song parked, and the transport stops when the last clip stops; play_song brings the song in under it (record on: the song plays along from the start).',
    inputSchema: obj({
      action: { type: 'string', enum: ['play', 'stop', 'launch_clip', 'launch_scene', 'stop_clips', 'play_song', 'tempo'] },
      track: { type: 'integer', minimum: 1, maximum: MAX_TRACKS }, slot: { type: 'integer', minimum: 1, maximum: SCENES },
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
        case 'play_song': store.joinSong(); break;
        case 'tempo': store.setBpm(numIn(a.bpm, 20, 300, 'bpm')); break;
        default: throw new ToolError('action must be play, stop, launch_clip, launch_scene, stop_clips, play_song or tempo');
      }
      return { ok: true, bpm: store.project.bpm, playing: store.studio.scheduler.playing };
    },
  },
  {
    name: 'create_module',
    description: `Create an instrument or effect. Prefer format "flow" and one complete HTML document. Studio checks the module and plays it in quarantine before placing it on the track.\n\n${MODULE_GUIDE}`,
    inputSchema: obj({ name: { type: 'string', maxLength: 24 }, format: FORMAT, code: { type: 'string' }, track: { type: 'integer', minimum: 1, maximum: MAX_TRACKS } }, ['name', 'code']),
    consequential: true,
    async run(store, a) {
      const name = str(a.name, 'name', 24).trim();
      const { html, options } = authorModule(name, a.code, a.format);
      const track = opt(a.track, track0);
      return installed(store, await store.loadBytes(html, { ...options, track }));
    },
  },
  {
    name: 'load_module',
    description: 'Load a published address (naddr1… / nevent1…) or a complete standalone FLOW HTML document. A signed address always uses its verified binding. Studio checks the module in quarantine before placing it on a track.',
    inputSchema: obj({ address: { type: 'string' }, html: { type: 'string' }, title: { type: 'string', maxLength: 24 }, track: { type: 'integer', minimum: 1, maximum: MAX_TRACKS } }),
    consequential: true,
    async run(store, a) {
      const track = opt(a.track, track0);
      if (a.html !== undefined) {
        if (a.address !== undefined) throw new ToolError('Provide just one of address or html.');
        const html = str(a.html, 'html', 1024 * 1024);
        const title = opt(a.title, (v) => str(v, 'title', 24));
        return installed(store, await store.loadBytes(html, { title, track, protocol: 'flow', source: html, sourceFormat: 'html' }));
      }
      const address = str(a.address, 'address (or html)', 2000).trim();
      if (isLocalKind(address)) throw new ToolError('that is a module already in this studio: use add_module');
      if (track !== undefined) store.track = track;
      const ok = await store.loadAddress(address);
      return ok ? { ok: true, message: store.load?.msg, detail: store.load?.sub } : { ok: false, reason: store.load?.sub ?? 'refused', verdict: store.load?.msg };
    },
  },
  ...STUDIO_TOOLS,
  ...RETURN_TOOLS,
  ...ARRANGE_TOOLS,
  ...LIBRARY_TOOLS,
  ...AUDIO_TOOLS,
  ...LEVEL_TOOLS,
  ...HEALTH_TOOLS,
  ...BATCH_TOOLS,
  ...CONTEXT_TOOLS,
  ...EARS_TOOLS,
  ...LISTEN_TOOLS,
  ...COMPOSITION_SCRIPT_TOOLS,
  ...MEMORY_TOOLS,
  ...OBJECTIVE_TOOLS,
  ...COMPOSE_TOOLS,
  ...WORKBENCH_TOOLS,
  ...PROPOSAL_TOOLS,
  ...SOUND_TOOLS,
  ...DELEGATE_TOOLS,
  ...PERFORMANCE_TOOLS,
  ...SETTINGS_TOOLS,
];

/** Run a tool by name; errors come back as `{ error }` so every adapter can hand them to the agent. */
export type ToolOutcome = { ok: true; result: unknown; media?: readonly Media[]; actions?: readonly ChatActionRef[] } | { ok: false; error: string };

/** Tools that change nothing in the project but aren't read-only (they play, select or arrange panes): fine in SUGGEST mode. */
const SUGGEST_OK = new Set(['transport', 'select', 'layout', 'delegate']);
/** Read actions of tools that also edit: fine in SUGGEST mode (the guard still refuses any edit). */
const READ_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  brief: ['get'], sections: ['list'], variant: ['list', 'diff'], history: ['list'], automation: ['list'], tempo: ['list'], meter: ['list'],
  sample: ['list', 'search', 'info'], objective: ['status', 'list'], projects: ['list', 'list_versions'], presets: ['list', 'search'], midi_map: ['list'],
  sound: SOUND_READ, settings: ['list', 'get'],
};
/** Actions that run outside the undo transaction, as read-only tools do: reads that may take a while (waiting, rendering), and settings.set, which changes the musician's settings, not the song (no undo step, no proposal). */
const NO_TXN: Readonly<Record<string, readonly string[]>> = { sound: SOUND_READ, settings: ['set'] };

/** Lift what rides beside a result out of it: media for the model, in-chat actions for the musician. */
function withMedia(result: unknown, from: unknown = result): ToolOutcome {
  const media = mediaOf(from), actions = offersOf(from);
  return { ok: true, result, ...(media ? { media } : {}), ...(actions?.length ? { actions } : {}) };
}

/** Sound jobs that finished since the agent's last call ride along on its next result (no polling). */
function withEvents(store: Store, out: ToolOutcome): ToolOutcome {
  const ev = store.sound?.jobs.drainEvents() ?? [];
  if (!ev.length || !out.ok || !out.result || typeof out.result !== 'object' || Array.isArray(out.result)) return out;
  const result = Object.assign(Object.create(Object.getPrototypeOf(out.result)), out.result, { sound_events: ev.map((e) => ({ job: e.job, status: e.status, summary: e.summary })) });
  // out.media and out.actions were lifted already and carry over in `...out`.
  return { ...out, result };
}

export async function runTool(store: Store, name: string, input: unknown, signal?: AbortSignal): Promise<ToolOutcome> {
  const out = await runToolInner(store, name, input, signal);
  return name === 'sound' ? out : withEvents(store, out);
}

function checkPermissions(store: Store, tool: AgentTool, action: unknown): void {
  const name = tool.name;
  if (tool.readOnly || SUGGEST_OK.has(name) || (typeof action === 'string' && READ_ACTIONS[name]?.includes(action))) return;
  if (store.agentMode === 'suggest') {
    throw new ToolError(`the musician has the agent in SUGGEST mode: ${name} would change the project. Analyse, listen and recommend instead; they can switch the mode in the AGENT panel.`);
  }
  // COLLABORATE: the musician reviews pending changes before the agent adds more.
  const blocked = store.proposalBlock();
  if (blocked) throw new ToolError(blocked);
}

async function runToolInner(store: Store, name: string, input: unknown, signal?: AbortSignal): Promise<ToolOutcome> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { ok: false, error: `no tool "${name}"` };
  if (input !== undefined && (typeof input !== 'object' || input === null || Array.isArray(input))) return { ok: false, error: 'input must be an object' };
  try {
    signal?.throwIfAborted();
    const args = (input ?? {}) as Record<string, unknown>;
    const action = args.action;
    checkLiveAction(store, name, args);
    checkPermissions(store, tool, action);
    bindProject(() => store.project);
    bindReturns(() => returnsOf(store.project).length);
    // delegate runs other agents' calls, each with its own history.
    if (tool.readOnly || name === 'delegate' || (typeof action === 'string' && NO_TXN[name]?.includes(action))) {
      return withMedia(await tool.run(store, args, signal));
    }
    return await store.transact(async writer => {
      const result = await tool.run(writer, args, signal);
      if (name === 'patch_module' && consumeSwitchApproval(result)) return withMedia(result);
      const p = writer.recordProposal(name, args);
      if (!p || !result || typeof result !== 'object' || Array.isArray(result)) return withMedia(result);
      const proposal = { id: p.id, status: 'pending', note: 'COLLABORATE mode: this change is playing now and waits for the musician to accept or reject it' };
      return withMedia({ ...result, proposal }, result);
    }, { actor: 'agent', atomic: true });
  } catch (e) {
    if (e instanceof ToolError) return { ok: false, error: e.message };
    if (signal?.aborted && e === signal.reason) return { ok: false, error: name + ' cancelled' };
    console.warn('[wubl] agent tool failed', name, e);
    return { ok: false, error: `${name} failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}
