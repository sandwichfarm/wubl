import { afterEach, expect, it, vi } from 'vitest';
import { editModule, emptyArrangement, emptyProject, LiveFifo, RETURN_A, type DeviceRef, type Project } from '@wubl/engine';
import { encodePcm, type Hello, type Render } from '@wubl/protocol';
import type { Session } from '../src/audio/sessions.ts';
import { LiveQuality } from '../src/audio/load.ts';
import { Studio } from '../src/audio/studio.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fixture(sidechain = false, params: Record<string, number> = {}) {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('AudioContext', class {});
  const p = emptyProject();
  const a = { id:'a', kind:'poly', params:{} };
  const b = { id:'b', kind:'keys', params:{}, sidechain:sidechain ? p.tracks[0]!.id : undefined };
  const fx = { id:'insert', kind:'fx-delay', params };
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
    return (s:Session, value=0) => st['onBlock'](s, { t0:plan.t0, frames:512, pcm:new Float32Array(1024).fill(value), ms:1 });
  }
  async function move() {
    st.setProject({ ...project, tracks:[...project.tracks].reverse() });
    await st.syncDevices();
  }
  return {st, project, first, other, effect, sent, dispatch, move};
}

it('finishes in-flight jobs on their original rings while following instruments to the new slots', async () => {
  const {st, first, other, effect, dispatch, move, sent} = fixture();
  vi.mocked(st.pushGains).mockRestore();
  st.pushGains();
  const old = dispatch();
  const cutover = st.scheduler.frontier;
  await move();
  expect(first.info.track).toBe(1);
  expect(sent).toHaveBeenCalledWith(expect.objectContaining({t:'gains', at:cutover}));
  expect(sent).toHaveBeenCalledWith(expect.objectContaining({t:'expectTracks', at:cutover}));
  const next = dispatch();
  old(first, .25); old(other, .5);
  expect(first.outstanding).toBe(1);
  expect(other.outstanding).toBe(1);
  const render = vi.mocked(effect.handle.send).mock.calls[0]![0] as {input:Float32Array};
  expect(render.input[0]).toBe(.25);
  old(effect, .125);
  next(first, .0625); next(other, .75); next(effect, .1875);
  const outputs = sent.mock.calls.flatMap(([m]) => m.t === 'blk' ? [[m.t0, m.track, m.data[0]]] : []);
  expect(outputs).toEqual([[cutover-512,1,.5], [cutover-512,0,.125], [cutover,0,.75], [cutover,1,.1875]]);
  expect(effect.handle.send).toHaveBeenCalledTimes(2);
  expect(st.routingDiagnostics).toMatchObject({cancelledChains:0, retiredMeasurements:0, lostBlocks:0});
  expect(st['governor'].inFlightSince(0)).toBe(0);
  expect([first.blocks,other.blocks,effect.blocks]).toEqual([2,2,2]);
});

it('keeps a half-completed chain on its original ring through consecutive moves', async () => {
  const {st, project, first, other, effect, dispatch, move, sent} = fixture();
  const a = dispatch();
  a(first); a(other);
  await move();
  const b = dispatch();
  b(first); b(other);
  st.setProject(project);
  await st.syncDevices();
  a(effect, .25); b(effect, .5);
  expect(sent.mock.calls.flatMap(([m]) => m.t === 'blk' ? [[m.track, m.data[0]]] : []))
    .toEqual([[1,0],[0,0],[0,.25],[1,.5]]);
  expect(st['jobs'].size).toBe(0);
});

it('retains the original sidechain and its next dispatch after a move', async () => {
  const {st, first, other, effect, dispatch, move} = fixture(true);
  vi.mocked(st.pushGains).mockRestore();
  const a = dispatch();
  await move();
  const b = dispatch();
  a(first); b(first); a(effect, .25); b(effect, .5);
  const inputs = vi.mocked(other.handle.send).mock.calls.map(([r]) => (r as {sidechain:Float32Array}).sidechain[0]);
  expect(inputs).toEqual([.25,.5]);
  a(other); b(other);
  expect(st['sidechains'].pending).toBe(0);
  expect(st['jobs'].size).toBe(0);
});

it('does not follow a moved instrument into a different chain with the same id', async () => {
  const {st, project, first, other, effect, dispatch, sent} = fixture();
  const old=dispatch();
  st.setProject({...project,tracks:[project.tracks[1]!,{...project.tracks[0]!,effects:[]}]});
  await st.syncDevices();
  old(first); old(other);
  expect(sent).not.toHaveBeenCalledWith(expect.objectContaining({t:'blk'}));
  expect(effect.handle.send).not.toHaveBeenCalled();
  expect(st.routingDiagnostics).toMatchObject({cancelledChains:2, retiredMeasurements:1, lostBlocks:0});
});

