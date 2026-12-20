import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeviceHost } from '../src/index.ts';

// Keep real MessagePorts so a burst of mounts can all be in flight before the
// first channel opens. Browser tests exercise Kehto and the compiled guest.
const attachHostPeer = vi.hoisted(() => vi.fn());
const mountWasm = vi.hoisted(() => vi.fn());
const prepareWasm = vi.hoisted(() => vi.fn());
vi.mock('@napplet/wasm', () => ({ prepareWasm }));
vi.mock('@kehto/shell', () => ({
  createShellBridge: () => ({
    handleMessage() {}, observeFrame: () => () => {}, revokeNapplet() {},
    attachHostPeer, mountWasm, runtime: { getIncEndpointId: (id: string) => id },
  }),
  originRegistry: { register() {}, setEnvironment() {} },
  resolveShellEnvironment: () => ({ capabilities: { domains: [] } }),
  prepareNappletSrcdoc: (html: string) => html,
}));

const peers: { port: MessagePort; channels: Set<string>; close: () => void }[] = [];
const frames = new Set<object>();
const tags: string[] = [];
let host: DeviceHost;
let seq = 0;
const mount = () => host.mount(String(++seq), '', { title: 'tone', hash: '0'.repeat(64) });
const burst = (n: number) => Promise.all(Array.from({ length: n }, () => mount()));
const wasm = { base64: 'AGFzbQ==', manifest: { kind: 1063, tags: [] } };
const pin = 'a'.repeat(64);
const loadWasm = () => host.mount('bass', wasm, { title: 'tone', hash: pin });

beforeEach(() => {
  vi.stubGlobal('window', { addEventListener() {} });
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      tags.push(tag);
      return {
        tagName: tag, style: {}, dataset: {}, sandbox: {}, contentWindow: null, setAttribute() {},
        append() {}, remove() { frames.delete(this); },
      };
    },
  });
  attachHostPeer.mockImplementation(async () => {
    const { port1: port, port2: endpoint } = new MessageChannel();
    const channels = new Set<string>();
    const close = vi.fn(() => { port.close(); endpoint.close(); });
    peers.push({ port, channels, close });
    port.onmessage = ({ data: { type, id, channelId } }) => {
      if (type === 'inc.channel.close') channels.delete(channelId);
      if (type !== 'inc.channel.open') return;
      const reply = { type: 'inc.channel.open.result', id };
      if (channels.size >= 32) return port.postMessage({ ...reply, error: 'channel limit reached' });
      channels.add(id);
      port.postMessage({ ...reply, channelId: id });
    };
    return { port: endpoint, close };
  });
  mountWasm.mockResolvedValue({ windowId: 'guest-1', close: vi.fn() });
  host = new DeviceHost({ append: (frame: object) => frames.add(frame) } as HTMLElement, 'b'.repeat(64));
});

afterEach(() => {
  for (const peer of peers.splice(0)) peer.close();
  frames.clear();
  tags.length = 0;
  attachHostPeer.mockReset();
  mountWasm.mockReset();
  vi.unstubAllGlobals();
});

it('reserves room for every pending channel when 128 devices start together', async () => {
  const handles = await burst(128);
  expect(peers.map((p) => p.channels.size).sort((a, b) => b - a)).toEqual([30, 30, 30, 30, 8]);
  for (const h of handles) h.close();
  expect(frames.size).toBe(0);
});

it('reclaims the reservation and frame when opening a channel fails', async () => {
  await burst(29);
  const peer = peers[0]!;
  const accept = peer.port.onmessage;
  peer.port.onmessage = ({ data }) => peer.port.postMessage({ type: 'inc.channel.open.result', id: data.id, error: 'unavailable' });
  await expect(mount()).rejects.toThrow('unavailable');
  expect(frames.size).toBe(29);
  peer.port.onmessage = accept;
  await mount();
  expect(peers).toHaveLength(1);
  expect(peer.channels.size).toBe(30);
});

it('releases a remote close only once when the studio also disposes the handle', async () => {
  const [first] = await burst(30);
  const peer = peers[0]!;
  const id = [...peer.channels][0]!;
  const closed = new Promise<string>((resolve) => first!.onClosed(resolve));
  peer.channels.delete(id);
  peer.port.postMessage({ type: 'inc.channel.closed', channelId: id, reason: 'gone' });
  expect(await closed).toBe('gone');
  first!.close();
  first!.close();
  await burst(2);
  expect(peers.map((p) => p.channels.size)).toEqual([30, 1]);
  expect(frames.size).toBe(31);
});

