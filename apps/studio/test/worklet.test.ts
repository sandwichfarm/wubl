import { afterEach, expect, it, vi } from 'vitest';

import { audioBackend, BLOCK, SAMPLE_RATE, type AudioEvent } from '../src/audio/backend.ts';
import { prepareMixer } from '../src/audio/worklet.ts';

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
