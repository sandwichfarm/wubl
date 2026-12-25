import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, expect, it } from 'vitest';
import { firstValueFrom, lastValueFrom, toArray, filter, timeout } from 'rxjs';
import { verifyEvent } from 'nostr-tools/pure';
import { applesauce, browse, NostrClient, Settings, Signing, type RelayIO, type NostrEvent } from '../src/index.ts';
import { alice, bob, now } from './fixtures.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanups.splice(0).reverse()) close();
});

async function serve(onMessage: (socket: WebSocket, frame: unknown[]) => void) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  cleanups.push(() => {
    for (const peer of server.clients) peer.terminate();
    server.close();
  });
  const url = 'ws://127.0.0.1:' + (server.address() as AddressInfo).port + '/';
  server.on('connection', socket => {
    socket.on('message', data => onMessage(socket, JSON.parse(data.toString())));
  });
  return url;
}

function connect(relays: string[], io?: RelayIO) {
  const client = new NostrClient({ owner: alice.pk, io, settings: { lookupRelays: [], relays, timeoutMs: 1200 } });
  cleanups.push(() => { client.close(); io?.close?.(); });
  return client;
}

it('streams actual REQ responses before a stalled relay and tolerates a forged first copy', async () => {
  const item = bob.sample('swing');
  const stalled = await serve(() => {});
  const working = await serve((socket, [op, id, f]) => {
    if (op !== 'REQ' || !(f as { kinds: number[] }).kinds.includes(item.kind)) return;
    socket.send(JSON.stringify(['EVENT', id, { ...item, content: 'substituted' }]));
    socket.send(JSON.stringify(['EVENT', id, item]));
    // No EOSE. A collect-all/race-the-first-completed-relay implementation hangs here.
  });
  const client = connect([stalled, working]);
  const result = await firstValueFrom(client.discover(browse()).pipe(filter(r => r.type === 'insert'), timeout(1000)));
  expect(result).toMatchObject({ type: 'insert', row: { slot: 0, source: working, entry: { event: { id: item.id } } } });
});

it('passes real EVENT/OK, REQ/EOSE, COUNT frames through Applesauce v7', async () => {
  const item = alice.sample('recorded');
  const received: NostrEvent[] = [];
  const url = await serve((socket, [op, id]) => {
    if (op === 'EVENT') {
      const e = id as NostrEvent;
      received.push(e);
      socket.send(JSON.stringify(['OK', e.id, true, 'saved']));
    }
    if (op === 'REQ') socket.send(JSON.stringify(['EOSE', id]));
    if (op === 'COUNT') socket.send(JSON.stringify(['COUNT', id, { count: 8, approximate: true }]));
  });
  const client = connect([url]);
  const results = await lastValueFrom(client.publish(item).pipe(toArray()));
  expect(results).toEqual([{ id: item.id, relay: url, status: 'accepted', message: 'saved' }]);
  expect(received).toHaveLength(1);
  expect(verifyEvent(received[0]!)).toBe(true);
  expect(received[0]!.id).toBe(item.id);
  const count = await firstValueFrom(client.count(browse()));
  expect(count).toEqual({ relay: url, status: 'count', count: 8, approximate: true });
  const feed = await lastValueFrom(client.discover(browse()).pipe(toArray()));
  expect(feed[0]).toMatchObject({ type: 'insert', row: { source: 'cache' } });
  expect(feed).toContainEqual(expect.objectContaining({ type: 'relay', phase: 'results', outcome: 'eose' }));
});

it('keeps an actual WebSocket subscription open for events after EOSE', async () => {
  const item = bob.sample('live');
  const url = await serve((socket, [op, id, first]) => {
    if (op !== 'REQ') return;
    socket.send(JSON.stringify(['EOSE', id]));
    if ((first as { kinds: number[] }).kinds.includes(item.kind)) socket.send(JSON.stringify(['EVENT', id, item]));
  });
  const result = await firstValueFrom(connect([url]).discover(browse(), { live: true }).pipe(
    filter(r => r.type === 'insert'), timeout(1500),
  ));
  expect(result).toMatchObject({ row: { slot: 0, entry: { event: { id: item.id } } } });
});

