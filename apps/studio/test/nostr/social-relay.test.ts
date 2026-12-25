import './no-network.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { Observable, TimeoutError, firstValueFrom, from, of, throwError } from 'rxjs';
import { kinds, NostrClient, type RelayIO } from '@wubl/nostr';
import { relayIO } from '../../src/nostr/social-relay.ts';
import { fakeSigner } from './fakes.ts';

const url = 'ws://127.0.0.1:8000/', filters = [{ kinds: [1], until: 0 }];
const ports = new Set<MessagePort>();
afterEach(() => {
  for (const port of ports) port.close();
  ports.clear();
  vi.restoreAllMocks();
});

function fixture(automatic = true, browser?: () => RelayIO) {
  const { port1, port2 } = new MessageChannel();
  ports.add(port1);
  ports.add(port2);
  const receive = (data: unknown) => port1.dispatchEvent(new MessageEvent('message', { data }));
  const post = vi.spyOn(port1, 'postMessage').mockImplementation(value => {
    if (automatic && value?.op === 'plan') receive({ ticket: value.ticket, route: 'native' });
  });
  const io = relayIO(port1, browser);
  const frames = (...list: unknown[]) => receive(list.map(value => JSON.stringify(value) + '\n').join(''));
  const commands = () => post.mock.calls.flatMap(([value]) => ['start', 'cancel'].includes(value?.op) ? [value] : []);
  return { io, port1, receive, frames, commands, post };
}

it('opens one cold job per subscription and forwards invalid events, duplicates and live traffic after EOSE', () => {
  const { io, post, receive, frames, commands } = fixture();
  const live = io.read(url, filters, true, 60000);
  expect(post).not.toHaveBeenCalled();
  const one = vi.fn(), two = vi.fn(), complete = vi.fn();
  const subscription = live.subscribe(one);
  io.read(url, filters, false, 500).subscribe({ next: two, complete });
  expect(commands()).toEqual([
    { op: 'start', ticket: 1, id: 1, timeout: 60000, method: { op: 'read', filters, live: true } },
    { op: 'start', ticket: 2, id: 2, timeout: 500, method: { op: 'read', filters, live: false } },
  ]);
  receive('{"id":2,"val');
  expect(post).toHaveBeenLastCalledWith(null);
  receive('ue":{"kind":1}}\n{"id":1,"value":"EOSE"}\n');
  frames({ id: 2, status: 'done' }, { id: 1, value: null }, { id: 1, value: null }, { id: 1, value: { content: '♫' } });
  expect(one.mock.calls).toEqual([['EOSE'], [null], [null], [{ content: '♫' }]]);
  expect(two.mock.calls).toEqual([[{ kind: 1 }]]);
  expect(complete).toHaveBeenCalledOnce();
  subscription.unsubscribe();
  expect(commands().slice(2)).toEqual([{ op: 'cancel', id: 1 }]);
  frames({ id: 1, value: 'late' }, { id: 2, status: 'failed' });
  expect(one).toHaveBeenCalledTimes(4);
  io.close?.();
});

it('passes only the signed event to publish and decodes one response per COUNT or EVENT', async () => {
  const { io, frames, commands } = fixture();
  const signer = fakeSigner();
  const event = await signer.account.signEvent({ kind: 1, tags: [], content: 'test', created_at: 1700000000 });
  const result = firstValueFrom(from(io.publish(url, { ...event, ...{ secret: 'private' } }, 1200)));
  const count = firstValueFrom(from(io.count!(url,filters,800)));
  expect(commands()).toEqual([
    { op: 'start', ticket: 1, id: 1, timeout: 1200, method: { op: 'publish', event: { ...JSON.parse(JSON.stringify(event)) } } },
    { op: 'start', ticket: 2, id: 2, timeout: 800, method: { op: 'count', filters } },
  ]);
  frames({ id: 2, value: { count: 21, approximate: true } }, { id: 2, status: 'done' },
    { id: 1, value: { ok: false, message: 'refused' } }, { id: 1, status: 'done' });
  await expect(count).resolves.toEqual({ count: 21, approximate: true });
  await expect(result).resolves.toEqual({ ok: false, message: 'refused' });
  expect(commands()).toHaveLength(2);
  io.close?.();
});

