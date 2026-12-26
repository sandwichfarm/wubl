import { isTrackChain, MASTER_CHAIN, RETURN_A } from '@wubl/engine';
import {
  LoadAction, ModuleState, RequestScope, Silence, moduleState, renderLoad, replySilence, requestScope, slowShare,
} from '@wubl/engine/lifecycle';
import { BLOCK, SAMPLE_RATE } from './backend.ts';
import type { DeviceInfo, ModuleHealth, Session, XrunReport } from './sessions.ts';
import { samePin } from '../module-kind.ts';

/** Real time for one block (ms): what every module, the studio and the mixer share to render it. */
export const BLOCK_MS = (BLOCK / SAMPLE_RATE) * 1000;
/**
 * One module may average at most this share of a block's real time; more than five seconds over it and it is stopped.
 * Deliberately high: the time is wall time (it grows when the machine is busy), and a module this slow cannot play
 * alongside anything else anyway.
 */
export const SLOW_SHARE = slowShare();
/** XRUNs are read over this window (ms). */
export const XRUN_WINDOW_MS = 3000;

/** A chain as people name it: "track 3", "return A", "the master chain". */
export function chainLabel(chain: number): string {
  if (chain === MASTER_CHAIN) return 'the master chain';
  if (isTrackChain(chain)) return `track ${chain + 1}`;
  return `return ${String.fromCharCode(65 + chain - RETURN_A)}`;
}

export function sameInfo(d: DeviceInfo, prev: DeviceInfo) {
  return d.instanceId === prev.instanceId && d.kind === prev.kind && d.track === prev.track && d.slot === prev.slot
    && d.status === prev.status && d.error === prev.error && d.note === prev.note && d.hello === prev.hello && samePin(d.pin, prev.pin);
}

/** Sink workers time the active chain stage. Only its independent requests count here. */
export function moduleProblem(s: Session, now: number, limit: number, horizon: number) {
  const scope = requestScope(s.ready, s.info.status === 'stopped', s.outstanding, s.sinkOutstanding ?? 0);
  if (scope === RequestScope.Inactive) return;
  if (scope === RequestScope.Local) {
    const silentFor = now - s.lastReply;
    const silence = replySilence(silentFor, limit, horizon);
    if (silence === Silence.TimedOut) return `no audio for ${Math.round(silentFor)} ms`;
    if (silence === Silence.Starved) s.info.status = 'starved';
  }
  const elapsed = s.slowSince == null ? undefined : now - s.slowSince;
  const load = renderLoad(s.msAvg, s.blocks, BLOCK_MS, elapsed);
  if (load === LoadAction.Start) s.slowSince = now;
  if (load === LoadAction.Clear) s.slowSince = null;
  if (load === LoadAction.Stop) return `too slow: ${s.msAvg.toFixed(1)} ms to render each ${BLOCK_MS.toFixed(1)} ms block (more than ${Math.round(SLOW_SHARE * 100)}% of real time)`;
}

const stateNames: Record<ModuleState, ModuleHealth['state']> = {
  [ModuleState.Missing]: 'missing',
  [ModuleState.Stopped]: 'stopped',
  [ModuleState.Loading]: 'loading',
  [ModuleState.Running]: 'running',
  [ModuleState.NotAnswering]: 'not answering',
  [ModuleState.Idle]: 'idle',
};

function moduleIdentity(info?: DeviceInfo) {
  return {
    kind: info?.kind ?? '', track: info?.track ?? -1, slot: info?.slot ?? -1,
    title: info?.hello?.name ?? info?.kind ?? '',
    ...(info?.error ? { error: info.error } : {}),
  };
}

const measuredMs = (ms = NaN) => Number.isFinite(ms) && ms >= 0 ? Math.round(ms * 1000) / 1000 : null;

/** One module's state as the agent and the health panel read it. */
export function moduleHealth(instanceId: string, s: Session | undefined, f: DeviceInfo | undefined,
  lastWatch: number, restarts: number): ModuleHealth {
  const info = s?.info ?? f, now = performance.now();
  const since = s ? Math.round(now - s.lastBlockAt) : null;
  const state = stateNames[moduleState(!!info, info?.status === 'stopped', !!s?.ready,
    s && s.blocks > 0 ? since : null, s && s.outstanding > 0 ? now - lastWatch : null)];
  return {
    id: instanceId, ...moduleIdentity(info), state, blocks: s?.blocks ?? 0, last_block_ms: since,
    answering: state === 'idle' || state === 'loading' ? null : state === 'running',
    restarts, ms_per_block: measuredMs(s?.msAvg), ms_peak: measuredMs(s?.msPeak),
  };
}

