import { afterEach, expect, it, vi } from 'vitest';

import type { Render } from '@wubl/protocol';
import { audioBackend, BLOCK, SAMPLE_RATE, type AudioEvent } from '../src/audio/backend.ts';
import { Studio } from '../src/audio/studio.ts';
import { prepareMixer } from '../src/audio/worklet.ts';
import { builtinPin } from '../src/builtin-projection.ts';
import { attach, instrument, playable } from './simulated-studio.ts';

const ready = { t: 'ready', version: 1, engine: 'rust' };
const bytes = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0).buffer;
const module = new WebAssembly.Module(bytes);

class Node {
  port = {
    onmessage: null as null | ((event: { data: unknown }) => void),
    onmessageerror: null as null | (() => void),
    close: vi.fn(),
    postMessage: vi.fn(),
  };
  onprocessorerror: null | (() => void) = null;
  connect = vi.fn();
  disconnect = vi.fn();
  emit(data: unknown) { this.port.onmessage?.({ data }); }
}

interface Startup {
  currentTime?: number;
  onNode?: (node: Node) => void;
  status?: number;
  cloneError?: Error;
  compileError?: Error;
}

function install(options: Startup = {}) {
  const events: AudioEvent[] = [];
  const nodes: Node[] = [];
  const configs: AudioWorkletNodeOptions[] = [];
  const addModule = vi.fn().mockResolvedValue(undefined);
  const media = { addEventListener: vi.fn(), enumerateDevices: vi.fn() };
  const audio = { state: 'running', resume: vi.fn().mockResolvedValue(undefined), sink: vi.fn().mockResolvedValue(undefined) };
  const compile = vi.spyOn(WebAssembly, 'compile').mockResolvedValue(module);
  if (options.compileError) compile.mockRejectedValue(options.compileError);
  const status = options.status ?? 200;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: status === 200, status, arrayBuffer: async () => bytes }));
  vi.stubGlobal('window', {});
  vi.stubGlobal('navigator', { mediaDevices: media });
  vi.stubGlobal('AudioContext', class {
    audioWorklet = { addModule };
    destination = {};
    get state() { return audio.state; }
    resume = audio.resume;
    setSinkId(id: string) { return audio.sink(id); }
    currentTime = options.currentTime ?? 1;
    outputLatency = 0.125;
  });
  vi.stubGlobal('AudioWorkletNode', class extends Node {
    constructor(_ctx: AudioContext, name: string, config: AudioWorkletNodeOptions) {
      super();
      expect(name).toBe('wubl-mixer');
      configs.push(config);
      if (configs.length === 1 && options.cloneError) throw options.cloneError;
      nodes.push(this);
      queueMicrotask(() => {
        if (options.onNode) options.onNode(this);
        else this.emit(ready);
      });
    }
  });
  const backend = audioBackend();
  const start = () => backend.start(event => events.push(event));
  return { backend, start, events, nodes, configs, addModule, compile, media, audio };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('compiles on the main thread and connects stereo only after a compatible first ACK', async () => {
  const mixer = install({ onNode(node) {
    node.emit({ t: 'clock', frame: 1 });
    expect(node.connect).not.toHaveBeenCalled();
    node.emit(ready);
    node.emit(ready);
  } });
  const { backend, nodes, events, configs } = mixer;
  expect(backend.running).toBe(false);
  await mixer.start();
  expect(mixer.addModule).toHaveBeenCalledOnce();
  expect(mixer.compile).toHaveBeenCalledWith(bytes);
  expect(configs).toEqual([{ numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { module } }]);
  const node = nodes[0]!;
  expect(node.connect).toHaveBeenCalledExactlyOnceWith(backend.ctx?.destination);
  expect(backend.running).toBe(true);
  expect(backend.position()).toBe(42000);
  expect(backend.latency).toBe(0.125);
  node.emit({ t: 'clock', frame: 512 });
  expect(events.map(e => e.t)).toEqual(['output', 'clock']);
  const data = Float32Array.of(0.5, 0.5);
  const block = { t: 'blk', t0: 0, track: 0, data } as const;
  backend.send(block);
  backend.send({ t: 'horizon', ms: 40 });
  backend.send({ t: 'horizonBoost', ms: 20 });
  backend.send({ t: 'horizonTrim', ms: 10, at: 0 });
  expect(node.port.postMessage).toHaveBeenCalledExactlyOnceWith(block, [data.buffer]);
  backend.send({ t: 'flush' });
  expect(node.port.postMessage).toHaveBeenLastCalledWith({ t: 'flush' }, []);
});

