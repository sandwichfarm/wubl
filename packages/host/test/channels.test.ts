import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeviceHost } from '../src/index.ts';

// Keep real, asynchronous MessagePorts so a burst of mounts can all be in flight
// before the first channel opens. Only the frame and the Kehto peer are fixtures.
const hello = vi.hoisted(() => vi.fn());
vi.mock('@kehto/shell', () => ({
  createShellBridge: () => ({ handleMessage: hello, observeFrame() {}, runtime: { getIncEndpointId: (id: string) => id } }),
  originRegistry: { register() {}, setEnvironment() {} },
  resolveShellEnvironment: () => ({ capabilities: { domains: [] } }),
  prepareNappletSrcdoc: (html: string) => html,
}));

const peers: { port: MessagePort; channels: Set<string> }[] = [];
const frames = new Set<object>();
let host: DeviceHost;
let seq = 0;
const mount = () => host.mount(String(++seq), '', { title: 'tone', hash: '0'.repeat(64) });
const burst = (n: number) => Promise.all(Array.from({ length: n }, () => mount()));

beforeEach(() => {
  vi.stubGlobal('window', { addEventListener() {} });
  vi.stubGlobal('document', {
    body: { append() {} },
    createElement: (tag: string) => {
      if (tag === 'div') return { append: (frame: object) => frames.add(frame) };
      return { style: {}, dataset: {}, sandbox: {}, contentWindow: null, setAttribute() {}, remove() { frames.delete(this); } };
    },
  });
  hello.mockImplementation((event: MessageEvent) => {
    const port = event.ports[0]!;
    const channels = new Set<string>();
    peers.push({ port, channels });
    port.onmessage = ({ data: { type, id, channelId } }) => {
      if (type === 'inc.channel.close') channels.delete(channelId);
      if (type !== 'inc.channel.open') return;
      const reply = { type: 'inc.channel.open.result', id };
      if (channels.size >= 32) return port.postMessage({ ...reply, error: 'channel limit reached' });
      channels.add(id);
      port.postMessage({ ...reply, channelId: id });
    };
  });
  host = new DeviceHost(document.createElement('div'));
});

afterEach(() => {
  for (const { port } of peers.splice(0)) port.close();
  frames.clear();
  hello.mockReset();
  vi.unstubAllGlobals();
});

it('reserves room for every pending channel when 128 devices start together', async () => {
  const handles = await burst(128);
  expect(peers.map((p) => p.channels.size)).toEqual([30, 30, 30, 30, 8]);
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