/**
 * Live XRUNs over the last few seconds, and what their pattern says. Each ring of the mixer (a track, a return, the
 * master chain) counts a starved quantum when its block was not there in time. One chain starving points at what
 * runs on it; every chain at once means the studio as a whole is behind (too much to render for this machine right
 * now, or the page is busy), which no single module explains; only the returns and master means the bus path, which
 * waits for every track before its own effects run, is the late part.
 */
export function reportXruns(starveLog: readonly {at: number; rings: number[]}[], devices: ReadonlyMap<string, Session>,
  total: number, horizon: number): XrunReport {
  const now = performance.now();
  const log = starveLog.filter((e) => now - e.at <= XRUN_WINDOW_MS);
  const span = Math.max(1, Math.min(XRUN_WINDOW_MS, log.length ? now - log[0]!.at + 21 : XRUN_WINDOW_MS)) / 1000;
  const sums = new Map<number, number>();
  for (const e of log) e.rings.forEach((v, i) => { if (v > 0) sums.set(i, (sums.get(i) ?? 0) + v); });
  const perSecond = [...sums.values()].reduce((a, b) => a + b, 0) / span;
  const starving = [...sums].sort((a, b) => b[1] - a[1]).map(([i, v]) => ({ chain: chainLabel(i), ring: i, per_second: Math.round(v / span) }));
  const live = new Set<number>();
  for (const d of devices.values()) if (d.ready && d.info.status !== 'stopped') live.add(d.info.track);
  const tracksStarving = starving.filter((r) => isTrackChain(r.ring)).length;
  const busesOnly = starving.length > 0 && tracksStarving === 0;
  const pattern: XrunReport['pattern'] = starving.length === 0 ? 'none' : busesOnly ? 'buses'
    : starving.length >= Math.max(3, live.size * 0.6) ? 'everything' : starving.length === 1 ? 'one chain' : 'some chains';
  const sessions = [...devices.values()].filter((d) => d.msAvg > 0 && d.info.status !== 'stopped');
  const modulesMs = sessions.reduce((a, d) => a + d.msAvg, 0);
  const slowest = sessions.sort((a, b) => b.msAvg - a.msAvg).slice(0, 5).map((d) => ({
    module: d.info.hello?.name ?? d.info.kind, where: `${d.info.track === MASTER_CHAIN ? 'master' : chainLabel(d.info.track)} chain ${d.info.slot}`,
    ms_per_block: Math.round(d.msAvg * 100) / 100, share: Math.round((d.msAvg / BLOCK_MS) * 100) / 100,
  }));
  // Module time per starving chain: only a real share of the budget makes the chain's modules the suspect. Otherwise
  // the chains that starve first are the longest paths (effects in series, returns and master waiting on tracks).
  const chainMs = new Map<number, number>();
  for (const d of sessions) chainMs.set(d.info.track, (chainMs.get(d.info.track) ?? 0) + d.msAvg);
  const suspects = starving.filter((r) => (chainMs.get(r.ring) ?? 0) > BLOCK_MS * 0.15);
  const top = slowest[0];
  const heavy = top && top.share > 0.25 ? `${top.module} (${top.where}) alone takes ${Math.round(top.share * 100)}% of each block's real time. Start there.` : '';
  const timing = `Modules report ${modulesMs.toFixed(1)} ms in total per ${BLOCK_MS.toFixed(1)} ms block.`;
  const checkView = 'A busy view can delay audio replies. Try reducing the timeline track height or closing the editor, then check XRUNs again before changing the song.';
  const reading = pattern === 'none' ? 'no XRUNs in the last few seconds'
    : pattern === 'everything' ? `Many chains are missing deadlines together. ${timing} ${heavy || checkView}`
    : pattern === 'buses' ? `Only the returns or master are late. They wait for the tracks before running their effects. ${timing} ${heavy || checkView}`
    : suspects.length ? `Check the modules on ${suspects.map((r) => `${r.chain} (${(chainMs.get(r.ring) ?? 0).toFixed(1)} ms)`).join(', ')}. They use a large share of the ${BLOCK_MS.toFixed(1)} ms block. ${heavy || 'Compare ms_per_block in module_health check.'}`
    : `Missed deadlines on ${starving.map((r) => r.chain).join(', ')}. Longer paths through effects, returns and the master can fall behind first. ${timing} ${heavy || checkView}`;
  return {
    total, per_second: Math.round(perSecond), pattern, starving: starving.slice(0, 8).map(({ chain, per_second }) => ({ chain, per_second })), reading,
    budget_ms: Math.round(BLOCK_MS * 100) / 100, horizon_ms: horizon, modules_ms: Math.round(modulesMs * 100) / 100, slowest,
  };
}