it('answers a read challenge with AUTH and retries the original filter without publishing', async () => {
  const entry = bob.sample('restricted');
  const operations: string[] = [];
  const requests: unknown[] = [];
  let authenticated = false;
  const url = await serve((socket, [op, payload, filter]) => {
    if (op === 'CLOSE') return;
    operations.push(String(op));
    if (op === 'AUTH') {
      const event = payload as NostrEvent;
      authenticated = verifyEvent(event) && event.kind === 22242 && event.pubkey === alice.pk;
      socket.send(JSON.stringify(['OK', event.id, authenticated, '']));
    } else if (op === 'REQ') {
      requests.push(filter);
      if (!authenticated) {
        socket.send(JSON.stringify(['AUTH', 'read-access']));
        socket.send(JSON.stringify(['CLOSED', payload, 'auth-required: restricted']));
      } else {
        socket.send(JSON.stringify(['EVENT', payload, entry]));
        socket.send(JSON.stringify(['EOSE', payload]));
      }
    }
  });
  const io = applesauce({ authenticate: async (relay, challenge, signal) => {
    signal.throwIfAborted();
    return alice.sign({ kind: 22242, pubkey: alice.pk, content: '', created_at: Math.floor(Date.now() / 1000),
      tags: [['relay', relay], ['challenge', challenge]] });
  } });
  cleanups.push(() => io.close?.());
  const ids = [entry.id];
  const result = await firstValueFrom(io.read(url, [{ ids }], false, 3000).pipe(timeout(4000)));
  expect(result).toMatchObject({ id: entry.id });
  expect(operations).toEqual(['REQ', 'AUTH', 'REQ']);
  expect(requests).toEqual([{ ids }, { ids }]);
});

it('aborts pending AUTH review on publication cancellation even if the signer answers late', async () => {
  const ops: unknown[] = [];
  const url = await serve((socket, [op, payload]) => {
    ops.push(op);
    if (op === 'EVENT') {
      socket.send(JSON.stringify(['AUTH', 'private']));
      socket.send(JSON.stringify(['OK', (payload as NostrEvent).id, false, 'auth-required: challenge']));
    }
  });
  let started!: (signal: AbortSignal) => void, answer!: (event: NostrEvent) => void;
  const active = new Promise<AbortSignal>(resolve => { started = resolve; });
  const late = new Promise<NostrEvent>(resolve => { answer = resolve; });
  const io = applesauce({ authenticate: (_url, _challenge, signal) => {
    started(signal);
    return late;
  } });
  const client = connect([url], io);
  const stop = new AbortController();
  const result = lastValueFrom(client.publish(alice.sample('cancel'), { cachedOnly: true, signal: stop.signal }).pipe(toArray()));
  const signal = await active;
  stop.abort();
  expect(await result).toEqual([]);
  expect(signal.aborted).toBe(true);
  answer(alice.sign({ kind: 22242, pubkey: alice.pk, created_at: now, content: '', tags: [['relay', url], ['challenge', 'private']] }));
  await new Promise(resolve => setImmediate(resolve));
  expect(ops).toEqual(['EVENT']);
});

it('handles opt-in relay AUTH with a dedicated review and never publishes the challenge as an EVENT', async () => {
  const item = alice.sample('auth', now);
  const seen: string[] = [], prompts: string[] = [];
  const url = await serve((socket, [op, payload]) => {
    const event = payload as NostrEvent;
    seen.push(String(op));
    if (op === 'AUTH') {
      const ok = verifyEvent(event) && event.kind === 22242 && event.tags.some(t => t[0] === 'challenge' && t[1] === 'unique');
      socket.send(JSON.stringify(['OK', event.id, ok, '']));
    } else if (op === 'EVENT') {
      if (!seen.includes('AUTH')) {
        socket.send(JSON.stringify(['AUTH', 'unique']));
        socket.send(JSON.stringify(['OK', event.id, false, 'auth-required: please sign in']));
      } else socket.send(JSON.stringify(['OK', event.id, true, '']));
    }
  });
  const account = { getPublicKey: async () => alice.pk,
    signEvent: async (e: Omit<NostrEvent, 'pubkey' | 'id' | 'sig'>) => alice.sign({ ...e, pubkey: alice.pk }) };
  const signing = new Signing(new Settings(alice.pk), () => account, req => {
    prompts.push(req.type);
    return { approved: true };
  });
  const io = applesauce({ authenticate: signing.auth.bind(signing) });
  const client = connect([url], io);
  const result = await firstValueFrom(client.publish(item, { cachedOnly: true }));
  expect(result.status).toBe('accepted');
  expect(prompts).toEqual(['auth']);
  expect(seen).toEqual(['EVENT', 'AUTH', 'EVENT']);
});
