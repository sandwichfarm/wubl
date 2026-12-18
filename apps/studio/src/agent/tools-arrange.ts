/**
 * Arrangement tools: tempo points (jumps and ramps) on the timeline, param automation lanes, and scene follow
 * actions. Bars count from 1 (fractions allowed), tracks and scenes from 1, chain slots 0 (instrument) to 8, or "mix" (the strip).
 * Only types come from the store, so the tests run these against a stand-in.
 */
import { FOLLOW_ACTIONS, MAX_BPM, MIN_BPM, PPQ as PPQ_, SCENES, METER_UNITS, validMeter, type MeterUnit, type MeterPoint, MAX_TRACKS, type AutoPoint, type DeviceRef, type FollowAction } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';
import { autoLane } from '../arrange.ts';
import { CURVE_SHAPES, curvePoints, mergeCurve, type LfoWave } from '../music/sections.ts';
import { sectionSpan } from './tools-context.ts';
import { STRIP_ARG } from './routing.ts';
import { STRIP_PARAMS, stripLane, stripOut, stripParams } from './tools-structure.ts';
import { isTrackChain } from '@wubl/engine';
import { MAX_CHAIN, barTicks, barSpan, spanTicks, intIn, numIn, obj, oneOf, opt, toBar, ToolError, track0, type AgentTool } from './args.ts';

const T = { type: 'integer', minimum: 1, maximum: MAX_TRACKS };
const enumOf = (xs: readonly string[]) => ({ type: 'string', enum: xs });
const BAR = { type: 'number', minimum: 1 };

const TEMPO_ACTIONS = ['list', 'add', 'move', 'set', 'ramp', 'remove'] as const;
const AUTO_ACTIONS = ['list', 'add_lane', 'hide_lane', 'show_automated', 'hide_track', 'show_all', 'hide_all', 'set_points', 'curve', 'clear'] as const;
const FOLLOW_TOOL_ACTIONS = ['set', 'clear'] as const;

/** The parts of the store these tools use. */
type ArrangeStore = Pick<Store, 'project' | 'arrangement' | 'tempoAt' | 'addTempo' | 'moveTempo' | 'setTempo' | 'setTempoRamp' | 'removeTempo'
  | 'automatable' | 'setAutomation' | 'clearAutomation' | 'showAutomation' | 'showAllAutomation' | 'autoShown' | 'hideAutoLane' | 'showAutomated' | 'setSceneFollow'>;

const bpmIn = (v: unknown) => numIn(v, MIN_BPM, MAX_BPM, 'bpm');
/** A strip value, clamped to its range (a fader below -70 dB is off). */
const clampIn = (v: unknown, spec: { min: number; max: number; name: string }, what: string) => Math.min(spec.max, Math.max(spec.min, numIn(v, -1e6, 1e6, `${what} (${spec.name})`)));

function tempoList(store: ArrangeStore) {
  return {
    base_bpm: store.project.bpm,
    points: (store.arrangement.tempo ?? []).map((p) => ({ bar: toBar(p.tick), bpm: p.bpm, ...(p.ramp ? { ramp_bars: barSpan(p.tick, p.ramp) } : {}) })),
  };
}

function pointAt(store: ArrangeStore, v: unknown, what = 'bar'): number {
  const t = barTicks(v, what);
  if (!(store.arrangement.tempo ?? []).some((p) => p.tick === t)) throw new ToolError(`no tempo point at ${what} ${toBar(t)}: call tempo with action list`);
  return t;
}

function moduleOn(store: ArrangeStore, track: number, chain: number): DeviceRef {
  const t = store.project.tracks[track]!;
  const ref = chain === 0 ? t.instrument : t.effects[chain - 1];
  if (!ref) throw new ToolError(`track ${track + 1} has no module in chain slot ${chain}`);
  return ref;
}

const isMix = (v: unknown) => typeof v === 'string' && /^mix$/i.test(v.trim());

/** Find (track, chain, param) → the lane's device and the param's range; chain "mix" is the track's (or a return's) strip. */
function paramOf(store: ArrangeStore, a: Record<string, unknown>) {
  if (isMix(a.chain)) {
    const s = stripLane(store.project, a.track, a.param);
    return { track: isTrackChain(s.chain) ? s.chain : -1, chain: 'mix' as const, ref: { id: s.device, kind: 'mix' } as DeviceRef, spec: { param: s.param, name: s.name, min: s.min, max: s.max }, strip: true };
  }
  const track = track0(a.track);
  const chain = intIn(a.chain ?? 0, 0, MAX_CHAIN, 'chain');
  const ref = moduleOn(store, track, chain);
  const list = store.automatable(track).filter((x) => x.device === ref.id);
  if (typeof a.param !== 'string' || !a.param) throw new ToolError(`param must be one of ${list.map((x) => x.param).join(', ') || '(the module has not loaded yet)'}`);
  const spec = list.find((x) => x.param === a.param);
  if (!spec) throw new ToolError(`${ref.kind} has no param "${a.param}": one of ${list.map((x) => x.param).join(', ')}`);
  return { track, chain, ref, spec, strip: false };
}