it('passes the build pin, bytes and INC-only policy to Kehto without a guest or host iframe', async () => {
  const h = await loadWasm();
  expect(tags).toEqual(['div', 'canvas']);
  expect(attachHostPeer).toHaveBeenCalledWith(expect.objectContaining({ dTag: 'wubl-host', aggregateHash: 'b'.repeat(64) }));
  expect(h.frame.dataset).toMatchObject({ instance: 'bass', projection: 'wasm' });
  expect(h.hash).toBe(pin);
  expect(mountWasm).toHaveBeenCalledWith(expect.objectContaining({
    prepareWasm, bytes: Uint8Array.of(0, 97, 115, 109), manifest: wasm.manifest, trustedLocalHash: pin,
    domains: ['inc'], canvas: expect.objectContaining({ tagName: 'canvas' }),
  }));
  const js = await mount();
  expect(peers).toHaveLength(1);
  expect(peers[0]!.channels.size).toBe(2);
  const channelId = [...peers[0]!.channels][0]!;
  const port = peers[0]!.port;
  const got = new Promise<unknown>(resolve => { port.onmessage = e => resolve(e.data); });
  h.send({ type: 'render', t0: 512 });
  expect(await got).toEqual({ type: 'inc.channel.emit', channelId, payload: { type: 'render', t0: 512 } });
  const reply = new Promise<unknown>(resolve => { h.onMessage(resolve); });
  const pcm = new Float32Array([0.25, -0.75]);
  port.postMessage({ type: 'inc.channel.event', channelId, sender: 'another-device', payload: 'not ours' });
  port.postMessage({ type: 'inc.channel.event', channelId, sender: 'guest-1', payload: { type: 'block', pcm } });
  expect(await reply).toEqual({ type: 'block', pcm });
  h.close();
  expect(frames.size).toBe(1);
  expect(peers[0]!.close).not.toHaveBeenCalled();
  js.close();
  await Promise.resolve();
  expect(peers[0]!.close).toHaveBeenCalledOnce();
});

it('refuses an unpinned artifact before mounting and never retries a rejected module as HTML', async () => {
  await expect(host.mount('bass', wasm, { title: 'tone' })).rejects.toThrow('hash');
  expect(tags).toHaveLength(0);
  mountWasm.mockRejectedValueOnce(new Error('missing required contract'));
  await expect(loadWasm()).rejects.toThrow('missing required contract');
  expect(tags).toEqual(['div', 'canvas']);
  expect(frames.size).toBe(0);
  expect(attachHostPeer).not.toHaveBeenCalled();
});

it('retires a failed worker once, retains the terminal reason and isolates a replacement', async () => {
  const close = vi.fn();
  mountWasm.mockResolvedValueOnce({ windowId: 'guest-1', close });
  const h = await loadWasm();
  const fail = mountWasm.mock.calls[0]![0].onFailure;
  fail(new Error('worker trapped'));
  const why = vi.fn();
  h.onClosed(why);
  expect(why).toHaveBeenCalledWith('worker trapped');
  expect(frames.size).toBe(0);
  const next = await loadWasm();
  fail(new Error('late error'));
  h.close();
  expect(why).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(frames.size).toBe(1);
  next.close();
});

it('frees every reservation and mounted guest when shared peer admission fails', async () => {
  attachHostPeer.mockRejectedValueOnce(new Error('peer refused'));
  const result = await Promise.allSettled([mount(), mount(), mount()]);
  expect(result.every(r => r.status === 'rejected' && r.reason.message === 'peer refused')).toBe(true);
  expect(frames.size).toBe(0);
  const h = await mount();
  expect(attachHostPeer).toHaveBeenCalledTimes(2);
  h.close();
});

it('aborts a stalled peer admission and tears down its worker', async () => {
  const close = vi.fn();
  mountWasm.mockResolvedValueOnce({ windowId: 'stalled', close });
  attachHostPeer.mockImplementationOnce(({ signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  await expect(host.mount('bass', wasm, { title: 'tone', hash: pin, timeoutMs: 20 })).rejects.toThrow('channel open timed out');
  expect(close).toHaveBeenCalledOnce();
  expect(attachHostPeer.mock.calls[0]![0].signal.aborted).toBe(true);
  expect(frames.size).toBe(0);
  const h = await loadWasm();
  expect(attachHostPeer).toHaveBeenCalledTimes(2);
  h.close();
});

it('declines incoming channels without disturbing the one it opened', async () => {
  const h = await loadWasm();
  const port = peers[0]!.port;
  const got = new Promise<unknown>(resolve => { port.onmessage = e => resolve(e.data); });
  port.postMessage({ type: 'inc.channel.opened', channelId: 'reverse', peer: 'other' });
  expect(await got).toEqual({ type: 'inc.channel.close', channelId: 'reverse' });
  expect(frames.size).toBe(1);
  h.close();
});

it('rejects a worker trap during channel startup and ignores late replies', async () => {
  const control = await mount();
  const peer = peers[0]!;
  peer.port.onmessage = ({ data }) => {
    if (data.type !== 'inc.channel.open') return;
    mountWasm.mock.calls[0]![0].onFailure(new Error('startup trap'));
    peer.port.postMessage({ type: 'inc.channel.open.result', id: data.id, channelId: data.id });
  };
  await expect(loadWasm()).rejects.toThrow('startup trap');
  expect(frames.size).toBe(1);
  expect(peer.close).not.toHaveBeenCalled();
  control.close();
  await Promise.resolve();
  expect(peer.close).toHaveBeenCalledOnce();
});
