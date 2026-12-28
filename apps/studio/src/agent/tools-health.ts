/**
 * module_health: is every module really running, and when a track is silent, is that the music or the module?
 *
 * check   live XRUNs (how many per second, which chains, what the pattern means) and each module's state from the engine (running: blocks are coming back; not answering; stopped with its
 *         error; idle: audio is off, so it cannot be told), its automatic restarts, and what happened lately.
 * recover reload the stopped (or named) modules one at a time and verify each renders again. Loading many at once
 *         stalls the page, which is what made bulk reloads report success without restoring audio.
 * listen  for `seconds`, per instrument: did notes reach it, did it make sound, and what that means. A running
 *         module that got notes and stayed silent is a renderer problem; one that got none is silent music. With
 *         exercise: true each silent one is also played in quarantine (a fresh copy, off the mixer), so "its code
 *         makes sound" can be told from "this instance is stuck".
 */
import { chainInstrument, chainName, MAX_TRACKS } from '@wubl/engine';
import { instancePin } from './module-authoring.ts';
import type { ModuleHealth } from '../audio/studio.ts';
import { duplicateProjection } from '../track-projection.ts';
import { readOutput, unheard } from '../audio/output.ts';
import { toDb } from '../audio/levels.ts';
import type { Store } from '../state.svelte.ts';
import { checkedFreezes, isDryRun } from './dry-run.ts';
import { bool, intIn, numIn, obj, oneOf, opt, str, ToolError, type AgentTool } from './args.ts';

const ACTIONS = ['check', 'recover', 'listen'] as const;

const where = (h: Pick<ModuleHealth, 'track' | 'slot'>) => (h.track < 0 ? '' : `track ${h.track + 1} chain ${h.slot}`);
export const healthOut = (h: ModuleHealth) => ({
  module: h.title, where: where(h), state: h.state, ...(h.error ? { error: h.error } : {}),
  ...(h.last_block_ms !== null && h.state !== 'stopped' ? { last_block_ms_ago: h.last_block_ms } : {}), ...(h.restarts ? { automatic_restarts: h.restarts } : {}),
  ...(h.ms_per_block !== null && h.state !== 'stopped' ? { ms_per_block: h.ms_per_block } : {}),
});

export type Silence = 'sounding' | 'silent music' | 'renderer silent' | 'not running' | 'cannot tell';

/** What a track's silence means, from what reached its instrument and what came out. */
export function readSilence(running: boolean, notes: number, peak: number, engineTicking: boolean): { verdict: Silence; why: string } {
  if (!engineTicking) return { verdict: 'cannot tell', why: 'the audio engine is not running: a person has to click or press a key in the studio once' };
  if (!running) return { verdict: 'not running', why: 'the module is not running: module_health recover' };
  if (peak > 0) return { verdict: 'sounding', why: `peak ${toDb(peak)} dBFS` };
  if (notes === 0) return { verdict: 'silent music', why: 'no notes reached it while listening: nothing plays it here (start the transport, launch a clip, or audition)' };
  return { verdict: 'renderer silent', why: `${notes} note${notes > 1 ? 's' : ''} reached it and it made no sound: the module (or its settings: level, filter, envelope) is silent. exercise: true tells code from instance` };
}

function projectPerformance(store: Store, kind: string | undefined) {
  const { active, calibration } = store.studio.performanceReport;
  return { kind: kind ?? 'poly', active, calibration,
    projected_load: active && calibration === 'ready' ? store.studio.projectedLoad(kind) : null,
    projection_basis: active && calibration === 'ready' ? store.studio.projectedLoadBasis(kind) : null,
    note: active ? 'Estimate of total load after adding one module.' : 'Waiting for live audio measurements.' };
}
async function freezeCostliest(store: Store) {
  const checked = checkedFreezes(store);
  const candidate = store.studio.performanceReport.tracks.find(({ track }) => {
    const target = store.project.tracks[track];
    return target && !checked?.has(target.id) && store.freezeBlocker(track) === null;
  });
  if (!candidate) throw new ToolError('no eligible track with a timeline region to freeze');
  const track = candidate.track;
  if (checked) {
    checked.add(store.project.tracks[track]!.id);
    return { ok: true, track: track + 1, checked_only: true };
  }
  const result = await store.freeze(track);
  if (!result.ok && result.diagnostic) return { ...result.diagnostic, message: result.reason };
  if (!result.ok) throw new ToolError(result.reason);
  return { ok: true, track: track + 1, frames: result.frames, rendered_tracks: result.rendered_tracks };
}
function performanceStatus(store: Store) {
  const studio = store.studio, report = studio.performanceReport;
  return { ...report, routing: studio.routingDiagnostics, tracks: report.tracks.map(t => ({
    ...t, track: t.track + 1, name: chainName(store.project, t.track), freeze_blocker: store.freezeBlocker(t.track),
  })), projected_poly_load: report.active && report.calibration === 'ready' ? studio.projectedLoad() : null,
    projected_poly_basis: report.active && report.calibration === 'ready' ? studio.projectedLoadBasis() : null };
}

