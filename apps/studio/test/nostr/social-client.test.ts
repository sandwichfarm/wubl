import './no-network.ts';
import { afterEach, expect, it, vi } from 'vitest';
import type { Port } from '../../src/nostr/port.ts';
import type { SocialOptions } from '../../src/nostr/social.ts';
import { openSocial, sessionBlossom } from '../../src/nostr/social-client.ts';

const fake = vi.hoisted(() => ({
  post: vi.fn(), terminate: vi.fn(), service: vi.fn(), mode: 'ready', fault: vi.fn(),
}));
vi.mock('../../src/nostr/social.worker.ts?worker', () => ({
  default: class {
    onmessage?: (e: MessageEvent) => void;
    onerror?: (e: { message: string }) => void;
    terminate = fake.terminate;
    constructor() {
      if (fake.mode === 'unsupported') throw new Error('workers unavailable');
      if (fake.mode === 'blocked') throw { message: 'blocked by browser' };
      queueMicrotask(() => {
        this.onmessage?.(new MessageEvent('message', { data: 'loading' }));
        this.onmessage?.(new MessageEvent('message', { data: 'listening' }));
      });
    }
    postMessage(options: SocialOptions, ports: MessagePort[]) {
      fake.post(options,ports);
      fake.fault.mockImplementation(() => this.onerror?.({ message: 'worker failure' }));
      if (fake.mode === 'failed') this.onerror?.({ message: '' });
      else this.onmessage?.(new MessageEvent('message', { data: 'ready' }));
    }
  },
}));
vi.mock('../../src/nostr/social.ts', () => ({ social: fake.service }));

const owner = '01'.repeat(32);
const ports = new Set<MessagePort>();
function desktop() {
  const postMessage = vi.fn((_message: unknown, _origin: string, transfer: MessagePort[]) => {
    transfer.forEach(port => ports.add(port));
  });
  const origin = 'http://127.0.0.1:4399';
  vi.stubGlobal('window', { location: { origin }, wublRelay: true, postMessage });
  return { origin, postMessage };
}
function ending(port: MessagePort) {
  return new Promise(resolve => { port.onmessage = event => resolve(event.data); });
}

