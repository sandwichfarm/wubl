/// <reference lib="webworker" />
/** One account's Nostr session, off the main thread. The first message starts it; the rest are calls (port.ts). */
import { expose, type Port } from './port.ts';
import { social, type SocialOptions } from './social.ts';

const scope = self as unknown as Port;
scope.onmessage = (e) => {
  expose(scope, social(e.data as SocialOptions));
  scope.postMessage('ready');
};
