import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRecord } from '@sandwichfarm/flow/wire';
import { Op } from '@sandwichfarm/flow/types';
import { mountLegacyFrame } from '../src/legacy-supervision.ts';

const digest = (source: string) => createHash('sha256').update(source).digest('hex');
const original = '<!doctype html><meta charset="utf-8"><title>你好</title><script>window.name = "<tag>";</script>';
const ports = new Set<MessagePort>();

function pair() {
  const { port1, port2 } = new MessageChannel();
  ports.add(port1);
  ports.add(port2);
  return { port: port1, guest: port2, closed: vi.spyOn(port1, 'close') };
}

afterEach(() => {
  for (const port of ports) port.close();
  ports.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

class Frame extends EventTarget {
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly setAttribute = this.attributes.set.bind(this.attributes);
  readonly remove = vi.fn(() => { this.isConnected = false; });
  contentWindow = { closed: false, length: 0 };
  isConnected = false;
  srcdoc = '';
  allow = '';
  referrerPolicy = '';
  load() { this.dispatchEvent(new Event('load')); }
}

type Options = Parameters<typeof mountLegacyFrame>[0];

function setup() {
  const windowListeners = new Map<string, (event: object) => void>();
  const alarms = new Map<number, () => void>();
  const observer = { observe: vi.fn(), takeRecords: vi.fn(() => [] as object[]), disconnect: vi.fn() };
  const attached = Promise.withResolvers<void>();
  const frame = new Frame();
  const container = {
    isConnected: true,
    appendChild: vi.fn(() => { frame.isConnected = true; attached.resolve(); }),
  };
  const policy = { content: "frame-src 'none'" };
  const ownerDocument = {
    querySelectorAll: () => [policy],
    createElement: (tag: string) => tag === 'iframe' ? frame : container,
  };
  Object.assign(container, { ownerDocument });
  vi.stubGlobal('document', ownerDocument);
  vi.stubGlobal('MutationObserver', class {
    constructor(readonly notify: () => void) { Object.assign(this, observer); }
  });
  vi.stubGlobal('window', {
    addEventListener(name: string, handler: (event: object) => void, { signal }: { signal: AbortSignal }) {
      windowListeners.set(name, handler);
      signal.addEventListener('abort', () => windowListeners.delete(name));
    },
    setTimeout(fn: () => void) { alarms.set(1, fn); return 1; },
    setInterval(fn: () => void) { alarms.set(2, fn); return 2; },
    clearTimeout: alarms.delete.bind(alarms),
    clearInterval: alarms.delete.bind(alarms),
  });
  const revoked = vi.fn();
  const controller = new AbortController();
  const open = (options: Partial<Options> = {}) => mountLegacyFrame({
    html: original, hash: digest(original), interactive: false, title: 'Historical',
    signal: controller.signal, onRevoked: revoked, container: document.createElement('main'), ...options,
  });
  function send(received: MessagePort[], extra: Record<string, unknown> = {}) {
    const event = { type: 'message', data: { type: 'napplet.hello' }, isTrusted: true, origin: 'null',
      source: frame.contentWindow, ports: received, ...extra };
    windowListeners.get(event.type)?.(event);
  }
  function released() {
    expect(alarms.size).toBe(0);
    expect(windowListeners.size).toBe(0);
    expect(frame.isConnected).toBe(false);
  }
  return { frame, container, controller, policy, observer, revoked, open, send, released, alarms, attached: attached.promise };
}

async function live(options: Partial<Options> = {}) {
  const fixture = setup();
  const channel = pair();
  const mounting = fixture.open(options);
  await fixture.attached;
  fixture.send([channel.port]);
  fixture.frame.load();
  return { ...fixture, ...channel, binding: await mounting };
}

it('authenticates original UTF-8 bytes before inserting the policy, prelude and inert document', async () => {
  const { frame, binding, observer, revoked, closed, released } = await live();
  expect(frame.attributes.get('sandbox')).toBe('allow-scripts');
  expect(frame.referrerPolicy).toBe('no-referrer');
  for (const key of ['microphone', 'camera', 'magnetometer', 'accelerometer', 'gyroscope', 'fullscreen']) {
    expect(frame.allow).toContain(key + " 'none'");
  }
  expect(frame.dataset.interactive).toBeUndefined();
  const [policy] = frame.srcdoc.split('<script>');
  for (const key of ['default-src', 'connect-src', 'worker-src', 'frame-src', 'form-action']) {
    expect(policy).toContain(key + " 'none'");
  }
  expect(policy).toContain("require-trusted-types-for 'script'");
  expect(frame.srcdoc).not.toContain(original);
  const wrapped = frame.srcdoc.slice(frame.srcdoc.lastIndexOf('\n;enter(') + 8, -')})()</script>'.length);
  expect(JSON.parse(wrapped)).toBe(original);
  expect(observer.observe).toHaveBeenCalledWith(frame, {
    attributeFilter: expect.arrayContaining(['src', 'srcdoc', 'sandbox', 'allow', 'allowfullscreen', 'referrerpolicy']),
  });
  binding.dispose();
  binding.dispose();
  expect(revoked).not.toHaveBeenCalled();
  expect(observer.disconnect).toHaveBeenCalledTimes(1);
  expect(closed).toHaveBeenCalledTimes(1);
  expect(frame.remove).toHaveBeenCalledTimes(1);
  released();
});

it('limits historical consent to the exact archived Torus document', async () => {
  const read = (file: string) => readFileSync(new URL('../../../apps/studio/legacy/' + file, import.meta.url));
  const { devices } = JSON.parse(read('manifest.json').toString());
  const index = devices.findIndex((entry: { id: string }) => entry.id === 'torus');
  const html = JSON.parse(brotliDecompressSync(read('devices.json.br')).toString())[index];
  const { frame, binding, released } = await live({ html, hash: devices[index].hash, interactive: true });
  expect(frame.dataset.interactive).toBe('true');
  for (const key of ['fullscreen', 'gyroscope', 'accelerometer']) expect(frame.allow).toContain(key + ' *');
  for (const key of ['microphone', 'camera', 'magnetometer']) expect(frame.allow).toContain(key + " 'none'");
  binding.dispose();
  released();
});

it('refuses mismatched, over-budget, malformed or framed documents without creating a browsing context', async () => {
  const { open, policy, container, released } = setup();
  await expect(open({ timeoutMs: 0 })).rejects.toThrow('timeout');
  await expect(open({ html: '', hash: digest('') })).rejects.toThrow('well-formed');
  await expect(open({ html: original + ' ' })).rejects.toThrow('mismatch');
  await expect(open({ interactive: true })).rejects.toThrow('interaction pin');
  await expect(open({ html: '\ud800' })).rejects.toThrow('well-formed');
  await expect(open({ html: 'a'.repeat(16 * 1024 * 1024 + 1) })).rejects.toThrow('bounded');
  await expect(open({ html: 'é'.repeat(8 * 1024 * 1024 + 1) })).rejects.toThrow('byte limit');
  for (const html of ['<iframe>', '<svg:a:embed>', '<OBJECT/>', '<meta http-equiv=refresh>', '<link\rrel=preconnect>']) {
    await expect(open({ html, hash: digest(html) })).rejects.toThrow('Forbidden historical markup');
  }
  policy.content = "frame-src 'self'; frame-src 'none'";
  await expect(open()).rejects.toThrow('connected host');
  expect(container.appendChild).not.toHaveBeenCalled();
  released();
});

it('requires a completed load and ignores an unrelated window before the authenticated handoff', async () => {
  const { open, attached, frame, send, alarms, released } = setup();
  const { port, closed } = pair();
  const mounting = open();
  await attached;
  frame.load();
  send([port], { source: {} });
  expect(closed).not.toHaveBeenCalled();
  expect(alarms.has(1)).toBe(true);
  send([port]);
  const binding = await mounting;
  expect(binding.port).toBe(port);
  expect(alarms.has(1)).toBe(false);
  binding.dispose();
  released();
});

it.each([
  { isTrusted: false }, { origin: 'https://other.invalid' }, { type: 'messageerror' },
  { data: { type: 'napplet.hello', extra: 1 } }, { data: null }, { data: { type: 'flow' } },
])('closes unexpected handoffs before they become application endpoints (%o)', async extra => {
  const { open, attached, send, released } = setup();
  const { port, closed } = pair();
  const mounting = open();
  await attached;
  send([port], extra);
  await expect(mounting).rejects.toThrow('Invalid or repeated');
  expect(closed).toHaveBeenCalledOnce();
  released();
});

it('closes every unrequested endpoint and retires the accepted route on a duplicate greeting', async () => {
  const { send, closed, revoked, released } = await live();
  const other = pair(), extra = pair();
  send([other.port, extra.port]);
  for (const spy of [closed, other.closed, extra.closed]) expect(spy).toHaveBeenCalledOnce();
  expect(revoked).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('handoff'));
  released();
});

it('cancels before preparation, while waiting for the guest and on a delayed startup deadline', async () => {
  const { open, attached, controller, alarms, frame, send, released } = setup();
  const aborted = AbortSignal.abort();
  await expect(open({ signal: aborted })).rejects.toMatchObject({ name: 'AbortError' });
  const mounting = open();
  await attached;
  controller.abort();
  await expect(mounting).rejects.toMatchObject({ name: 'AbortError' });
  released();
  const timer = open({ signal: new AbortController().signal });
  alarms.get(1)!();
  await expect(timer).rejects.toThrow('timed out');
  released();
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  const late = open({ signal: new AbortController().signal });
  await vi.waitFor(() => expect(frame.isConnected).toBe(true));
  now.mockReturnValue(8000);
  send([pair().port]);
  await expect(late).rejects.toThrow('timed out');
  released();
});

it('does not attach after a slow digest even when the deadline task is delayed', async () => {
  const { open, container, released } = setup();
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  const mounting = open({ timeoutMs: 200 });
  now.mockReturnValue(200);
  await expect(mounting).rejects.toThrow('timed out');
  expect(container.appendChild).not.toHaveBeenCalled();
  released();
});

it('cleans up a frame without a browsing context', async () => {
  const { frame, open, released } = setup();
  Reflect.set(frame, 'contentWindow', null);
  await expect(open()).rejects.toThrow('lost');
  expect(frame.remove).toHaveBeenCalledOnce();
  released();
});

it('rejects repeated loads and port corruption, even after the guest is running', async () => {
  for (const kind of ['load', 'error', 'messageerror', 'close']) {
    const { frame, port, revoked, released } = await live();
    const target = kind === 'load' || kind === 'error' ? frame : port;
    target.dispatchEvent(new Event(kind));
    expect(revoked).toHaveBeenCalledOnce();
    released();
  }
});

it('stops deliveries in the same task as a permissions mutation, closing any attached ports', async () => {
  const { observer, port, revoked, released } = await live();
  const delivered = vi.fn();
  port.addEventListener('message', delivered);
  const extra = pair();
  observer.takeRecords.mockReturnValueOnce([{}]);
  port.dispatchEvent(new MessageEvent('message', { ports: [extra.port] }));
  expect(delivered).not.toHaveBeenCalled();
  expect(extra.closed).toHaveBeenCalledOnce();
  expect(revoked).toHaveBeenCalledOnce();
  released();
});

it('retains the frame watchdog and admission checks across a single remote handoff', async () => {
  const { binding, frame, alarms, revoked, released, guest } = await live();
  const receiver = binding.forward!();
  expect(receiver).not.toBe(binding.port);
  expect(() => binding.forward!()).toThrow('cannot be forwarded');
  const received = Promise.withResolvers<ArrayBuffer>();
  receiver.onmessage = event => received.resolve(event.data);
  const message = { op: Op.Close, id: 0, generation: 1 };
  const buffer = encodeRecord(message);
  const length = buffer.byteLength;
  guest.postMessage(buffer, [buffer]);
  expect(buffer.byteLength).toBe(0);
  expect((await received.promise).byteLength).toBe(length);
  frame.contentWindow.length = 1;
  alarms.get(2)!();
  expect(revoked).toHaveBeenCalledOnce();
  expect(() => binding.forward!()).toThrow('cannot be forwarded');
  binding.dispose();
  released();
});
