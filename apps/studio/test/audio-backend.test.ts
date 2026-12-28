import { afterEach, expect, it, vi } from 'vitest';

import { audioBackend, type AudioEvent } from '../src/audio/backend.ts';

type Native = NonNullable<Window['wublAudio']>;
type Listener = Parameters<Native['start']>[0];

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function desktop(extra: Partial<Native> = {}) {
  let receive!: Listener;
  const bridge: Native = {
    start: async onEvent => { receive = onEvent; return 'Fake driver'; },
    send: vi.fn(),
    input: vi.fn().mockResolvedValue(undefined),
    ...extra,
  };
  const postMessage = vi.fn();
  vi.stubGlobal('window', { wublAudio: bridge, postMessage, location: { origin: 'wubl://local' } });
  const backend = audioBackend();
  if (!backend.native) throw Error('Expected native audio');
  const heard: AudioEvent[] = [];
  const start = () => backend.start(event => heard.push(event));
  return { backend, bridge, postMessage, heard, start, emit: (m: Parameters<Listener>[0]) => receive(m) };
}

it('anchors desktop interpolation to the measured delay and bounds it during lost clock messages', async () => {
  const time = vi.spyOn(performance, 'now').mockReturnValue(200);
  const { backend, emit, start } = desktop();
  await start();
  await backend.resume();
  emit({ t: 'clock', frame: 960, delay: 480 });
  expect(backend.latency).toBe(0.01);
  expect(backend.position()).toBe(480);
  time.mockReturnValue(205);
  expect(backend.position()).toBe(720);
  time.mockReturnValue(2000);
  expect(backend.position()).toBe(992);
  emit({ t: 'restarting', message: 'lost' });
  expect(backend.running).toBe(false);
  expect(backend.position()).toBe(480);
  emit({ t: 'restarted', message: 'ready', driver: 'Other', frame: 1024 });
  expect(backend.running).toBe(true);
  expect(backend.driver).toBe('Other');
  emit({ t: 'clock', frame: 2048 });
  expect(backend.position()).toBe(2048);
  emit({ t: 'meters', frame: 2048, peaks: [0.2], master: [0.1, 0.4], starved: [1] });
  expect(backend.diagnostics?.starved).toEqual([1]);
  emit({ t: 'error', message: 'failed' });
  expect(backend.running).toBe(false);
});

it('routes desktop commands and live input through the private bridge until disarm', async () => {
  const devices = { outputs: [{ id: 'out', name: 'Virtual' }], inputs: [] };
  const { backend, bridge, emit, postMessage, heard, start } = desktop({
    devices: async () => devices,
    output: vi.fn().mockResolvedValue(undefined),
    restart: async () => true,
    unmute: vi.fn().mockResolvedValue(undefined),
  });
  await start();
  const live = vi.fn();
  const data = Float32Array.of(0.2, 0.3);
  await backend.arm(live, 'input');
  expect(bridge.input).toHaveBeenCalledWith(true, 'input');
  emit({ t: 'live', data, peak: 0.3 });
  expect(live).toHaveBeenCalledWith(data, 0.3);
  backend.disarm();
  emit({ t: 'live', data, peak: 0.3 });
  expect(live).toHaveBeenCalledOnce();
  expect(heard).toHaveLength(0);
  expect(backend.pickOutput && backend.pickInput).toBe(true);
  expect(await backend.devices()).toEqual(devices);
  await backend.setOutput('out');
  expect(bridge.output).toHaveBeenCalledWith('out');
  await backend.unmute();
  expect(bridge.unmute).toHaveBeenCalledOnce();
  expect(await backend.restart()).toBe(true);
  backend.send({ t: 'horizon', ms: 40 });
  expect(bridge.send).toHaveBeenCalledWith({ t: 'horizon', ms: 40 });
  const channel = backend.mixerPort();
  const [command, origin, ports] = postMessage.mock.calls[0]!;
  expect([command.type, origin]).toEqual(['wubl.mixer.attach', 'wubl://local']);
  ports[0].close();
  channel.close();
});

it('keeps older desktop bridges functional without device selection or in-place restart', async () => {
  const input = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('closed'));
  const { backend } = desktop({ input });
  await backend.arm(vi.fn());
  expect(input).toHaveBeenCalledWith(true, null);
  backend.disarm();
  backend.monitor(true);
  expect(backend.canMonitor).toBe(false);
  expect(backend.pickOutput || backend.pickInput).toBe(false);
  expect(await backend.devices()).toEqual({ inputs: [], outputs: [] });
  await backend.setOutput(null);
  await backend.unmute();
  expect(await backend.restart()).toBe(false);
});

class Link {
  readonly connect = vi.fn();
  readonly disconnect = vi.fn();
  readonly gain = { value: 1, setTargetAtTime: vi.fn() };
}

