import { installDeferredGuest } from '@sandwichfarm/flow/deferred';
import { LegacyBinding } from './legacy-binding.ts';
import { guardLegacyGuest } from './legacy-supervision-guard.ts';

guardLegacyGuest();
const { port1, port2 } = new MessageChannel();
const binding = new LegacyBinding(installDeferredGuest(port1, reason => binding.finish(reason)));
const stop = () => binding.stop();
for (const event of ['error', 'messageerror', 'unhandledrejection']) window.addEventListener(event, stop, true);
Object.defineProperty(window, 'napplet', { value: binding.facade() });
window.parent.postMessage({ type: 'napplet.hello' }, '*', [port2]);