it('distinguishes a timeout from a relay failure and discards late replies', async () => {
  const { io, frames } = fixture();
  const pending = firstValueFrom(io.read(url, filters, false, 5));
  const failed = firstValueFrom(from(io.count!(url, filters, 5)));
  frames({ id: 1, status: 'timeout' }, { id: 2, status: 'failed' }, { id: 1, value: 'late' });
  await expect(pending).rejects.toBeInstanceOf(TimeoutError);
  await expect(failed).rejects.toThrow('Relay operation failed');
  io.close?.();
});

it('keeps private drafts, blocked routes and account ownership upstream of the native port', async () => {
  const { io, frames, commands, post } = fixture();
  const signer = fakeSigner();
  const settings = { relays: [url], privateRelays: ['ws://127.0.0.1:8001/'], lookupRelays: [] };
  const client = new NostrClient({ owner: signer.pubkey, settings, io });
  const blocked = new NostrClient({ owner: signer.pubkey, settings: { ...settings, blockedRelays: settings.privateRelays }, io });
  const template = { kind: kinds.draft, tags: [['d', 'draft'], ['k', String(kinds.sample)]], content: '', created_at: 1700000000 };
  const draft = await signer.account.signEvent({ ...template });
  const other = await fakeSigner().account.signEvent({ ...template });
  await expect(firstValueFrom(client.publish(other))).rejects.toThrow('another account');
  await expect(firstValueFrom(client.publish(draft, { relays: [url] }))).rejects.toThrow('private');
  await expect(firstValueFrom(blocked.publish(draft, { cachedOnly: true }))).rejects.toThrow('destinations');
  expect(commands()).toEqual([]);
  const receipt = firstValueFrom(client.publish(draft));
  expect(post).toHaveBeenNthCalledWith(1, { op: 'plan', ticket: 1, url: settings.privateRelays[0] });
  expect(commands()).toMatchObject([{ id: 1, method: { op: 'publish' } }]);
  frames({ id: 1, value: { ok: true, message: 'stored' } });
  await expect(receipt).resolves.toMatchObject({ status: 'accepted', id: draft.id });
  blocked.close();
  client.close();
  io.close?.();
});

it.each([null, {}, { count: 1 }, { count: -1 }, { count: 1.5 }, { count: 0, approximate: 'true' }])(
  'rejects malformed COUNT values %j', async value => {
    const { io, frames } = fixture();
    const result = firstValueFrom(from(io.count!(url, filters, 100)));
    frames({ id: 1, value });
    await expect(result).rejects.toThrow('Invalid COUNT');
    io.close?.();
  });

it('rejects malformed acknowledgements without a second publication', async () => {
  const { io, frames, commands } = fixture();
  const event = await fakeSigner().account.signEvent({ kind: 1, tags: [], content: 'test', created_at: 1700000000 });
  const result = firstValueFrom(from(io.publish(url,event,5000)));
  frames({ id: 1, value: { ok: true, message: 23 } });
  await expect(result).rejects.toThrow('Invalid acknowledgement');
  expect(commands()).toHaveLength(1);
});

it.each([null, '{broken\n', '{"response":2}\n', 'x'.repeat(65601), 'messageerror', 'close'])(
  'closes pending and later jobs when the port fails, example %#', async data => {
    const { io, port1, receive, commands } = fixture();
    const one = firstValueFrom(io.read(url, filters, false, 5));
    const two = firstValueFrom(io.read(url, filters, true, 5));
    if (data === 'messageerror' || data === 'close') port1.dispatchEvent(new Event(data));
    else receive(data);
    receive('late');
    io.close?.();
    await expect(one).rejects.toThrow('session is closed');
    await expect(two).rejects.toThrow('session is closed');
    await expect(firstValueFrom(io.read(url, filters, true, 5))).rejects.toThrow('session is closed');
    expect(commands()).toHaveLength(2);
  });