class Input extends Link {
  readonly port = { onmessage: null as null | ((event: { data: unknown }) => void), postMessage: vi.fn() };
}

function microphone() {
  const stop = vi.fn();
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
  const addModule = vi.fn().mockResolvedValue(undefined);
  const source = new Link();
  const levels: Link[] = [];
  let input!: Input;
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('window', {});
  vi.stubGlobal('AudioContext', class {
    audioWorklet = { addModule };
    destination = {};
    currentTime = 0.25;
    createMediaStreamSource() { return source; }
    createGain() {
      const gain = new Link();
      levels.push(gain);
      return gain;
    }
  });
  vi.stubGlobal('AudioWorkletNode', class extends Input {
    constructor(_ctx: AudioContext, name: string) {
      super();
      expect(name).toBe('wubl-capture');
      input = this;
    }
  });
  const backend = audioBackend();
  return { source, backend, addModule, stop, getUserMedia, levels, node: () => input };
}

it('asks for a mic only on arm and keeps monitoring separate from the muted capture node', async () => {
  const { backend, addModule, stop, getUserMedia, levels, node, source } = microphone();
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(backend.position()).toBe(12000);
  expect(backend.latency).toBe(0);
  await backend.setOutput(null);
  const receive = vi.fn();
  await backend.arm(receive, 'mic');
  expect(getUserMedia).toHaveBeenCalledWith({ audio: {
    echoCancellation: false, noiseSuppression: false, autoGainControl: false, deviceId: { exact: 'mic' },
  } });
  expect(levels.map(link => link.gain.value)).toEqual([0, 0]);
  backend.monitor(true);
  backend.monitor(false);
  expect(levels[1]!.gain.setTargetAtTime.mock.calls).toEqual([[1, 0.25, 0.01], [0, 0.25, 0.01]]);
  const data = Float32Array.of(0, 0.25);
  node().port.onmessage?.({ data: { t: 'unused' } });
  node().port.onmessage?.({ data: { t: 'live', data, peak: 0.25 } });
  expect(receive).toHaveBeenCalledExactlyOnceWith(data, 0.25);
  backend.disarm();
  expect(stop).toHaveBeenCalledOnce();
  expect(source.disconnect).toHaveBeenCalledOnce();
  expect(node().port.postMessage).toHaveBeenCalledWith({ t: 'stop' });
  backend.monitor(true);
  await backend.arm(receive);
  expect(levels.slice(2).map(link => link.gain.value)).toEqual([0, 1]);
  expect(addModule).toHaveBeenCalledOnce();
  backend.disarm();
});

it('releases the microphone if capture initialization fails mid-arm', async () => {
  const { backend, addModule, stop } = microphone();
  addModule.mockRejectedValueOnce(Error('capture unavailable'));
  await expect(backend.arm(vi.fn())).rejects.toThrow('capture unavailable');
  expect(stop).toHaveBeenCalledOnce();
});

it('stops a late microphone grant without replacing an already rearmed Web input', async () => {
  const { backend, getUserMedia, stop, node } = microphone();
  const first = Promise.withResolvers<{ getTracks(): { stop(): void }[] }>();
  const abandoned = vi.fn();
  getUserMedia.mockReturnValueOnce(first.promise);
  const old = backend.arm(vi.fn(), 'old');
  backend.disarm();
  const active = vi.fn();
  await backend.arm(active, 'current');
  const current = node();
  first.resolve({ getTracks: () => [{ stop: abandoned }] });
  await old;
  expect(abandoned).toHaveBeenCalledOnce();
  expect(stop).not.toHaveBeenCalled();
  expect(node()).toBe(current);
  const data = Float32Array.of(0.5, 0.1);
  current.port.onmessage?.({ data: { t: 'live', data, peak: 0.5 } });
  expect(active).toHaveBeenCalledExactlyOnceWith(data, 0.5);
  backend.disarm();
  expect(stop).toHaveBeenCalledOnce();
});

it.each(['ready', 'failed'])('leaves the new mic connected when an old worklet is %s', async state => {
  const { backend, addModule, stop, node } = microphone();
  const setup = Promise.withResolvers<void>();
  addModule.mockReturnValueOnce(setup.promise);
  const old = backend.arm(vi.fn(), 'old');
  await Promise.resolve();
  expect(addModule).toHaveBeenCalledOnce();
  backend.disarm();
  await backend.arm(vi.fn(), 'current');
  const current = node();
  if (state === 'ready') {
    setup.resolve();
    await old;
  } else {
    setup.reject(Error('old capture failed'));
    await expect(old).rejects.toThrow('old capture failed');
  }
  expect(stop).toHaveBeenCalledOnce();
  expect(node()).toBe(current);
  expect(current.port.postMessage).not.toHaveBeenCalled();
  backend.disarm();
  expect(stop).toHaveBeenCalledTimes(2);
});
