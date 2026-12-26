import { exclusiveRenderInput as handOff, flowPayload } from '@wubl/protocol';
import { isolateRenderForHost } from '@wubl/protocol/host';
export { handOff };

export const record = (value: unknown) =>
  value !== null && typeof value === 'object' ? value as Record<string, unknown> : null;

export interface Interval { t0: number; frames: number }

export function validInterval(start: unknown, length: unknown): boolean {
  return typeof start === 'number' && typeof length === 'number' && start >= 0 && length > 0
    && Number.isSafeInteger(start) && Number.isSafeInteger(length) && Number.isSafeInteger(start + length);
}

/** A malformed render must never become an unclocked signal. Commit both
 * fields after all caller property reads, before entering another callback. */
export function readRenderInterval(payload: unknown, into: Interval): boolean {
  const request = record(payload);
  if (request?.type !== 'render') return false;
  const { t0, frames } = request;
  if (typeof t0 !== 'number' || typeof frames !== 'number' || !validInterval(t0, frames)) throw new RangeError('invalid render interval');
  into.t0 = t0;
  into.frames = frames;
  return true;
}

/** Commands keep the same kind at classification and at the private post.
 * Never invoke a discriminator getter that could replace itself. */
export function commandType(payload: unknown): unknown {
  const value = record(payload);
  return value && Object.getOwnPropertyDescriptor(value, 'type')?.value;
}

/** These are the only fields the scheduler reads before profile admission.
 * A getter could replace itself and invalidate the later ownership check. */
export function stableEnvelope(payload: unknown): boolean {
  const value = record(payload);
  return !!value && typeof Object.getOwnPropertyDescriptor(value, 't0')?.value === 'number'
    && typeof Object.getOwnPropertyDescriptor(value, 'frames')?.value === 'number';
}

/** Bound every authorized plane before the first private worker hop. A
 * structured clone of a subarray would otherwise copy the whole backing. */
export function workerEnvelope(value: unknown, standalone: boolean, move: boolean, interval?: Interval) {
  if (standalone && interval) {
    const { t0, frames } = interval;
    const packet = isolateRenderForHost(value, move);
    if (packet.payload.t0 !== t0 || packet.payload.frames !== frames) throw new RangeError('inconsistent render interval');
    return packet;
  }
  if (standalone) {
    const type = commandType(value);
    if (typeof type !== 'string' || type === 'render') throw new Error('inconsistent device command');
    return { payload: { ...record(value), type }, transfer: [] };
  }
  const buffer = move ? handOff(value) : undefined;
  return { payload: flowPayload(value), transfer: buffer ? [buffer] : [] };
}
