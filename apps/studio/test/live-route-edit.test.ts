import { afterEach, expect, it, vi } from 'vitest';
import { emptyProject, RETURN_A, type DeviceRef, type Project } from '@wubl/engine';
import type { Hello } from '@wubl/protocol';
import type { Session } from '../src/audio/sessions.ts';
import { LiveQuality } from '../src/audio/load.ts';
import { Studio } from '../src/audio/studio.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fixture(sidechain = false) {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('AudioContext', class {});
  const p = emptyProject();
  const a = { id:'a', kind:'poly', params:{} };
  const b = { id:'b', kind:'keys', params:{}, sidechain:sidechain ? p.tracks[0]!.id : undefined };
  const fx = { id:'insert', kind:'fx-delay', params:{} };
  const project: Project = { ...p, tracks:[
    { ...p.tracks[0]!, instrument:a, effects:[fx] },
    { ...p.tracks[1]!, instrument:b, effects:[] },
  ] };
  const st = new Studio(project, {} as HTMLElement);
  vi.spyOn(st,'pushGains').mockImplementation(()=>{});
  const sent = vi.spyOn(st.audio,'send').mockImplementation(()=>{});
  const register = (ref: DeviceRef, track: number, slot: number) => {
    const s: Session = {
      info:{ instanceId:ref.id, kind:ref.kind, track, slot, status:'streaming',
        hello:ref.sidechain ? {sidechain:true} as Hello : null },
      encoding:'f32', ready:true, sent:new Set(), outstanding:0, lastReply:0, lastBlockAt:0,
      blocks:0, msAvg:0, msPeak:0, slowSince:null,
      handle:{ send:vi.fn(), close:vi.fn() } as unknown as Session['handle'],
    };
    st.devices.set(ref.id, s);
    return s;
  };
  const first = register(a,0,0), other = register(b,1,0), effect = register(fx,0,1);
  function dispatch() {
    const plan = st.scheduler.next(false);
    st['dispatch'](plan, performance.now());
    return (s:Session) => st['onBlock'](s, { t0:plan.t0, frames:512, pcm:new Float32Array(1024), ms:1 });
  }
  async function move() {
    st.setProject({ ...project, tracks:[...project.tracks].reverse() });
    await st.syncDevices();
  }
  return {st, project, first, other, effect, sent, dispatch, move};
}

it('cannot accept a moved instrument into the other chain for the same frame', async () => {
  const {st, first, other, effect, dispatch, move, sent} = fixture();
  const stale = dispatch();
  expect(first.outstanding).toBe(1);
  await move();
  expect(first.info.track).toBe(1);
  const next = dispatch();
  stale(first); stale(other);
  expect(first.outstanding).toBe(1);
  expect(other.outstanding).toBe(1);
  expect(effect.handle.send).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalledWith(expect.objectContaining({t:'blk'}));
  expect(st.routingDiagnostics).toMatchObject({cancelledChains:2, retiredMeasurements:1, lostBlocks:0});
  next(first); next(other); next(effect);
  expect(effect.handle.send).toHaveBeenCalledOnce();
  expect(st['governor'].inFlightSince(0)).toBe(0);
  expect([first.blocks,other.blocks,effect.blocks]).toEqual([1,1,1]);
});

it('cancels the old effect request and ignores its late block without losing a sibling', async () => {
  const {st, project, first, other, effect, dispatch, sent} = fixture();
  const deliver = dispatch();
  deliver(first);
  expect(effect.outstanding).toBe(1);
  st.setProject({ ...project, tracks:[{ ...project.tracks[0]!, effects:[] }, project.tracks[1]!] });
  await st.syncDevices();
  expect(st['governor'].inFlightSince(0)).toBe(1);
  deliver(effect); deliver(other);
  expect(st.routingDiagnostics).toMatchObject({cancelledChains:1, retiredMeasurements:1});
  expect(sent).toHaveBeenCalledWith(expect.objectContaining({t:'blk',track:1}));
  expect(effect.blocks).toBe(0);
  expect(other.blocks).toBe(1);
});

it('does not send an obsolete sidechain request when the old source replies', async () => {
  const {st, project, first, other, effect, dispatch} = fixture(true);
  const deliver = dispatch();
  expect(st['sidechains'].pending).toBe(1);
  st.setProject({ ...project, tracks:[project.tracks[0]!, { ...project.tracks[1]!, instrument:null }] });
  await st.syncDevices();
  deliver(first); deliver(effect);
  expect(st['sidechains'].pending).toBe(0);
  expect(other.handle.send).not.toHaveBeenCalled();
  expect(other.outstanding).toBe(0);
  expect(st['governor'].inFlightSince(0)).toBe(0);
});

