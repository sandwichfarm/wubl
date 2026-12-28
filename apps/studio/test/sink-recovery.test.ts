import { expect, it, vi } from 'vitest';
import { RINGS } from '@wubl/engine';
import type { ChainReply } from '@wubl/host';
import { Studio } from '../src/audio/studio.ts';
import { LoadGovernor } from '../src/audio/load.ts';

interface TestSession {
  info: { instanceId: string; track: number; slot: number; status: string; kind: string; hello: { latency?: number; sidechain?: boolean } | null };
  encoding: 'f32'; ready: boolean; outstanding: number; sinkOutstanding?: number;
  lastReply: number; blocks: number; lastBlockAt: number; msAvg: number; msPeak: number;
  slowSince: number | null; handle: { instanceId: string };
}
interface TestJob { owner?: TestSession; track: number; t0: number; frames: number; bpm: number; playing: boolean; direct: boolean; fxEvents: unknown[][]; lat: { out: number[] }; effects?: { id: string; kind?: string; bypass?: boolean }[]; stage?: number }
interface StudioHarness {
  audio: { native?: boolean; running?: boolean; start?: (receive: (message: unknown) => void) => Promise<void>; send?: (message: unknown) => void };
  sinkWorker: boolean; dsp?: undefined; pushGains: () => void;
  devices: Map<string, TestSession>; jobs: Map<number, TestJob>; sessionAt: (_track: number, slot: number) => TestSession | undefined;
  levelTaps: Set<unknown>; nextStage: (_job: TestJob) => TestSession | undefined; chainDone: () => void; flowCount: number;
  listeners: Set<() => void>; governor: LoadGovernor; exporting: boolean;
  host: { runtimePlacement?: string; sendChain: (_stages: unknown, _block: unknown, done: (reply: ChainReply) => void, _open?: unknown, onSlow?: (stage: number) => void) => boolean };
  canRender: (_session: TestSession) => boolean; drainMixerRoute: () => void; stopDevice: (session: TestSession, reason: string) => void;
  plan: { busy: boolean }; inputTracks: Set<number>; directOwners: Map<number, unknown>; mounting: Map<string, unknown>;
  routedFailures: number; lostBlocks: number; retireChain: (job: TestJob) => void;
  onBlock: (session: TestSession, message: Record<string, unknown>) => void;
  routeChain: (session: TestSession, track: { effects: { id: string; kind: string; bypass?: boolean; ms?: 'mid' | 'side'; mix?: number }[] }, job: TestJob, notes: readonly unknown[]) => boolean;
  start: () => Promise<void>; recalibrate: () => void; horizonLock: number | null; readonly performanceReport: { calibration: string };
}

function session(id: string, slot: number): TestSession {
  return { info:{instanceId:id,track:0,slot,status:'streaming',kind:id,hello:null}, encoding:'f32', ready:true,
    outstanding:0, lastReply:0, blocks:0, lastBlockAt:0, msAvg:0, msPeak:0, slowSince:null,
    handle:{instanceId:id} };
}

it('does not credit stale or duplicate blocks toward a later outstanding render', () => {
  const studio: StudioHarness = Object.create(Studio.prototype);
  const s = session('instrument',0);
  studio.devices = new Map([['instrument',s]]);
  studio.jobs = new Map(); studio.sessionAt = () => s;
  studio.levelTaps = new Set(); studio.nextStage = () => undefined;
  studio.chainDone = vi.fn(); studio.flowCount = 0;
  s.outstanding = 1;
  const block = {t0:512,frames:512,pcm:new Float32Array(1024),ms:1};
  studio.onBlock(s, block);
  expect(s.outstanding).toBe(1);
  expect(s.blocks).toBe(0);
  studio.jobs.set(512 * RINGS, {owner:s,track:0,t0:512,frames:512,bpm:120,playing:false,direct:false,fxEvents:[],lat:{out:[]},stage:0,effects:[]});
  studio.onBlock(s, block);
  expect(s.blocks).toBe(1);
  expect(s.outstanding).toBe(0);
  s.outstanding = 1;
  studio.onBlock(s, block);
  expect(s.outstanding).toBe(1);
  expect(s.blocks).toBe(1);
  expect(studio.chainDone).toHaveBeenCalledOnce();
});

