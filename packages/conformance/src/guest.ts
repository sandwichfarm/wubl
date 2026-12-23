/**
 * Booted in the module's frame. Only this fixture projects the old device
 * API. The page sees FLOW envelopes and performs the synchronous handoff.
 */
import { legacyDeviceApi, type FlowApi, type FlowHandle, type FlowPull, type FlowValue, type LegacyDeviceApi } from '@wubl/sdk';

type Signal = { type: 'flow.signal'; flowId: string; payload: FlowValue };
type Opened = Pick<FlowHandle, 'flowId' | 'format' | 'ticksPerSecond' | 'capacity'> & { type: 'flow.opened' };
type Inbound = Signal | ({ type: 'flow.pull'; flowId: string } & FlowPull);
type Outbound = Signal | { type: 'flow.close'; flowId: string }
  | ({ type: 'flow.pull.result'; flowId: string; id: string } & ({ payload: FlowValue } | { error: string }));
type Post = (message: Outbound, transfer?: readonly ArrayBuffer[]) => boolean;
type Violation = (detail: string) => void;

export type OpenGuest = (message: Opened, post: Post, violation: Violation) => (message: Inbound) => void;

function listeners<T>() {
  const handlers = new Set<(value: T) => void>();
  return {
    subscribe(callback: (value: T) => void) {
      handlers.add(callback);
      return () => { handlers.delete(callback); };
    },
    emit(value: T) { for (const handler of [...handlers]) handler(value); },
  };
}

const signals = listeners<FlowValue>();
const pulls = listeners<FlowPull>();
const closed = listeners<'closed'>();
const opened = listeners<FlowHandle>();
let onViolation: Violation;
let active: FlowHandle | undefined;
const flow: FlowApi = {
  onOpened(callback) {
    const off = opened.subscribe(callback);
    if (active) callback(active);
    return off;
  },
};

const open: OpenGuest = (message, post, violation) => {
  const { flowId, format, capacity, ticksPerSecond } = message;
  onViolation = violation;
  const handle: FlowHandle = {
    flowId, format, capacity, ticksPerSecond,
    onPull: pulls.subscribe,
    onSignal: signals.subscribe,
    // The conformance suite drives one synchronous pull at a time, with no deadlines.
    onCancel: () => () => undefined,
    onClosed(callback) {
      if (!active) callback('closed');
      return closed.subscribe(callback);
    },
    reply: (id, payload, options) => !!active && post({ type: 'flow.pull.result', flowId, id, payload }, options?.transfer),
    fail: (id, error) => !!active && post({ type: 'flow.pull.result', flowId, id, error }),
    signal: (payload, options) => !!active && post({ type: 'flow.signal', flowId, payload }, options?.transfer),
    close() {
      if (!active) return false;
      active = undefined;
      post({ type: 'flow.close', flowId });
      closed.emit('closed');
      return true;
    },
  };
  active = Object.freeze(handle);
  opened.emit(active);
  return incoming => {
    if (!active || incoming.flowId !== flowId) return;
    if (incoming.type === 'flow.signal') signals.emit(incoming.payload);
    else {
      const { id, start, length, payload } = incoming;
      pulls.emit({ id, start, length, payload });
    }
  };
};

let legacy: LegacyDeviceApi | undefined;
const napplet = Object.defineProperty({ flow }, 'inc', {
  get() { return legacy ??= legacyDeviceApi(flow, { onViolation: detail => onViolation(detail) }); },
});
Object.assign(globalThis, { __wublOpen: open, napplet });
