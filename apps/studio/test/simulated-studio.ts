import { afterEach, vi } from 'vitest';
import { emptyProject, type DeviceRef, type Project } from '@wubl/engine';
import type { DeviceHandle } from '@wubl/host';
import { PROTOCOL_VERSION, type Hello, type Render } from '@wubl/protocol';
import { Studio } from '../src/audio/studio.ts';

vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: () => null }));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Bridge = NonNullable<Window['wublAudio']>;
type Listener = Parameters<Bridge['start']>[0];

/** The real desktop backend talks to an in-process silent clock instead of a device. */
export function rig(project = emptyProject(), sinkWorker = false) {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal('Worker', undefined);
  const reload = vi.fn();
  vi.stubGlobal('location', { search: '', reload });
  let receive: Listener = () => { throw new Error('start the mixer first'); };
  const bridge = {
    sinkWorker,
    start: vi.fn<Bridge['start']>(async cb => { receive = cb; return 'silent'; }),
    send: vi.fn<Bridge['send']>(),
    input: vi.fn<Bridge['input']>().mockResolvedValue(),
    output: vi.fn<NonNullable<Bridge['output']>>().mockResolvedValue(),
    unmute: vi.fn<NonNullable<Bridge['unmute']>>().mockResolvedValue(),
    restart: vi.fn<NonNullable<Bridge['restart']>>().mockResolvedValue(true),
  };
  vi.stubGlobal('window', Object.assign(new EventTarget(), { wublAudio: bridge }));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const findFrame = vi.fn<() => { style: { cssText: string }; remove(): void } | null>(() => null);
  const frames = Object.assign({} as HTMLElement, { querySelector: findFrame });
  const studio = new Studio(project, frames);
  return { studio, bridge, reload, warn, findFrame, event: (m: Parameters<Listener>[0]) => receive(m) };
}

export const instrument: Hello = {
  type: 'hello', protocol: PROTOCOL_VERSION, name: 'Pad', role: 'instrument',
  params: [], pages: [], encodings: ['f32'],
};

export function playable(ref: DeviceRef, effects: DeviceRef[] = []): Project {
  const song = emptyProject('Channel');
  const track = { ...song.tracks[0]!, instrument: ref, effects };
  return { ...song, tracks: song.tracks.with(0, track) };
}

/** A host handle with explicit replies. Nothing is mounted on the page. */
export function channel(instanceId: string, hash = '') {
  let receive: (message: unknown) => void = () => { throw new Error('no channel listener'); };
  const send = vi.fn<DeviceHandle['send']>();
  const close = vi.fn();
  const reconnect = vi.fn<NonNullable<DeviceHandle['onReconnecting']>>();
  const connected = vi.fn<NonNullable<DeviceHandle['onReconnected']>>();
  const handle: DeviceHandle = {
    instanceId, hash, send, close, frame: {} as HTMLIFrameElement,
    onMessage: cb => { receive = cb; }, onClosed: vi.fn(),
    onReconnecting: reconnect, onReconnected: connected,
  };
  function respond(render: (request: Render) => Float32Array | undefined) {
    send.mockImplementation(message => {
      if (!message || typeof message !== 'object' || !('type' in message)) return;
      if (message.type === 'configure') receive({ type: 'ready' });
      if (message.type !== 'render') return;
      const request = message as Render;
      const pcm = render(request);
      if (pcm) receive({ type: 'block', t0: request.t0, frames: request.frames, pcm });
    });
  }
  return { handle, send, close, reconnect, connected, respond, reply: (payload: unknown) => receive(payload) };
}

export async function attach(studio: Studio, ref: DeviceRef, hello: Hello = instrument) {
  const port = channel(ref.id);
  vi.spyOn(studio.host, 'mount').mockImplementationOnce(async (_id, _html, opts) => {
    Object.assign(port.handle, { hash: opts?.hash });
    return port.handle;
  });
  await studio['mountDevice'](ref);
  port.reply(hello);
  port.reply({ type: 'ready' });
  return { ...port, session: studio.devices.get(ref.id)! };
}