it('routes zero-latency shaped inserts with their own events and skips bypassed slots', () => {
  const studio: StudioHarness = Object.create(Studio.prototype);
  const inst = session('instrument', 0), first = session('first', 1), last = session('last', 3);
  const send = vi.fn((..._args: unknown[]) => true);
  studio.host = { sendChain: send };
  studio.sessionAt = (_track, slot) => slot === 1 ? first : slot === 3 ? last : undefined;
  studio.canRender = () => true; studio.drainMixerRoute = vi.fn();
  studio.levelTaps = new Set(); studio.plan = { busy:false }; studio.inputTracks = new Set();
  studio.mounting = new Map(); studio.flowCount = 0;
  const track = { effects:[{id:'first',kind:'first',ms:'mid' as const,mix:0.4},
    {id:'bypass',kind:'bypass',bypass:true}, {id:'last',kind:'last',ms:'side' as const}] };
  const event = { type:'param', id:'gain', value:0.5 };
  const job = {track:0,t0:512,frames:512,bpm:120,playing:true,direct:false,fxEvents:[[event],[],[]],lat:{out:[0]}};
  expect(studio.routeChain(inst, track, job, [])).toBe(true);
  expect(send.mock.calls[0]?.[0]).toEqual([
    {handle:inst.handle,events:[]}, {handle:first.handle,events:[event],slot:{ms:'mid',mix:0.4}},
    {handle:last.handle,events:[],slot:{ms:'side',mix:undefined}},
  ]);
});

it('keeps shaped delayed dry and other unsafe chains in Studio', () => {
  const studio: StudioHarness = Object.create(Studio.prototype);
  const inst = session('instrument', 0), fx = session('effect', 1);
  const send = vi.fn((..._args: unknown[]) => true);
  studio.host = {sendChain:send}; studio.sessionAt = () => fx; studio.canRender = () => true;
  studio.levelTaps = new Set();
  const track = {effects:[{id:'effect',kind:'effect',mix:0.5}]};
  const job = {track:0,t0:512,frames:512,bpm:120,playing:true,direct:false,fxEvents:[[]],lat:{out:[0]}};
  fx.info.hello = {latency:128};
  expect(studio.routeChain(inst,track,job,[])).toBe(false);
  fx.info.hello = null; inst.info.hello = {sidechain:true};
  expect(studio.routeChain(inst,track,job,[])).toBe(false);
  inst.info.hello = null; studio.levelTaps.add({});
  expect(studio.routeChain(inst,track,job,[])).toBe(false);
  expect(send).not.toHaveBeenCalled();
});

it('reapplies a saved horizon lock after the native mixer starts', async () => {
  let ready = false;
  const sent: unknown[] = [];
  const studio: StudioHarness = Object.create(Studio.prototype);
  studio.audio = {
    native: true,
    start: async () => { ready = true; },
    send: (message: unknown) => { if (ready) sent.push(message); },
  };
  studio.sinkWorker = false;
  studio.dsp = undefined;
  studio.pushGains = vi.fn();

  studio.horizonLock = 80; // settings restore this before audio.start creates the mixer
  expect(sent).toEqual([]);
  await studio.start();
  expect(sent).toContainEqual({ t: 'horizon', ms: 80 });
});

it('publishes calibration completion when audio is stopped', () => {
  class WorkerMock {
    onerror: ((event: ErrorEvent) => void) | null = null;
    onmessageerror: ((event: MessageEvent) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    postMessage() { this.onmessage?.({ data: { poly: 0.2, transport: 0.03 } } as MessageEvent); }
    terminate() {}
  }
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
    clear: () => undefined,
    key: () => null,
    length: 0,
  });
  vi.stubGlobal('Worker', WorkerMock);
  try {
    const studio: StudioHarness = Object.create(Studio.prototype);
    studio.governor = new LoadGovernor(48000, 512, 8);
    studio.listeners = new Set();
    studio.exporting = false;
    studio.audio = { running: false };
    studio.host = { runtimePlacement: 'page', sendChain: vi.fn() };

    studio.recalibrate();
    expect(studio.performanceReport.calibration).toBe('ready');
  } finally { vi.unstubAllGlobals(); }
});