it('detaches both ends before cancelling a source whose consumer also moved', async () => {
  const {st, project, other, dispatch} = fixture(true);
  dispatch();
  const added = { ...project.tracks[0]!, id:'new', instrument:null, effects:[] };
  st.setProject({ ...project, tracks:[added,...project.tracks] });
  await st.syncDevices();
  expect(st['sidechains'].pending).toBe(0);
  expect(other.handle.send).not.toHaveBeenCalled();
  expect(st.routingDiagnostics).toMatchObject({cancelledChains:2, retiredMeasurements:1});
  expect(st['governor'].inFlightSince(0)).toBe(0);
});

it('does not deliver a group mix into the ring of its replacement', async () => {
  const {st, project, other, dispatch, sent} = fixture();
  const group = { ...project.tracks[0]!, id:'group', group:true, instrument:null, effects:[] };
  const tracks = [{ ...project.tracks[0]!, output:group.id }, project.tracks[1]!, group];
  st.setProject({ ...project, tracks });
  const reply = dispatch();
  expect(st['buses'].size).toBe(1);
  st.setProject({ ...project, tracks:[group,project.tracks[1]!,tracks[0]!] });
  await st.syncDevices();
  reply(other);
  expect(st['buses'].size).toBe(0);
  expect(st.routingDiagnostics).toMatchObject({cancelledChains:2, retiredMeasurements:1});
  expect(sent).not.toHaveBeenCalledWith(expect.objectContaining({t:'blk',track:2}));
  expect(other.blocks).toBe(1);
});

it('leaves a stopped processor’s failed job visible to the stall check', async () => {
  const {st, first, other, dispatch, move} = fixture();
  const reply = dispatch();
  reply(other);
  first.info.status = 'stopped';
  await move();
  const g = st['governor'];
  g.update(performance.now()+1600, {horizon:40, locked:false, xruns:3, buffer:0}, []);
  expect(g.report).toMatchObject({stalled:true,xruns:3});
  expect(g.retiredMeasurements).toBe(0);
});

it('retires a cancelled sink request and releases the surviving bus with a missing input', async () => {
  const {st, project, dispatch, sent} = fixture();
  const replies = new Map<number, () => void>();
  Object.assign(st, { sinkWorker:true });
  vi.spyOn(st.host,'sendChain').mockImplementation((_stages,block,done) => {
    replies.set(block.track, () => done({ms:[], error:'cancelled'}));
    return true;
  });
  vi.spyOn(st.host,'cancelChains').mockImplementation(track => {
    if (track !== undefined) { replies.get(track)?.(); replies.delete(track); }
  });
  const loss = vi.spyOn(st['buses'],'done');
  st.setProject({ ...project, tracks:project.tracks.map((t,i) => !i ? t : {...t, sends:[{db:-6}]}) });
  dispatch();
  expect(replies.size).toBe(2);
  st.setProject({ ...project, tracks:[project.tracks[0]!, { ...project.tracks[1]!, instrument:null }] });
  await st.syncDevices();
  expect(st.routingDiagnostics).toMatchObject({cancelledChains:1, lostBlocks:0});
  expect(replies.has(1)).toBe(false);
  expect(loss).toHaveBeenCalledWith(1, expect.any(Number), null);
  expect(sent).toHaveBeenCalledWith(expect.objectContaining({t:'blk',track:RETURN_A}));
  expect(st['governor'].inFlightSince(0)).toBe(1);
});

it('stops charging for a bypassed insert before reducing a different instrument', () => {
  const {st, project, first, other, effect} = fixture();
  first.quality = new LiveQuality(2);
  for (const s of [first,other,effect]) Object.assign(s, { blocks:100, lastBlockAt:0, msAvg:s===effect ? 10 : 0.1 });
  st.setAdaptiveQuality(true);
  const observe = (now:number) => st['observeLoad'](now, {t:'meters', frame:0, peaks:[], master:[0,0], starved:[]});
  observe(0);
  expect(st['governor'].report.load).toBeGreaterThan(0.9);
  const bypass = { ...project.tracks[0]!.effects[0]!, bypass:true };
  st.setProject({ ...project, tracks:[{ ...project.tracks[0]!, effects:[bypass] }, project.tracks[1]!] });
  for (let now=250; now<=1250; now+=250) observe(now);
  expect(st['governor'].report.load).toBeLessThan(0.1);
  expect(first.quality.reduced).toBe(false);
  expect(st['governor'].report.tracks.map(t=>t.ms)).toEqual([0.1,0.1]);
  effect.quality = new LiveQuality(2);
  const resumed = { ...project.tracks[0]!.effects[0]!, params:{quality:0} };
  st.setProject({ ...project, tracks:[{ ...project.tracks[0]!, effects:[resumed] }, project.tracks[1]!] });
  expect(effect.quality.sentTier).toBe(0);
  observe(1500);
  expect(st['governor'].report.load).toBeGreaterThan(0.9);
});
