// A single private NIP-5D port serves every installed domain. The released
// napplet/nap boundary cannot yet transfer ownership of a buffer. Keep its
// clone-safe sender for the other domains until the FLOW binding ships.
import { sendPortEnvelope } from '@napplet/core';
import type { FlowPost } from './generated/flow/types.ts';

export type DisconnectReason = 'failed' | 'revoked';

export interface Envelope {
  type: string;
  [field: string]: unknown;
}

type Transport = {
  realm: Window;
  postMessage: MessagePort['postMessage'];
  close: () => void;
};

let transport: Transport | undefined;

export function connect(
  receive: (message: Envelope) => void,
  receiveFlow: (message: unknown) => void,
  disconnected: (reason: DisconnectReason) => void,
): void {
  if (transport?.realm === window) return;
  const previous = transport;
  transport = undefined;
  previous?.close();
  const { port1, port2 } = new MessageChannel();
  const active = { realm: window, postMessage: port1.postMessage.bind(port1), close: port1.close.bind(port1) };
  // Capture before the first guest script. A callback in the private event
  // task could recover the port from window.event in some browsers.
  const schedule = globalThis.setTimeout.bind(globalThis);
  const own = Object.getOwnPropertyDescriptor;
  const dataOf = Function.call.bind(own(MessageEvent.prototype, 'data')!.get!);
  const isFlow = Function.call.bind(String.prototype.startsWith);
  function retire(reason: DisconnectReason): void {
    if (transport !== active) return;
    transport = undefined;
    active.close();
    disconnected(reason);
  }
  port1.addEventListener('close', () => retire('revoked'));
  port1.onmessageerror = () => retire('failed');
  port1.onmessage = event => {
    const data = dataOf(event);
    if (transport !== active || !data || typeof data !== 'object') return;
    const type = own(data, 'type')?.value;
    if (typeof type !== 'string') return;
    if (isFlow(type, 'flow.')) {
      receiveFlow(data);
      return;
    }
    schedule(() => { if (transport === active) receive(data as Envelope); }, 0);
  };
  window.parent.postMessage({ type: 'napplet.hello' }, '*', [port2]);
  transport = active;
}

export const postFlow: FlowPost = (message, transfer) => {
  if (!transport) return false;
  transport.postMessage(message, transfer ? [...transfer] : []);
  return true;
};

export function postToShell<T extends { type: string }>(message: T): void {
  if (!transport) throw new Error('No shell connection');
  sendPortEnvelope(transport, message);
}