it('catches up from queued worklet clocks without replaying expired pulls or dropping meter reports', async () => {
  const { start, nodes, events } = install({ currentTime: 4 });
  await start();
  const now = SAMPLE_RATE * 4;
  const node = nodes[0]!;
  const meters = { t: 'meters', frame: 2 * BLOCK, peaks: [], master: [0, 0], starved: [7] };
  // No guest has received a turn. Replaying all 375 clocks would consume
  // more than the 256 outstanding pulls available on a single device flow.
  for (let frame = BLOCK; frame <= now; frame += BLOCK) {
    node.emit({ t: 'clock', frame });
    if (frame === meters.frame) node.emit(meters);
  }
  node.emit({ t: 'clock', frame: now + BLOCK });
  expect(events.filter(e => e.t !== 'output')).toEqual([
    meters, { t: 'clock', frame: now }, { t: 'clock', frame: now + BLOCK },
  ]);
});

async function audition() {
  vi.useFakeTimers();
  const { nodes } = install({ currentTime: 0 });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('Worker', undefined);
  const device = (kind: string) => ({ id: kind, kind, pin: builtinPin(kind, 'iframe'), params: {} });
  const acid = device('acid');
  const saturation = device('fx-saturate');
  const studio = new Studio(playable(acid, [saturation]), {} as HTMLElement);
  await studio.start();
  const source = await attach(studio, acid);
  const insert = await attach(studio, saturation, { ...instrument, role: 'effect' });
  const requests: Render[] = [];
  source.respond(request => {
    requests.push(request);
    return new Float32Array(2 * request.frames).fill(0.125);
  });
  insert.respond(request => request.input instanceof Float32Array ? request.input : undefined);
  let now = 0;
  let latest = 0;
  const node = nodes[0]!;
  Object.defineProperty(studio.ctx, 'currentTime', { get: () => now / SAMPLE_RATE });
  function clock(frame: number, current: number) {
    now = current;
    latest = frame;
    node.emit({ t: 'clock', frame });
  }
  function advance(blocks: number, offset = 0) {
    const end = latest + blocks * BLOCK;
    while (latest < end) clock(latest + BLOCK, end + offset);
    node.emit({ t: 'meters', frame: latest, peaks: [], master: [0, 0], starved: [0] });
    return now;
  }
  return { studio, insert, requests, node, clock, advance };
}

it('reaches the mixer with the first stopped preview, live edits and releases after queued clocks', async () => {
  const { studio, requests, node, advance } = await audition();
  const { scheduler } = studio;
  const preview = scheduler.previewNotes(0, { lengthTicks: 960, notes: [{ tick: 0, dur: 850, pitch: 60, vel: 1 }] });
  scheduler.live(0, { kind: 'on', note: 50, vel: 0.75 });
  scheduler.param('acid', 'cutoff', 0.5);
  const first = advance(48);
  const t = requests[0]!.t0;
  expect(t).toBe(first);
  expect(preview.start).toBe(t);
  expect(requests[0]!.events).toEqual(expect.arrayContaining([
    { kind: 'on', t, note: 60, vel: 1 }, { kind: 'on', t, note: 50, vel: 0.75 },
    { kind: 'param', t, id: 'cutoff', value: 0.5 },
  ]));
  const pcm = node.port.postMessage.mock.calls.find(([m]) => m.t === 'blk' && m.track === 0)?.[0];
  expect(pcm.t0).toBe(t);
  expect(pcm.data[0]).toBe(0.125);
  preview.stop();
  scheduler.live(0, { kind: 'off', note: 50 });
  const second = advance(24);
  const releases = requests.flatMap(r => r.events).filter(e => e.kind === 'off');
  expect(releases.map(e => e.note).sort()).toEqual([50, 60]);
  expect(releases.map(e => e.t)).toEqual([second, second]);
  expect(scheduler.playing).toBe(false);
  expect(studio['jobs'].size).toBe(0);
});

it('releases a held preview once after a stall and keeps the attack in a partly audible block', async () => {
  const { studio, requests, advance, node } = await audition();
  const { scheduler } = studio;
  const clip = { lengthTicks: 960, notes: [
    { tick: 0, dur: 55, pitch: 62, vel: 1 },
    { tick: 120, dur: 700, pitch: 60, vel: 1 },
  ] };
  const preview = scheduler.previewNotes(0, clip, 120);
  advance(1);
  const due = preview.start! + 3000;
  expect(preview.start! + 1375).toBeGreaterThan(scheduler.frontier);
  node.port.postMessage.mockClear();
  const now = advance(8, 128);
  expect(now).toBeLessThan(due);
  expect(due - now).toBeLessThan(BLOCK - 128);
  expect(requests.flatMap(r => r.events)).toEqual([
    { kind: 'on', t: preview.start, note: 62, vel: 1 },
    { kind: 'off', t: now - 128, note: 62 },
    { kind: 'on', t: due, note: 60, vel: 1 },
  ]);
  expect(node.port.postMessage.mock.calls.some(([m]) => m.t === 'quiet')).toBe(false);
  scheduler.panic();
  const next = advance(10);
  expect(requests.flatMap(r => r.events).filter(e => e.kind === 'panic')).toEqual([{ kind: 'panic', t: next }]);
});

