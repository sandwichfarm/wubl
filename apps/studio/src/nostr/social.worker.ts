/// <reference lib="webworker" />
/** One account's Nostr session, off the main thread. The first message starts it; the rest are calls (port.ts). */
import { expose, type Port } from './port.ts';
import { social, type SocialOptions } from './social.ts';
import { relayIO } from './social-relay.ts';

const scope = self as unknown as Port;
scope.onmessage = (e) => {
  const options = e.data as SocialOptions;
  const port = e.ports[0];
  expose(scope, social(port ? { ...options, io: relayIO(port) } : options));
  scope.postMessage('ready');
};
scope.postMessage('listening');