afterEach(() => {
  for (const port of ports) port.close();
  ports.clear();
  fake.mode = 'ready';
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('desktop transfers only the data endpoint to the social worker and keeps a teardown endpoint', async () => {
  const { postMessage, origin } = desktop();
  const options = { owner, settings: { relays: ['ws://127.0.0.1:1234/'] } };
  const starting = openSocial(options);
  expect(fake.post).not.toHaveBeenCalled();
  const social = await starting;
  expect(postMessage).toHaveBeenCalledOnce();
  const [message, target, transfer] = postMessage.mock.calls[0]!;
  expect(target).toBe(origin);
  expect(message).toEqual({ type: 'wubl.relay.attach', owner });
  expect(transfer).toHaveLength(2);
  const [workerOptions, workerPorts] = fake.post.mock.calls[0]!;
  expect(workerOptions).toEqual(options);
  expect(workerPorts).toHaveLength(1);
  const peer = ending(transfer[0]!);
  workerPorts[0].postMessage('worker');
  await expect(peer).resolves.toBe('worker');
  const stopped = ending(transfer[1]!);
  social.close();
  await expect(stopped).resolves.toBeNull();
  expect(fake.terminate).toHaveBeenCalledOnce();
  await expect(social.configure({})).rejects.toThrow('session is closed');
  workerPorts[0].close();
});

it('browser sessions open no native port', async () => {
  const error = vi.spyOn(console,'error').mockImplementation(() => undefined);
  const postMessage = vi.fn();
  vi.stubGlobal('window', { postMessage });
  const social = await openSocial({ owner: null });
  expect(fake.post).toHaveBeenCalledWith({ owner: null }, []);
  expect(postMessage).not.toHaveBeenCalled();
  fake.fault();
  expect(error).toHaveBeenCalledWith('[wubl] social worker','worker failure');
  social.close();
});

it('browser fallback leaves the default network provider in the local session', async () => {
  fake.mode = 'blocked';
  vi.spyOn(console,'warn').mockImplementation(() => undefined);
  const close = vi.fn();
  fake.service.mockReturnValue({ close });
  const local = await openSocial({ owner: null });
  expect(fake.service).toHaveBeenCalledWith({ owner: null, io: undefined });
  local.close();
  expect(close).toHaveBeenCalledOnce();
});

it.each(['unsupported', 'failed'])('keeps native IO in the %s-worker fallback', async mode => {
  fake.mode = mode;
  vi.spyOn(console,'warn').mockImplementation(() => undefined);
  const { postMessage } = desktop();
  const service = { close: vi.fn(), configure: vi.fn() };
  fake.service.mockReturnValue(service);
  const local = await openSocial({ owner });
  const calls = postMessage.mock.calls;
  expect(calls).toHaveLength(mode === 'failed' ? 2 : 1);
  const options: SocialOptions = fake.service.mock.calls[0]![0];
  expect(options.io).toBeDefined();
  const [peer, lifetime] = calls.at(-1)![2];
  const next = ending(peer!);
  const sub = options.io!.read('ws://127.0.0.1:1234/', [], true, 500).subscribe();
  await expect(next).resolves.toEqual({ op:'plan', ticket:1, url:'ws://127.0.0.1:1234/' });
  const started = ending(peer!);
  peer!.postMessage({ ticket:1, route:'native' });
  await expect(started).resolves.toMatchObject({ op:'start', ticket:1, method:{ op:'read' } });
  sub.unsubscribe();
  const stop = ending(lifetime!);
  await local.configure({ timeoutMs: 200 });
  expect(service.configure).toHaveBeenCalledWith({ timeoutMs: 200 });
  local.close();
  await expect(stop).resolves.toBeNull();
  expect(service.close).toHaveBeenCalledOnce();
});

it.each(['start', 'stop'])('releases the local fallback port after a %s failure', async step => {
  fake.mode = 'unsupported';
  vi.spyOn(console,'warn').mockImplementation(() => undefined);
  const { postMessage } = desktop();
  const fail = () => { throw new Error('settings unavailable'); };
  if (step === 'start') fake.service.mockImplementationOnce(fail);
  else fake.service.mockReturnValueOnce({ close: fail });
  const local = openSocial({ owner });
  if (step === 'start') await expect(local).rejects.toThrow('settings unavailable');
  else expect((await local).close).toThrow('settings unavailable');
  await expect(ending(postMessage.mock.calls[0]![2][1]!)).resolves.toBeNull();
});

it('the social worker injects a RelayIO only when a desktop port is transferred', async () => {
  const scope: Port = { postMessage: vi.fn(), onmessage: null };
  vi.stubGlobal('self', scope);
  fake.service.mockReturnValue({ close: vi.fn() });
  await import('../../src/nostr/social.worker.ts');
  expect(scope.postMessage).toHaveBeenLastCalledWith('listening');
  const start = scope.onmessage!;
  start(new MessageEvent('message', { data: { owner: null } }));
  expect(fake.service).toHaveBeenLastCalledWith({ owner: null });
  const { port1, port2 } = new MessageChannel();
  ports.add(port1);
  ports.add(port2);
  start(new MessageEvent('message', { data: { owner }, ports: [port1] }));
  const options: SocialOptions = fake.service.mock.calls.at(-1)![0];
  expect(options.io?.read).toBeTypeOf('function');
  expect(scope.postMessage).toHaveBeenLastCalledWith('ready');
  options.io?.close?.();
});

it('failed transfers discard their pending upload before transport shutdown', async () => {
  const drop = vi.fn().mockRejectedValue(new Error('already closed'));
  const client = sessionBlossom({
    drop, hasBlob: vi.fn().mockResolvedValue(false), part: vi.fn().mockRejectedValue(new Error('interrupted')), upload: vi.fn(),
  });
  await expect(client.has('local', 'sha')).resolves.toBe(false);
  await expect(client.upload('local',new Uint8Array(0),'sha','text/plain',{})).rejects.toThrow('interrupted');
  expect(drop).toHaveBeenCalledOnce();
});