/** Where a module sits: track and chain slot (0 instrument). */
function placeOf(store: ArrangeStore, device: string): { track: number; chain: number } | null {
  for (let i = 0; i < store.project.tracks.length; i++) {
    const t = store.project.tracks[i]!;
    if (t.instrument?.id === device) return { track: i, chain: 0 };
    const j = t.effects.findIndex((e) => e.id === device);
    if (j >= 0) return { track: i, chain: j + 1 };
  }
  return null;
}

/** How a lane is named in the shown lists: chain slot (or "mix") and param. */
function laneSel(store: ArrangeStore, device: string, param: string) {
  const s = stripOut(store.project, device, param);
  return s ? { chain: 'mix', param: s.param } : { chain: placeOf(store, device)?.chain ?? 0, param };
}

function laneOut(store: ArrangeStore, device: string, param: string) {
  const strip = stripOut(store.project, device, param);
  if (strip) {
    const lane = autoLane(store.arrangement, device, param);
    return { track: strip.track, chain: 'mix', module: 'mixer', param: strip.param, name: strip.name, min: strip.min, max: strip.max, points: (lane?.points ?? []).map((p) => ({ bar: toBar(p.tick), value: p.value })) };
  }
  const at = placeOf(store, device);
  if (!at) return null;
  const spec = store.automatable(at.track).find((x) => x.device === device && x.param === param);
  const lane = autoLane(store.arrangement, device, param);
  return {
    track: at.track + 1, chain: at.chain, module: spec?.module ?? null, param, ...(spec ? { name: spec.name, min: spec.min, max: spec.max } : {}),
    points: (lane?.points ?? []).map((p) => ({ bar: toBar(p.tick), value: p.value })),
  };
}