it('lets a pending worker reply finish under the old mixer lease during a move', async () => {
  const {st, dispatch, move, sent} = fixture();
  Object.assign(st, { sinkWorker:true });
  const reply: (() => void)[] = [];
  vi.spyOn(st.host,'sendChain').mockImplementation((_stages,block,done,open) => {
    open?.();
    reply.push(() => done({ms:[.01,.02],pcm:new Float32Array(1024).fill(.25 + .25 * block.track)}));
    return true;
  });
  const cancel = vi.spyOn(st.host,'cancelChains');
  dispatch();
  const until=st.scheduler.frontier;
  await move();
  expect(cancel).not.toHaveBeenCalled();
  expect(sent).toHaveBeenCalledWith(expect.objectContaining({t:'pcmClose',track:0,until}));
  for (const deliver of reply) deliver();
  expect(sent.mock.calls.flatMap(([m])=>m.t==='blk' ? [[m.track,m.data[0]]] : [])).toEqual([[0,.25],[1,.5]]);
  expect(st.routingDiagnostics).toMatchObject({sinkBlocks:2,cancelledChains:0,lostBlocks:0});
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

it('finishes a pending group on the old ring and sends the next mix to the new one', async () => {
  const {st, project, first, effect, other, dispatch, sent} = fixture();
  const group = { ...project.tracks[0]!, id:'group', group:true, instrument:null, effects:[] };
  const tracks = [{ ...project.tracks[0]!, output:group.id }, project.tracks[1]!, group];
  st.setProject({ ...project, tracks });
  const reply = dispatch();
  expect(st['buses'].size).toBe(1);
  st.setProject({ ...project, tracks:[group,project.tracks[1]!,tracks[0]!] });
  await st.syncDevices();
  const second=dispatch();
  reply(first); reply(effect,.5); reply(other);
  second(first); second(effect,.25); second(other);
  expect(st['buses'].size).toBe(0);
  expect(st.routingDiagnostics).toMatchObject({cancelledChains:0, retiredMeasurements:0});
  const outputs = sent.mock.calls.flatMap(([m]) => m.t === 'blk' ? [[m.t0,m.track]] : []);
  expect(outputs).toHaveLength(6);
  expect(outputs).toContainEqual([st.scheduler.frontier-1024,2]);
  expect(outputs).toContainEqual([st.scheduler.frontier-512,0]);
  expect(other.blocks).toBe(2);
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

it.each([false,true])('keeps voluntary growth out of live input and honors manual locks (native %s)', native => {
  const {st, sent} = fixture(true);
  Object.assign(st.audio, {native});
  st['inputs'][1] = {kind:'live'};
  st.live = 'pending';
  const advice = vi.spyOn(st['governor']['horizonPolicy'], 'update').mockReturnValue(50);
  const observe = (now:number) => st['observeLoad'](now, {t:'meters', frame:0, peaks:[], master:[0,0], starved:[]});
  observe(0);
  expect(st['governor'].report.liveSidechain).toBe('pending');
  st.live = 'on';
  st['liveFifo'] = new LiveFifo(4*512);
  observe(250);
  expect(st.horizonMs).toBe(40);
  expect(sent).not.toHaveBeenCalledWith({t:'horizonBoost', ms:50});
  expect(st['governor'].report.liveSidechain).toEqual({frames:0, underflows:0, overflows:0});
  advice.mockReturnValueOnce(30);
  observe(500);
  if (native) expect(sent).toHaveBeenCalledWith({t:'horizonTrim', ms:30, at:st.audibleFrame});
  else expect(st.horizonMs).toBe(30);
  st.horizonLock = 40;
  st['inputs'][1] = null;
  observe(750);
  expect(st['governor'].report.liveSidechain).toBeUndefined();
  expect(st.horizonMs).toBe(native ? 40 : 30);
  expect(sent).not.toHaveBeenCalledWith({t:'horizonBoost', ms:50});
  st.horizonLock = null;
  observe(1000);
  if (native) expect(sent).toHaveBeenCalledWith({t:'horizonBoost', ms:50});
  else expect(st.horizonMs).toBe(50);
});

it('relaxes input protection for disarmed, stopped and non-sidechain instruments', () => {
  const {st, other} = fixture(true);
  st['inputs'][1] = {kind:'live'};
  expect(st['liveSidechain']()).toBeUndefined();
  st.live = 'pending';
  expect(st['liveSidechain']()).toBe('pending');
  other.info.status = 'stopped';
  expect(st['liveSidechain']()).toBeUndefined();
  other.info.status = 'streaming';
  other.info.hello = {} as Hello;
  expect(st['liveSidechain']()).toBeUndefined();
  other.info.hello = {sidechain:true} as Hello;
  expect(st['liveSidechain']()).toBe('pending');
  // A real starvation indication still counts and can request more lead.
  st['observeStarvation'](100, [1]);
  expect(st.xruns).toBe(1);
  expect(st.horizonMs).toBe(50);
});

it('distinguishes a failed live consumer from a retry or replacement', () => {
  const {st, other} = fixture(true);
  st['inputs'][1] = {kind:'live'};
  st.live = 'pending';
  const id = other.info.instanceId;
  st.devices.delete(id);
  st.failed.set(id, {...other.info, status:'stopped'});
  expect(st['liveSidechain']()).toBeUndefined();
  st['mounting'].set(id, Promise.resolve());
  expect(st['liveSidechain']()).toBe('pending');
  st['mounting'].delete(id);
  st.failed.set(id, {...other.info, status:'stopped', kind:'old-kind'});
  expect(st['liveSidechain']()).toBe('pending');
});

it('protects routed live capture through freezing, monitoring, re-routing and disarm', async () => {
  const {st, project} = fixture(true);
  const [a, b] = project.tracks;
  const routed = {...b!, instrument:{...b!.instrument!, sidechain:'live'}};
  const liveProject = {...project, tracks:[a!, routed]};
  vi.spyOn(st.audio, 'monitor').mockImplementation(()=>{});
  vi.spyOn(st.audio, 'disarm').mockImplementation(()=>{});
  const arm = vi.spyOn(st.audio, 'arm').mockResolvedValue(undefined);
  st.setProject(liveProject);
  const active = st.enableLive();
  expect(st['liveSidechain']()).toBe('pending');
  expect(await active).toBe(true);
  const receive = arm.mock.calls[0]![0];
  receive(new Float32Array(1024), .25);
  const stats = {frames:512, underflows:0, overflows:0};
  expect(st['liveSidechain']()).toEqual(stats);
  st.setMonitoring(true);
  st.holdFrozen('cached', new Float32Array(1024));
  st.setProject({...project, tracks:[a!, {...routed, frozen:{sample:'cached', frames:512}}]});
  expect(st['liveSidechain']()).toBeUndefined();
  st.setProject(liveProject);
  expect(st['liveSidechain']()).toEqual(stats);
  st.setProject(project);
  expect(st['liveSidechain']()).toBeUndefined();
  expect(st.monitoring).toBe(true);
  st.setProject(liveProject);
  expect(st['liveSidechain']()).toEqual(stats);
  st.disableLive();
  receive(new Float32Array(1024), .75);
  expect(st['liveSidechain']()).toBeUndefined();
  expect(st.liveLevel).toBe(0);
});

it('preserves insert automation and both fallback PCM inputs across an in-flight edit', async () => {
  const {st, first, other, effect, dispatch, move} = fixture(true);
  vi.mocked(st.pushGains).mockRestore();
  effect.encoding = other.encoding = 'i16b64';
  const empty = dispatch();
  st.scheduler.param('insert', 'time', 0.25);
  const t = st.scheduler.frontier;
  const change = dispatch();
  await move();
  const next = dispatch();
  empty(first, .25); change(first, -.5); next(first, .75);
  const inserts = vi.mocked(effect.handle.send).mock.calls.map(([r]) => r as Render);
  expect(inserts.map(r => r.events)).toStrictEqual([[], [{kind:'param', t, id:'time', value:.25}], []]);
  expect(inserts.map(r => r.input)).toEqual([.25, -.5, .75].map(v => encodePcm(new Float32Array(1024).fill(v), 'i16b64')));
  for (const r of inserts) expect(Object.keys(r).sort()).toEqual(['bpm','events','frames','input','playing','t0','type']);
  empty(effect, .75); change(effect, -.25); next(effect, -.5);
  const sidechains = vi.mocked(other.handle.send).mock.calls.map(([r]) => (r as Render).sidechain);
  expect(sidechains).toEqual([.75, -.25, -.5].map(v => encodePcm(new Float32Array(1024).fill(v), 'i16b64')));
  empty(other); change(other); next(other);
  expect(st['jobs'].size).toBe(0);
});

it.each(['track', 'master'])('keeps unsent %s edits when a late source loses its audio', async chain => {
  const { st, project, first, other, effect, dispatch } = fixture(false, { time: .25 });
  if (chain === 'master') {
    const tracks = project.tracks.map(t => ({ ...t, effects: [] }));
    st.setProject({ ...project, tracks, masterEffects: project.tracks[0]!.effects });
    await st.syncDevices();
  }
  st.scheduler.param('insert', 'time', .25);
  const old = dispatch();
  // A new block is already waiting for its source when the watchdog
  // removes the old one, one sample beyond its one-second allowance.
  const t = st.scheduler.frontier = 49_152;
  const fresh = dispatch();
  st.audibleFrame = 48_513;
  st['watchdog'](1);
  old(first); old(other);
  expect([first.outstanding, other.outstanding]).toEqual([1, 1]);
  expect(effect.handle.send).not.toHaveBeenCalled();
  fresh(first); fresh(other); fresh(effect);
  expect([first.outstanding, other.outstanding, effect.outstanding]).toEqual([0, 0, 0]);
  const after = dispatch();
  after(first); after(other);
  const renders = vi.mocked(effect.handle.send).mock.calls.map(([r]) => r as Render);
  expect(renders.map(r => [r.t0, r.events])).toEqual([
    [t, [{ kind: 'param', t, id: 'time', value: .25 }]], [t + 512, []],
  ]);
});

it('does not repeat edits sent to an effect that replied late', () => {
  const { st, first, effect, dispatch } = fixture(false, { time: .25 });
  st.scheduler.param('insert', 'time', .25);
  const old = dispatch();
  old(first);
  st.audibleFrame = 48_513;
  st['watchdog'](1);
  old(effect);
  expect(effect.outstanding).toBe(0);
  st.scheduler.frontier = 49_152;
  dispatch()(first);
  expect(vi.mocked(effect.handle.send).mock.calls.map(([r]) => (r as Render).events)).toEqual([
    [{ kind: 'param', id: 'time', value: .25, t: 0 }], [],
  ]);
});

it('yields to newer edits, an explicit repeat and automation holding its value', () => {
  const { st, first, effect, dispatch } = fixture(false, { time: .25, mix: .75, feedback: .5 });
  const automation = [{ device: 'insert', param: 'feedback', points: [{ tick: 0, value: .2 }] }];
  st.setProject({ ...st.project, arrangement: { ...emptyArrangement(2), automation } });
  st.scheduler.play();
  for (const [k, v] of Object.entries(st.project.tracks[0]!.effects[0]!.params)) st.scheduler.param('insert', k, v);
  dispatch();
  expect(st['jobs'].get(0)?.fxEvents[0]).toContainEqual({ kind: 'param', t: 0, id: 'feedback', value: .2 });
  st.audibleFrame = 48_513;
  st['watchdog'](1);
  st.setProject(editModule(st.project, 'insert', fx => ({ ...fx, params: { ...fx.params, time: .8 } })));
  const t = st.scheduler.frontier = 49_152;
  st.scheduler.param('insert', 'time', .8);
  st.scheduler.param('insert', 'mix', .75);
  dispatch()(first);
  const render = vi.mocked(effect.handle.send).mock.calls[0]![0] as Render;
  expect(render.events).toEqual([
    { kind: 'param', t, id: 'time', value: .8 }, { kind: 'param', t, id: 'mix', value: .75 },
  ]);
});

it('emits recording only for live Torus playback and omits it from offline requests', () => {
  const {st, first} = fixture();
  st.scheduler.recording = true;
  const play = {t0:0, frames:512, events:[], bpm:120, playing:true};
  st['sendRender'](first, play);
  first.info = {...first.info, kind:'torus'};
  st['sendRender'](first, play);
  st['sendRender'](first, {...play, playing:false});
  st.exporting = true;
  st['sendRender'](first, play);
  const message = {type:'render', ...play};
  expect(vi.mocked(first.handle.send).mock.calls.map(([r]) => r)).toStrictEqual([
    message, {...message, recording:true}, {...message, playing:false}, {...message, offline:true},
  ]);
});

it.each(['play','clip','scene'])('drops the previous startup target on a same-clock %s restart', async kind => {
  const { st, first, other, effect } = fixture();
  vi.spyOn(st.audio, 'running', 'get').mockReturnValue(true);
  const transport = st.scheduler;
  transport.play();
  st['startup'].clock(0, 4 * 512);
  expect(transport.frontier).toBe(2 * 512);
  const load = st['governor'];
  const pending = load.afterDelivery;
  expect(pending).toBeTypeOf('function');
  transport.play();
  expect(load.afterDelivery).toBe(pending);

  const reply = () => {
    for (const s of [first, other, effect]) {
      st['onBlock'](s, { t0:0, frames:512, pcm:new Float32Array(1024), ms:1 });
    }
    expect(load.inFlightSince(0)).toBe(1);
  };
  // Exercise both an already queued microtask and a reply that arrives after Play.
  if (kind === 'play') reply();
  transport.stop();
  if (kind === 'clip') transport.launch(0, 0);
  else if (kind === 'scene') transport.launchScene(0);
  else transport.play();
  if (kind !== 'play') reply();
  vi.runAllTicks();
  await Promise.resolve();
  expect(transport.frontier).toBe(2 * 512);
  expect(load.afterDelivery).toBeUndefined();

  // The next mixer clock must still start the new run at the original frontier.
  st['startup'].clock(512, 5 * 512);
  expect(transport.frontier).toBe(4 * 512);
  expect(load.inFlightSince(2 * 512)).toBe(2);
});