function activeChain() {
  const studio: StudioHarness = Object.create(Studio.prototype);
  const inst = session('instrument',0), fx = session('effect',1);
  let finish: (reply: ChainReply) => void = () => {};
  let slow: (stage: number) => void = () => {};
  studio.devices = new Map([['instrument',inst],['effect',fx]]);
  studio.host = {sendChain: (_stages:unknown,_block:unknown,done:typeof finish,_open?:unknown,onSlow?:typeof slow) => { finish=done; slow=onSlow ?? (() => {}); return true; }};
  studio.sessionAt = (_track:number,slot:number) => slot === 1 ? fx : inst;
  studio.canRender = () => true; studio.drainMixerRoute = vi.fn(); studio.stopDevice = vi.fn();
  studio.levelTaps = new Set(); studio.plan = {busy:false}; studio.inputTracks = new Set();
  studio.directOwners = new Map(); studio.mounting = new Map(); studio.sinkWorker = true;
  studio.routedFailures = 0; studio.lostBlocks = 0; studio.flowCount = 0; studio.retireChain = vi.fn();
  const track = {effects:[{id:'effect',kind:'effect'}]};
  const job = {track:0,t0:512,frames:512,bpm:120,playing:true,direct:false,fxEvents:[[]],lat:{out:[0]}};
  expect(studio.routeChain(inst,track,job,[])).toBe(true);
  expect(inst.outstanding).toBe(1); expect(fx.outstanding).toBe(1);
  return { studio, inst, fx, job, finish, slow };
}

it('targets only the stalled sink stage', () => {
  const { studio, fx, slow } = activeChain();
  slow(1);
  expect(studio.stopDevice).toHaveBeenCalledExactlyOnceWith(fx, expect.stringContaining('active sink stage'));
});

it.each([
  [1, 'invalid block reply', 'malformed block'],
  [1, 'processor declined', 'device fault: processor declined'],
  [1, 'cancelled', 'device fault: cancelled'],
  [0, 'chain timed out', 'device fault: chain timed out'],
] as const)('isolates a failure at sink stage %i with message "%s"', (stage, error, reason) => {
  const { studio, inst, fx, finish } = activeChain();
  finish({ms:stage ? [null] : [], error, stage});
  expect(studio.stopDevice).toHaveBeenCalledExactlyOnceWith(stage ? fx : inst, reason);
  expect(studio.retireChain).not.toHaveBeenCalled();
  expect(studio.routedFailures).toBe(1); expect(studio.lostBlocks).toBe(1);
  expect(inst.outstanding).toBe(0); expect(fx.outstanding).toBe(0);
  expect(inst.sinkOutstanding).toBe(0); expect(fx.sinkOutstanding).toBe(0);
});

it('retires an edited chain without recording a fault or losing a block', () => {
  const { studio, job, finish } = activeChain();
  finish({ms:[], error:'cancelled'});
  expect(studio.retireChain).toHaveBeenCalledExactlyOnceWith(job);
  expect(studio.stopDevice).not.toHaveBeenCalled();
  expect(studio.routedFailures).toBe(0); expect(studio.lostBlocks).toBe(0);
});

it.each([
  { error:'chain timed out' },
  { error:'send failed: unavailable' },
  { error:'channel unavailable or block already in flight' },
  { error:'processor declined', stage:1, deliveryFailed:true },
] as const)(
  'counts a chain error without blaming any processor ($error)', failure => {
    const { studio, finish } = activeChain();
    finish({ms:[], ...failure});
    expect(studio.stopDevice).not.toHaveBeenCalled();
    expect(studio.retireChain).not.toHaveBeenCalled();
    expect(studio.routedFailures).toBe(1); expect(studio.lostBlocks).toBe(1);
  },
);