export const HEALTH_TOOLS: readonly AgentTool[] = [
  {
    name: 'playback_performance',
    description: 'Read playback load and headroom as fractions of the estimated budget, timing in ms and refresh target in fps. mainThread is the p99 fraction of audio time spent handling clock events. replyP99 and marginP5 measure delivery to the mixer. browserOutput reports cumulative device underruns when available. They can lag and are separate from track XRUNs. liveSidechain reports pending capture or queued frames and underflow and overflow counts since arming. A routed live input holds back proactive horizon increases. Use project with a module kind to estimate load after adding it, or a track number to estimate duplicating its live chain. A poly-reference estimate substitutes Poly for unknown module costs. Use quality only with explicit consent to change live detail. Recalibrate refreshes the estimate. Freeze renders the costliest eligible timeline track to audio and can be undone with unfreeze. Track numbers start at 1.',
    inputSchema: obj({ action: { type: 'string', enum: ['check', 'project', 'quality', 'recalibrate', 'freeze'] }, kind: { type: 'string' }, track: { type: 'integer', minimum: 1, maximum: MAX_TRACKS }, enabled: { type: 'boolean' } }),
    async run(store: Store, a) {
      const action = a.action === undefined ? 'check' : oneOf(a.action, ['check', 'project', 'quality', 'recalibrate', 'freeze'] as const, 'action');
      const studio = store.studio;
      if (action === 'project') {
        const kind = opt(a.kind, v => str(v, 'kind', 1024));
        if (a.track === undefined) return projectPerformance(store, kind);
        if (kind !== undefined) throw new ToolError('choose either a module kind or a track to duplicate');
        return duplicateProjection(store, intIn(a.track, 1, store.project.tracks.length, 'track') - 1);
      }
      const checking = isDryRun(store);
      if (action === 'quality') {
        const enabled = bool(a.enabled, 'enabled');
        if (!checking) studio.setAdaptiveQuality(enabled);
        return { ok: true, adaptive_quality: enabled, ...(checking ? { checked_only: true } : {}) };
      }
      if (action === 'recalibrate') {
        if (!checking) studio.recalibrate();
        return { ok: true, ...(checking ? { checked_only: true } : {}) };
      }
      if (action === 'freeze') return freezeCostliest(store);
      return performanceStatus(store);
    },
  },
  {
    name: 'module_health',
    description: 'Check that playback keeps up and modules are really running, and tell broken modules from silent music. check (default): audio: live XRUNs over the last 3 s (per_second, which chains starve, pattern: none, one chain / some chains (look at the modules on them), buses (returns/master late) or everything (the studio as a whole is behind: load, not one module), with a reading and the slowest modules by live ms per block against the block budget); a module averaging more than three quarters of the budget for 5 s is stopped as too slow. Then every module\'s state (with its live ms_per_block) (running: blocks are coming back; not answering; stopped with its error; idle: nothing asks it for blocks (audio off, or an effect behind a stopped instrument); loading), automatic restarts and what happened lately (stops, restarts, give-ups). A stopped module restarts on its own once or twice; one that keeps failing stays stopped. recover: reload the stopped modules (or ids: [module ids]) one at a time and verify each renders again; report each result, never just "ok". listen (seconds, default 2; track to narrow): for each instrument, whether notes reached it and whether it made sound, read as sounding, silent music (nothing played it), renderer silent (notes in, silence out) or not running; exercise: true also plays each silent one in quarantine to tell its code from this instance. Renders (render_preview, objective) list tracks whose module was not running as not_running: recover, then render again.',
    inputSchema: obj({
      action: { type: 'string', enum: [...ACTIONS] }, ids: { type: 'array', items: { type: 'string' }, maxItems: 64 },
      seconds: { type: 'number', minimum: 0.25, maximum: 10 }, track: { type: 'integer', minimum: 1, maximum: MAX_TRACKS }, exercise: { type: 'boolean' },
    }),
    async run(store: Store, a) {
      const act = a.action === undefined ? 'check' : oneOf(a.action, ACTIONS, 'action');
      const studio = store.studio;
      const recent = () => studio.healthLog.slice(-8).map((e) => ({ at: new Date(e.at).toISOString(), module: e.kind, where: where(e), what: e.what, reason: e.reason }));
      if (act === 'check') {
        const all = studio.health();
        const bad = all.filter((h) => h.state !== 'running' && h.state !== 'idle');
        const x = studio.xrunReport();
        const engine = studio.audioError ? { engine: 'off', engine_error: studio.audioError, engine_note: 'the audio engine stopped and gave up restarting: nothing plays until a person presses AUDIO OFF · RETRY in the status bar' }
          : studio.audioRestarting ? { engine: 'restarting', engine_error: studio.audioRestarting }
          : { engine: 'running', ...(studio.audioRestarts ? { engine_restarts: studio.audioRestarts } : {}) };
        return {
          audio: { ...engine, ...(studio.output ? { output: readOutput(studio.output).line, ...(readOutput(studio.output).alert ? { output_alert: readOutput(studio.output).alert } : {}), if_unheard: unheard(studio.output) } : {}), xruns_total: x.total, xruns_per_second: x.per_second, pattern: x.pattern, ...(x.starving.length ? { starving: x.starving } : {}), reading: x.reading, block_budget_ms: x.budget_ms, modules_ms_per_block: x.modules_ms, horizon_ms: x.horizon_ms, ...(x.slowest.length ? { slowest: x.slowest } : {}) },
          modules: all.map(healthOut), ...(recent().length ? { recent: recent() } : {}),
          summary: (x.per_second > 0 ? `playback is not keeping up: ${x.per_second} XRUNs/s (${x.pattern}). ` : '') + (bad.length ? `${bad.length} of ${all.length} not running: ${bad.map((h) => `${h.title} (${where(h)}: ${h.state})`).join(', ')}` : all.some((h) => h.state === 'idle') ? 'all loaded; audio is off, so whether they answer cannot be told' : `all ${all.length} running`),
          ...(bad.some((h) => h.state === 'stopped' || h.state === 'not answering') ? { next: 'module_health recover' } : {}),
          // Blocks live playback could not dispatch this session (each a gap in the sound); should stay 0.
          ...(studio.lostBlocks ? { lost_blocks: studio.lostBlocks, lost_note: 'blocks playback could not dispatch (heard as gaps); the browser console has the error' } : {}),
        };
      }
      if (act === 'recover') {
        const ids = a.ids === undefined ? undefined : (a.ids as unknown[]).map((x) => { if (typeof x !== 'string') throw new ToolError('ids are module ids'); return x; });
        const out = await studio.recover(ids);
        const failed = out.filter((h) => h.state !== 'running' && h.state !== 'idle');
        return { reloaded: out.map(healthOut), ok: failed.length === 0, ...(out.length === 0 ? { note: 'nothing to recover: every module is running' } : failed.length ? { note: `${failed.length} still not running: read the errors; a module that throws needs its code fixed (test_module)` } : {}) };
      }
      // listen
      const seconds = opt(a.seconds, (v) => numIn(v, 0.25, 10, 'seconds')) ?? 2;
      const only = a.track === undefined ? null : intIn(a.track, 1, MAX_TRACKS, 'track') - 1;
      const exercise = opt(a.exercise, (v) => bool(v, 'exercise')) ?? false;
      const tap = studio.openLevels();
      try {
        await new Promise((r) => setTimeout(r, seconds * 1000));
        tap.window.chainsDone = true;
      } finally { tap.close(); }
      const w = tap.window;
      const p = store.project;
      const rows = [];
      for (let t = 0; t < p.tracks.length; t++) {
        if (only !== null && t !== only) continue;
        const ref = chainInstrument(p, t);
        if (!ref || p.tracks[t]!.frozen) continue;
        const h = studio.healthOf(ref.id);
        const peak = w.stages.get(`${t}:0`) ?? 0, notes = w.notes.get(t) ?? 0;
        const r = readSilence(h.state === 'running', notes, peak, w.ticks > 0);
        let quarantine: { makes_sound: boolean; peak_dbfs: number | null } | { error: string } | undefined;
        if (exercise && (r.verdict === 'renderer silent' || r.verdict === 'not running')) {
          const src = await store.moduleBytes(ref.kind, instancePin(store, ref));
          const q = src ? await studio.probeSource(src, { exercise: true }) : null;
          quarantine = !q ? { error: 'module bytes not available' } : q.ok ? { makes_sound: (q.peak ?? 0) > 0, peak_dbfs: toDb(q.peak ?? 0) } : { error: q.reason };
        }
        rows.push({
          track: t + 1, name: p.tracks[t]!.name, module: h.title, state: h.state, notes_in: notes, out_dbfs: toDb(peak), verdict: r.verdict, why: r.why,
          ...(quarantine ? { quarantine, reading: 'error' in quarantine ? 'its code fails on its own too' : quarantine.makes_sound ? 'its code makes sound in a fresh copy: this instance is stuck or its settings silence it (reload, or check level, filter and envelope)' : 'its code is silent in a fresh copy too: the module itself is broken (test_module)' } : {}),
        });
      }
      return { seconds, playing: store.playing, tracks: rows };
    },
  },
];