export const ARRANGE_TOOLS: readonly AgentTool[] = [
  {
    name: 'meter',
    description: 'List, set or remove time signatures on the song timeline. Set {bar, beats, unit, groups?} from a whole bar, e.g. 6/8 with [3,3] or 7/8 with [2,2,3]. Omitted groups give dotted pulses in compound meters. Tempo is always quarter-note BPM. Changing the grid preserves existing events at their tick positions.',
    inputSchema: obj({ action: enumOf(['list', 'set', 'remove']), bar: { type: 'integer', minimum: 1, maximum: 10_000 }, beats: { type: 'integer', minimum: 1, maximum: 32 }, unit: { type: 'integer', enum: METER_UNITS }, groups: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'integer', minimum: 1 } } }, ['action']),
    run(store, a) {
      const action = oneOf(a.action, ['list', 'set', 'remove'], 'action');
      if (action !== 'list') {
        const bar = intIn(a.bar, 1, 10_000, 'bar');
        if (action === 'remove') store.setMeter(bar);
        else {
          const point = { bar, beats: a.beats as number, unit: a.unit as MeterUnit, ...(a.groups !== undefined ? { groups: a.groups as number[] } : {}) } satisfies MeterPoint;
          if (!validMeter(point)) throw new ToolError('beats must be 1–32, unit 2/4/8/16/32, and any groups must add up to beats');
          store.setMeter(bar, point);
        }
      }
      return { points: store.meter.segments };
    },
  },
  {
    name: 'tempo',
    description: `Tempo changes on the timeline (bars from 1, fractions allowed; ${MIN_BPM}–${MAX_BPM} BPM). Before the first point the song plays at the project tempo. list; add (bar, bpm: a jump there); move (bar, to_bar); set (bar, bpm); ramp (bar, ramp_bars: glide from the tempo before it to its bpm over that many bars, in 1/16 steps; 0 makes it a jump again); remove (bar).`,
    inputSchema: obj({ action: enumOf(TEMPO_ACTIONS), bar: BAR, to_bar: BAR, bpm: { type: 'number', minimum: MIN_BPM, maximum: MAX_BPM }, ramp_bars: { type: 'number', minimum: 0, maximum: 64 } }, ['action']),
    run(store, a) {
      const act = oneOf(a.action, TEMPO_ACTIONS, 'action');
      switch (act) {
        case 'list': break;
        case 'add': store.addTempo(barTicks(a.bar), bpmIn(a.bpm)); break;
        case 'move': store.moveTempo(pointAt(store, a.bar), barTicks(a.to_bar, 'to_bar')); break;
        case 'set': store.setTempo(pointAt(store, a.bar), bpmIn(a.bpm)); break;
        case 'ramp': { const tick = pointAt(store, a.bar); store.setTempoRamp(tick, spanTicks(tick, numIn(a.ramp_bars, 0, 64, 'ramp_bars'))); break; }
        case 'remove': store.removeTempo(pointAt(store, a.bar)); break;
      }
      return tempoList(store);
    },
  },
  {
    name: 'automation',
    description: `Param automation on the timeline: a lane per (module, param) whose value changes over the song (it plays while the track plays its timeline). A module is track + chain (0 instrument, 1–${MAX_CHAIN} effects); param is its id (describe_module lists them); values are in the param's own units, inside its min..max. A strip lane is chain "mix" on a track or a return ("A".."H"): param volume (dB, -70..6), pan (-1..1) or send:A..send:H (a track's send level in dB, -70..6; the return must exist); its values are clamped to the range; returns have no timeline row, so add_lane / hide_lane are for tracks only. list (every lane; with track, also that track's module params and its strip_params); add_lane (shows that param's lane under the track, below any lanes it already shows, as the lane picker's eye and + do); hide_lane (hides that one lane); show_automated (a lane for every automated param, side by side: on one track, or with no track on every track, as SHOW ALL in the picker, ≡ and ⌥⇧A do); hide_track (hides every lane on one track, as HIDE ALL in the picker does); show_all / hide_all (a lane on every track / none at all, as the AUTOMATION and ✕ buttons and ⇧A do; no track or param); the show/hide actions answer with shown: [{track, lanes: [{chain, param}]}]; set_points (points: [{bar, value}], replaces the lane; the value holds before the first and after the last point and moves in straight lines between); curve (a shaped move written as points into the lane, replacing what was there in its span: from_bar + to_bar, or section (a name from sections, with offset_bars / length_bars inside it); from → to values; shape linear | exponential | logarithmic | s_curve | step (resolution = steps) | hold | lfo (period_beats, wave sine | triangle | square | saw | ramp_down, ranging from..to); power 0.5–8 for exponential/logarithmic; resolution points per bar); clear (removes the lane's points).`,
    inputSchema: obj({
      action: enumOf(AUTO_ACTIONS), track: STRIP_ARG, chain: { type: ['integer', 'string'], description: `0 the instrument, 1–${MAX_CHAIN} the effects, or "mix" for the strip (param ${STRIP_PARAMS})` }, param: { type: 'string' },
      from_bar: BAR, to_bar: BAR, section: { type: 'string' }, offset_bars: { type: 'number', minimum: 0 }, length_bars: { type: 'number', exclusiveMinimum: 0 },
      from: { type: 'number' }, to: { type: 'number' }, shape: enumOf(CURVE_SHAPES), resolution: { type: 'integer', minimum: 1, maximum: 64 }, power: { type: 'number', minimum: 0.5, maximum: 8 },
      period_beats: { type: 'number', minimum: 0.0625, maximum: 256 }, wave: enumOf(['sine', 'triangle', 'square', 'saw', 'ramp_down']),
      points: { type: 'array', maxItems: 512, items: { type: 'object', properties: { bar: BAR, value: { type: 'number' } }, required: ['bar', 'value'], additionalProperties: false } },
    }, ['action']),
    run(store, a) {
      const act = oneOf(a.action, AUTO_ACTIONS, 'action');
      if (act === 'list') {
        const track = opt(a.track, track0);
        return {
          lanes: (store.arrangement.automation ?? []).map((l) => laneOut(store, l.device, l.param)).filter((x) => x && (track === undefined || x.track === track + 1)),
          ...(track !== undefined ? { params: store.automatable(track).map((x) => ({ chain: placeOf(store, x.device)?.chain ?? 0, module: x.module, param: x.param, name: x.name, min: x.min, max: x.max })), strip_params: stripParams(store.project, track) } : {}),
        };
      }
      const shownOut = () => store.project.tracks.flatMap((t, i) => (store.autoShown[t.id] ? [{ track: i + 1, lanes: store.autoShown[t.id]!.map((l) => laneSel(store, l.device, l.param)) }] : []));
      if (act === 'show_automated' || act === 'hide_track') {
        const track = opt(a.track, track0);
        if (act === 'hide_track' && track === undefined) throw new ToolError('hide_track needs a track (hide_all hides every lane)');
        store.showAutomated(track ?? null, act === 'show_automated');
        return { ok: true, shown: shownOut() };
      }
      if (act === 'show_all' || act === 'hide_all') {
        store.showAllAutomation(act === 'show_all');
        return { ok: true, shown: shownOut() };
      }
      const { track, ref, spec, strip } = paramOf(store, a);
      if ((act === 'add_lane' || act === 'hide_lane') && track < 0) throw new ToolError('a return\'s lanes have no row on the timeline: set_points, curve, clear and list work on them');
      if (act === 'add_lane') store.showAutomation(track, true, { device: ref.id, param: spec.param });
      else if (act === 'hide_lane') { store.hideAutoLane(track, { device: ref.id, param: spec.param }); return { ok: true, shown: shownOut() }; }
      else if (act === 'clear') store.clearAutomation(ref.id, spec.param);
      else if (act === 'curve') {
        let start: number, end: number;
        if (a.section !== undefined) {
          const s = sectionSpan(store.project, a.section);
          start = s.startTick + Math.round(spanTicks(s.startTick, opt(a.offset_bars, (v) => numIn(v, 0, 1024, 'offset_bars')) ?? 0));
          end = a.length_bars !== undefined ? start + Math.round(spanTicks(start, numIn(a.length_bars, 1 / 64, 1024, 'length_bars'))) : s.endTick;
        } else {
          start = barTicks(a.from_bar, 'from_bar');
          end = barTicks(a.to_bar, 'to_bar');
        }
        if (end <= start) throw new ToolError('the curve must end after it starts');
        const val = (v: unknown, w: string) => (strip ? clampIn(v, spec, w) : numIn(v, spec.min, spec.max, `${w} (${spec.name}: ${spec.min}..${spec.max})`));
        const shape = oneOf(a.shape ?? 'linear', CURVE_SHAPES, 'shape');
        const pts = curvePoints({
          from: val(a.from, 'from'), to: val(a.to, 'to'), startTick: start, endTick: end, shape,
          ...(a.resolution !== undefined ? { resolution: intIn(a.resolution, 1, 64, 'resolution') } : {}),
          ...(a.power !== undefined ? { power: numIn(a.power, 0.5, 8, 'power') } : {}),
          ...(a.period_beats !== undefined ? { periodTicks: Math.round(numIn(a.period_beats, 1 / 16, 256, 'period_beats') * PPQ_) } : {}),
          ...(a.wave !== undefined ? { wave: oneOf(a.wave, ['sine', 'triangle', 'square', 'saw', 'ramp_down'] as const, 'wave') as LfoWave } : {}),
        });
        const lane = (store.arrangement.automation ?? []).find((l) => l.device === ref.id && l.param === spec.param);
        store.setAutomation(ref.id, spec.param, mergeCurve(lane?.points ?? [], pts));
      }
      else {
        if (!Array.isArray(a.points) || a.points.length > 512) throw new ToolError('points must be a list of up to 512 {bar, value}');
        const pts: AutoPoint[] = a.points.map((p: unknown, i: number) => {
          if (!p || typeof p !== 'object') throw new ToolError(`points[${i}] must be {bar, value}`);
          const o = p as Record<string, unknown>;
          return { tick: barTicks(o.bar, `points[${i}].bar`), value: strip ? clampIn(o.value, spec, `points[${i}].value`) : numIn(o.value, spec.min, spec.max, `points[${i}].value (${spec.name})`) };
        });
        store.setAutomation(ref.id, spec.param, pts);
      }
      return { ok: true, lane: laneOut(store, ref.id, spec.param) };
    },
  },
  {
    name: 'scene_follow',
    description: 'A scene\'s follow action (GROOVE): after it has played `bars` bars (1–64), `then` launch the next / prev / first / any (a random other) scene, play it again, or stop; empty scenes are skipped. chance_percent (default 100) is how often it happens; otherwise it waits another `bars`. set (scene, bars, then, chance_percent?); clear (scene).',
    inputSchema: obj({ action: enumOf(FOLLOW_TOOL_ACTIONS), scene: { type: 'integer', minimum: 1, maximum: SCENES }, bars: { type: 'integer', minimum: 1, maximum: 64 }, then: enumOf(FOLLOW_ACTIONS), chance_percent: { type: 'number', minimum: 0, maximum: 100 } }, ['action', 'scene']),
    run(store, a) {
      const act = oneOf(a.action, FOLLOW_TOOL_ACTIONS, 'action');
      const row = intIn(a.scene, 1, SCENES, 'scene') - 1;
      if (act === 'clear') store.setSceneFollow(row, null);
      else {
        const pct = opt(a.chance_percent, (v) => numIn(v, 0, 100, 'chance_percent'));
        store.setSceneFollow(row, { bars: intIn(a.bars, 1, 64, 'bars'), action: oneOf(a.then, FOLLOW_ACTIONS, 'then') as FollowAction, ...(pct !== undefined && pct < 100 ? { chance: pct / 100 } : {}) });
      }
      const s = store.project.scenes[row]!;
      return { scene: row + 1, name: s.name, follow: s.follow ? { bars: s.follow.bars, then: s.follow.action, chance_percent: Math.round((s.follow.chance ?? 1) * 100) } : null };
    },
  },
];
