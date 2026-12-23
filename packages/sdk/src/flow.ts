import { WUBL_FLOW, type FlowValue } from '@wubl/protocol';

// A structural view of the draft Web binding. Consumers need only the host's
// window.napplet.flow, without importing an unreleased napplet runtime.
export interface FlowPull {
  readonly id: string;
  readonly start: number;
  readonly length: number;
  readonly payload: FlowValue;
}

type Listener<T> = (accept: (event: T) => void) => () => void;
type Transfer = { readonly transfer?: readonly ArrayBuffer[] };

export interface FlowHandle {
  readonly flowId: string;
  readonly format: string;
  readonly ticksPerSecond: number;
  readonly capacity: number;
  onSignal: Listener<FlowValue>;
  onPull: Listener<FlowPull>;
  onCancel: Listener<{ readonly pullId: string; readonly reason: 'cancelled' | 'expired' }>;
  onClosed: Listener<'closed' | 'revoked' | 'invalid' | 'failed' | 'overloaded'>;
  signal(value: FlowValue, options?: Transfer): boolean;
  reply(id: string, value: FlowValue, options?: Transfer): boolean;
  fail(id: string, message: string): boolean;
  close(): boolean;
}

export interface FlowApi {
  onOpened: Listener<FlowHandle>;
}

export function acceptsDevice(handle: FlowHandle): boolean {
  return handle.format === WUBL_FLOW.format && handle.ticksPerSecond === WUBL_FLOW.ticksPerSecond
    && handle.capacity === WUBL_FLOW.capacity;
}

/** The echo in a render must describe exactly the interval requested by the shell. */
export function isRenderPull({ start, length, payload }: FlowPull): boolean {
  return Number.isSafeInteger(start) && start >= 0 && Number.isInteger(length) && length > 0 && length <= 8192
    && Number.isSafeInteger(start + length) && typeof payload === 'object' && payload !== null
    && 'type' in payload && payload.type === 'render' && payload.t0 === start && payload.frames === length;
}
