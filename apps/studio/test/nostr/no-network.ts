/**
 * Imported by every nostr test: any attempt to reach a non-local host throws, so a test can never
 * contact a real relay or Blossom server.
 */
import { afterEach, expect } from 'vitest';
import net from 'node:net';
import tls from 'node:tls';

const local = (host: string | undefined) => !host || /^(localhost|127\.\d+\.\d+\.\d+|::1|\[::1\])$/i.test(host);
export class NetworkBlocked extends Error {}
const g = globalThis as typeof globalThis & { __nostrNoNetwork?: boolean; __nostrBlocked?: string[] };
/** Every blocked attempt, even if the code under test swallowed the error. Checked after each test. */
export const blockedAttempts: string[] = (g.__nostrBlocked ??= []);
const block = (what: string): never => {
  blockedAttempts.push(what);
  throw new NetworkBlocked('Blocked non-local network access in a test: ' + what);
};

afterEach(() => {
  const attempts = blockedAttempts.splice(0);
  expect(attempts, 'non-local network access attempted').toEqual([]);
});

if (!g.__nostrNoNetwork) {
  g.__nostrNoNetwork = true;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (!local(url.hostname)) block(url.href);
    return realFetch(input, init);
  }) as typeof fetch;
  const RealWS = globalThis.WebSocket;
  if (RealWS) {
    globalThis.WebSocket = class extends RealWS {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (!local(new URL(String(url)).hostname)) block(String(url));
        super(url, protocols);
      }
    } as typeof WebSocket;
  }
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    // net.connect() passes its normalised [options, callback] array as the first argument.
    const raw = Array.isArray(args[0]) ? args[0][0] : args[0];
    const first = raw as { host?: string; path?: string } | number | string;
    const host = typeof first === 'object' && first ? (first.path ? 'localhost' : first.host ?? 'localhost') : typeof args[1] === 'string' ? args[1] : undefined;
    if (!local(host)) block('socket ' + host);
    return (connect as (...a: unknown[]) => net.Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;
  const tlsConnect = tls.connect;
  (tls as { connect: unknown }).connect = (...args: unknown[]) => {
    const first = args[0] as { host?: string } | number;
    const host = typeof first === 'object' ? first.host : typeof args[1] === 'string' ? args[1] : undefined;
    if (!local(host)) block('tls ' + host);
    return (tlsConnect as (...a: unknown[]) => tls.TLSSocket)(...args);
  };
}