it.each(['play', 'arm'])('retains the first real clock and meters when a stopped backlog crosses %s', async mode => {
  const { studio, requests, advance, node, clock } = await audition();
  advance(1);
  node.port.postMessage.mockClear();
  const now = 10 * BLOCK;
  clock(2 * BLOCK, now);
  expect(studio.scheduler.frontier).toBe(now);
  if (mode === 'play') studio.scheduler.play();
  else {
    vi.spyOn(studio.audio, 'arm').mockResolvedValue();
    expect(await studio.enableLive()).toBe(true);
  }
  studio.scheduler.live(0, { kind: 'on', note: 64, vel: 1 });
  clock(3 * BLOCK, now);
  expect(studio.audibleFrame).toBe(3 * BLOCK);
  advance(7);
  expect(requests.flatMap(r => r.events)).toContainEqual({ kind: 'on', t: now, note: 64, vel: 1 });
  expect(studio.routingDiagnostics.skippedBlocks).toBe(0);
  expect(node.port.postMessage.mock.calls.some(([m]) => m.t === 'quiet')).toBe(false);
  node.emit({ t: 'meters', frame: now, peaks: [], master: [0, 0], starved: [12] });
  expect(studio.xruns).toBe(12);
});

it('still stops a silent insert at the reply deadline after the oldest pulls expire', async () => {
  const { insert, requests, advance, studio } = await audition();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const now = vi.spyOn(performance, 'now').mockReturnValue(3000);
  insert.respond(() => undefined);
  advance(1);
  const first = requests[0]!.t0;
  for (let i = 1; i <= 15; i++) {
    now.mockReturnValue(3000 + 96 * i);
    advance(9);
  }
  expect(studio['jobs'].size).toBeGreaterThan(0);
  expect([...studio['jobs'].values()].every(job => job.t0 > first)).toBe(true);
  expect(insert.session.info.status).toBe('starved');
  expect(insert.session.lastReply).toBe(3000);
  now.mockReturnValue(4501);
  advance(6);
  expect(insert.session.info).toMatchObject({ status: 'stopped', error: 'no audio for 1501 ms' });
});

it.each(['document', 'module'])('uses one %s mixer request and retains the clone fallback', async source => {
  const early = source === 'document';
  const mixer = install({ cloneError: new DOMException('clone', 'DataCloneError') });
  prepareMixer(early ? Promise.resolve(new Response(bytes)) : undefined);
  prepareMixer();
  expect(fetch).toHaveBeenCalledTimes(early ? 0 : 1);
  expect(mixer.nodes).toHaveLength(0);
  expect(mixer.addModule).not.toHaveBeenCalled();
  await mixer.start();
  expect(fetch).toHaveBeenCalledTimes(early ? 0 : 1);
  expect(mixer.compile).toHaveBeenCalledOnce();
  expect(mixer.configs.map(o => o.processorOptions)).toEqual([{ module }, { bytes }]);
  expect(mixer.nodes).toHaveLength(1);
  expect(mixer.backend.running).toBe(true);
});

it('retains the document request error until startup and uses a fresh request on retry', async () => {
  const mixer = install();
  const interrupted = Promise.reject(new Error('interrupted in the document'));
  void Promise.allSettled([interrupted]);
  prepareMixer(interrupted);
  await mixer.start();
  expect(mixer.events).toEqual([{ t: 'error', message: expect.stringContaining('interrupted in the document') }]);
  expect(fetch).not.toHaveBeenCalled();
  await mixer.start();
  expect(fetch).toHaveBeenCalledOnce();
  expect(mixer.backend.running).toBe(true);
});

it('delivers an early failure at startup and fetches fresh bytes on RETRY', async () => {
  const mixer = install({ status: 503 });
  prepareMixer();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(mixer.events).toEqual([]);
  vi.mocked(fetch).mockResolvedValue(new Response(bytes));
  await mixer.start();
  expect(mixer.events).toEqual([{ t: 'error', message: expect.stringContaining('HTTP 503') }]);
  expect(mixer.nodes).toHaveLength(0);
  await mixer.start();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(mixer.backend.running).toBe(true);
});