it('waits for a fresh route per operation and preserves monotonic native ids when grants arrive out of order', () => {
  const { io, commands, receive, post } = fixture(false);
  const a = io.read(url, filters, true, 60000).subscribe();
  const b = io.read(url, filters, false, 500).subscribe();
  expect(post).toHaveBeenCalledTimes(2);
  expect(commands()).toEqual([]);
  receive({ ticket: 2, route: 'native' });
  receive({ ticket: 2, route: 'native' });
  receive({ ticket: 1, route: 'native' });
  expect(commands()).toMatchObject([{ ticket: 2, id: 1 }, { ticket: 1, id: 2 }]);
  a.unsubscribe();
  b.unsubscribe();
  io.close?.();
});

it('releases the grant when an operation cannot cross the worker port', async () => {
  const { io, receive, post } = fixture(false);
  const result = firstValueFrom(io.read(url, filters, false, 500));
  post.mockImplementationOnce(() => { throw new Error('DataCloneError'); });
  receive({ ticket: 1, route: 'native' });
  await expect(result).rejects.toThrow('DataCloneError');
  expect(post).toHaveBeenLastCalledWith({ op: 'forget', ticket: 1 });
  io.close?.();
});

it('forgets cancelled or timed-out plans, drops late grants and fails closed on a denied route', async () => {
  const { io, commands, receive, post } = fixture(false);
  const request = io.read(url, filters, false, 500).subscribe();
  request.unsubscribe();
  expect(post).toHaveBeenLastCalledWith({ op: 'forget', ticket: 1 });
  receive({ ticket: 1, route: 'native' });
  await expect(firstValueFrom(io.read(url, filters, false, 1))).rejects.toBeInstanceOf(TimeoutError);
  expect(post).toHaveBeenLastCalledWith({ op: 'forget', ticket: 2 });
  receive({ ticket: 2, route: 'browser' });
  const denied = firstValueFrom(io.read(url, filters, false, 500));
  receive({ ticket: 3, route: 'blocked' });
  await expect(denied).rejects.toThrow('route unavailable');
  const pending = firstValueFrom(io.read(url, filters, false, 500));
  io.close?.();
  await expect(pending).rejects.toThrow('session is closed');
  expect(commands()).toEqual([]);
});

it('selects one lazy Chromium pool for proxied traffic and never replays failed publishes on either transport', async () => {
  const unsubscribe = vi.fn();
  const browser = {
    read: vi.fn(() => new Observable(() => unsubscribe)),
    count: vi.fn(() => of({ count: 51 })),
    publish: vi.fn(() => throwError(() => new Error('proxy failed'))),
    close: vi.fn(),
  };
  const makeBrowser = vi.fn(() => browser);
  const { io, commands, receive, frames } = fixture(false, makeBrowser);
  const event = await fakeSigner().account.signEvent({ kind: 1, tags: [], content: 'test', created_at: 1700000000 });
  const publish = () => firstValueFrom(from(io.publish(url, { ...event, ...{ secret: 'private' } }, 500)));
  const direct = publish();
  receive({ ticket: 1, route: 'native' });
  frames({ id: 1, status: 'failed' });
  await expect(direct).rejects.toThrow('Relay operation failed');
  expect(makeBrowser).not.toHaveBeenCalled();
  const proxied = publish();
  receive({ ticket: 2, route: 'browser' });
  await expect(proxied).rejects.toThrow('proxy failed');
  expect(browser.publish).toHaveBeenCalledExactlyOnceWith(url, JSON.parse(JSON.stringify(event)), 500);
  const count = firstValueFrom(from(io.count!(url, filters, 500)));
  receive({ ticket: 3, route: 'browser' });
  await expect(count).resolves.toEqual({ count: 51 });
  expect(browser.count).toHaveBeenCalledExactlyOnceWith(url, filters, 500);
  const live = io.read(url, filters, true, 60000).subscribe();
  receive({ ticket: 4, route: 'browser' });
  expect(browser.read).toHaveBeenCalledExactlyOnceWith(url, filters, true, 60000);
  live.unsubscribe();
  expect(unsubscribe).toHaveBeenCalledOnce();
  const pending = firstValueFrom(io.read(url, filters, false, 500));
  receive({ ticket: 5, route: 'browser' });
  io.close?.();
  await expect(pending).rejects.toThrow('session is closed');
  expect(unsubscribe).toHaveBeenCalledTimes(2);
  expect(browser.close).toHaveBeenCalledOnce();
  expect(makeBrowser).toHaveBeenCalledOnce();
  expect(commands()).toHaveLength(1);
});