it('preserves device choices, tolerates failed fallback and wakes only a previously resumed context', async () => {
  const { start, backend, media, audio, events } = install();
  media.enumerateDevices.mockResolvedValue([
    { kind: 'audiooutput', deviceId: 'default' },
    { kind: 'audiooutput', deviceId: 'speakers', label: 'Desk' },
    { kind: 'audioinput', deviceId: 'mic', label: '' },
    { kind: 'audioinput', deviceId: '' },
  ]);
  await start();
  expect(await backend.devices()).toEqual({
    outputs: [{ id: 'speakers', name: 'Desk' }], inputs: [{ id: 'mic', name: 'Input 1' }],
  });
  const [event, changed] = media.addEventListener.mock.calls[0]!;
  expect(event).toBe('devicechange');
  audio.state = 'suspended';
  changed();
  expect(audio.resume).not.toHaveBeenCalled();
  await backend.resume();
  audio.state = 'running';
  await backend.resume();
  expect(audio.resume).toHaveBeenCalledOnce();
  audio.state = 'suspended';
  audio.resume.mockRejectedValueOnce(Error('interrupted'));
  changed();
  expect(audio.resume).toHaveBeenCalledTimes(2);
  await backend.setOutput('speakers');
  expect(audio.sink).toHaveBeenCalledWith('speakers');
  expect(events.at(-1)).toEqual({ t: 'output', output: { id: 'speakers', name: 'Desk', missing: false } });
  audio.sink.mockRejectedValueOnce(Error('unplugged')).mockRejectedValueOnce(Error('closed'));
  await backend.setOutput('speakers');
  expect(audio.sink).toHaveBeenLastCalledWith('');
  media.enumerateDevices.mockRejectedValueOnce(Error('denied'));
  await backend.setOutput('speakers');
  expect(events.at(-1)).toEqual({ t: 'output', output: { id: '', name: 'System default', missing: true } });
});

it.each([
  { options: { status: 404 }, error: 'HTTP 404' },
  { options: { compileError: new Error('module invalid') }, error: 'module invalid' },
  { options: { cloneError: new Error('node failed') }, error: 'node failed' },
])('reports a startup failure without leaving a live backend ($error)', async ({ options, error }) => {
  const mixer = install(options);
  await mixer.start();
  expect(mixer.events).toEqual([{ t: 'error', message: expect.stringContaining(error) }]);
  expect(mixer.backend.running).toBe(false);
  expect(mixer.nodes).toHaveLength(0);
});

it.each([
  { name: 'wrong engine', onNode: (node: Node) => node.emit({ ...ready, engine: 'unknown' }) },
  { name: 'wrong ABI', onNode: (node: Node) => node.emit({ ...ready, version: 0 }) },
  { name: 'processor failure', onNode: (node: Node) => node.onprocessorerror?.() },
  { name: 'port failure', onNode: (node: Node) => node.port.onmessageerror?.() },
  { name: 'timeout', onNode: (node: Node) => node.emit({ t: 'unrelated' }) },
  { name: 'bad destination', onNode: (node: Node) => {
    node.connect.mockImplementation(() => { throw Error('audio closed'); });
    node.emit(ready);
  } },
])('disconnects and closes the uninitialized node on $name', async ({ onNode }) => {
  vi.useFakeTimers();
  const mixer = install({ onNode });
  const start = mixer.start();
  await vi.advanceTimersByTimeAsync(10_001);
  await start;
  const node = mixer.nodes[0]!;
  node.emit(ready);
  expect(node.disconnect).toHaveBeenCalledOnce();
  expect(node.port.close).toHaveBeenCalledOnce();
  expect(mixer.events).toEqual([{ t: 'error', message: expect.any(String) }]);
  expect(mixer.backend.running).toBe(false);
});

it('drops failed nodes and forwards one error to Studio so its existing RETRY can start fresh', async () => {
  const { backend, start, nodes, events } = install();
  await start();
  const initial = nodes[0]!;
  initial.onprocessorerror?.();
  initial.onprocessorerror?.();
  initial.emit({ t: 'clock', frame: 65536 });
  expect(backend.running).toBe(false);
  expect(() => backend.mixerPort()).toThrow('Mixer not ready');
  expect(events.map(e => e.t)).toEqual(['output', 'error']);
  await start();
  const replacement = nodes[1]!;
  expect(backend.running).toBe(true);
  replacement.emit({ t: 'clock', frame: 512 });
  expect(events.at(-1)).toEqual({ t: 'clock', frame: 512 });
  const port = backend.mixerPort();
  const [message, transfer] = replacement.port.postMessage.mock.calls[0]!;
  expect(message.t).toBe('mixerPort');
  expect(transfer).toEqual([message.port]);
  port.close();
  message.port.close();
});
