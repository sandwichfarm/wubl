import type { ChannelEvent, ChannelHandle, Subscription } from '@napplet/core';
import { decodePcm, flowPayload, type FlowValue } from '@wubl/protocol';
import { acceptsDevice, isRenderPull, type FlowApi, type FlowHandle, type FlowPull } from './flow.ts';

export interface LegacyDeviceOptions {
  /** Diagnostics only. A guest declaration never establishes permission. */
  onLegacyHello?(): void;
  onViolation?(message: string): void;
}

/** Only the inbound channel contract used by already published devices. */
export interface LegacyDeviceApi {
  readonly channel: {
    onOpened(listener: (handle: ChannelHandle) => void): Subscription;
  };
}

type Deferred = Pick<FlowPull, 'start' | 'length'> & { id?: string };
type Held = { pull?: FlowPull; payload: FlowValue; bytes: number };

// Only a collision retains any payload. Inputs have already passed FLOW's
// structural limits. Charge whole backing stores, including views into them.
function retainedBytes(value: FlowValue): number {
  if (typeof value === 'string') return 2 * value.length;
  if (value === null || typeof value !== 'object') return 8;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (ArrayBuffer.isView(value)) return value.buffer.byteLength;
  let bytes = 16;
  for (const [key, field] of Object.entries(value)) bytes += 16 + 2 * key.length + retainedBytes(field);
  return bytes;
}

// A channel block has no request ID. Do not start a second producer for
// the same clock until the first has answered, even after cancellation.
// Unrelated work runs immediately up to the first collision. From there,
// preserve the device's input order, including state and sample changes.
class RenderQueue {
  private readonly pending: Deferred[] = [];
  private readonly waiting: Held[] = [];
  private readonly flow: FlowHandle;
  private readonly options: LegacyDeviceOptions;
  private readonly deliver: (payload: FlowValue) => void;
  private cancelled = 0;
  private bytes = 0;
  private scheduled = false;

  constructor(flow: FlowHandle, options: LegacyDeviceOptions, deliver: (payload: FlowValue) => void) {
    this.flow = flow;
    this.options = options;
    this.deliver = deliver;
    flow.onCancel(({ pullId }) => this.cancel(pullId));
  }

  clear(): void {
    this.pending.length = this.waiting.length = 0;
    this.cancelled = this.bytes = 0;
  }

  private fail(id: string, reason: string): void {
    if (!this.flow.fail(id, reason)) this.flow.close();
  }

  private cancel(id: string): void {
    const index = this.waiting.findIndex(item => item.pull?.id === id);
    if (index >= 0) {
      this.remove(index);
      this.resume();
      return;
    }
    const slot = this.pending.findIndex(item => item.id === id);
    if (slot < 0) return;
    // Evicting a cancelled clock could let an old answer satisfy a new pull.
    const { start, length } = this.pending[slot]!;
    this.pending[slot] = { start, length };
    if (++this.cancelled > this.flow.capacity) this.flow.close();
  }

  private index(start: unknown, length: unknown): number {
    // Synchronous devices always answer the most recently delivered pull.
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const item = this.pending[i]!;
      if (item.start === start && item.length === length) return i;
    }
    return -1;
  }

  private hold(payload: FlowValue, pull?: FlowPull): void {
    const bytes = retainedBytes(payload);
    if (this.waiting.length >= this.flow.capacity || this.bytes + bytes > 256 * 1024 * 1024) {
      this.flow.close();
      return;
    }
    this.waiting.push({ payload, pull, bytes });
    this.bytes += bytes;
  }

  private remove(index: number): Held {
    const item = this.waiting.splice(index, 1)[0]!;
    this.bytes -= item.bytes;
    return item;
  }

  private resume(): void {
    if (!this.waiting.length || this.scheduled) return;
    // Return borrowed scratch space to the previous callback first.
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.drain(false);
    });
  }

  private drain(reset: boolean): void {
    while (this.waiting.length) {
      const { pull } = this.waiting[0]!;
      if (!reset && pull && this.index(pull.start, pull.length) >= 0) return;
      const item = this.remove(0);
      try {
        if (!pull) this.deliver(item.payload);
        else if (reset) this.fail(pull.id, 'Device reconfigured before render');
        else this.dispatch(pull);
      } catch (error) {
        // Match the binding's listener isolation for deferred callbacks.
        globalThis.reportError?.(error);
      }
    }
  }

  readonly signal = (value: FlowValue): void => {
    if (value && typeof value === 'object' && 'type' in value) {
      if (value.type === 'render') return;
      if (value.type === 'configure') this.drain(true);
    }
    if (this.waiting.length) this.hold(value);
    else this.deliver(value);
  };

  readonly render = (pull: FlowPull): void => {
    if (!isRenderPull(pull)) return this.fail(pull.id, 'Invalid render interval');
    if (this.waiting.length || this.index(pull.start, pull.length) >= 0) this.hold(pull.payload, pull);
    else this.dispatch(pull);
  };

  private dispatch(pull: FlowPull): void {
    if (this.pending.length - this.cancelled >= this.flow.capacity) {
      return this.fail(pull.id, 'Device render capacity exceeded');
    }
    this.pending.push(pull);
    try {
      this.deliver(pull.payload);
    } catch (error) {
      // A callback can queue an answer and then throw. Keep its clock.
      if (this.pending.includes(pull)) {
        this.cancel(pull.id);
        this.fail(pull.id, 'Device render handler threw');
      }
      throw error;
    }
    // Synchronous answers pop the pull without allocating. For an async
    // answer retain just the clock and ID, releasing all input buffers.
    if (this.pending.length) {
      const slot = this.pending.lastIndexOf(pull);
      if (slot >= 0) this.pending[slot] = { start: pull.start, length: pull.length, id: pull.id };
    }
  }

  private violation(message: string): void {
    if (this.options.onViolation) this.options.onViolation(message);
    else this.flow.signal({ type: 'fault', message });
  }

  block(value: Record<string, unknown>): void {
    const index = this.index(value.t0, value.frames);
    const entry = this.pending[index];
    if (!entry) return this.violation('Unexpected or duplicate block');
    const pcm = value.pcm;
    const oversized = typeof pcm === 'string' && pcm.length > Math.ceil(entry.length * 4 / 3) * 4;
    if (oversized || !decodePcm(pcm, entry.length)) return this.violation('Invalid device block');
    // Borrowed buffers must be snapshotted. A refused handoff refunds the
    // request, so leave its clock intact until a retry succeeds.
    if (entry.id) {
      if (!this.flow.reply(entry.id, flowPayload(value))) return;
    } else this.cancelled--;
    if (index === this.pending.length - 1) this.pending.pop();
    else this.pending.splice(index, 1);
    this.resume();
  }
}

export function legacyChannel(flow: FlowHandle, options: LegacyDeviceOptions = {}): ChannelHandle {
  const id = flow.flowId;
  const peer = 'shell';
  const listeners = new Set<(event: ChannelEvent) => void>();
  let closed = false;
  const renders = new RenderQueue(flow, options, deliver);
  flow.onClosed(() => { closed = true; renders.clear(); listeners.clear(); });

  function deliver(payload: FlowValue): void {
    const event = { channelId: id, sender: peer, payload };
    for (const listener of listeners) listener(event);
  }

  function emit(message?: unknown): void {
    if (closed) return;
    if (message && typeof message === 'object' && 'type' in message && message.type === 'block') {
      renders.block(message as Record<string, unknown>);
      return;
    }
    const value = flowPayload(message);
    if (value !== null && typeof value === 'object' && 'type' in value && value.type === 'hello') {
      if (flow.signal({ ...value, transport: 'legacy' })) options.onLegacyHello?.();
      return;
    }
    flow.signal(value);
  }

  let listening = false;
  return {
    id, peer, emit,
    on(listener) {
      if (!closed) listeners.add(listener);
      if (!listening && !closed) {
        listening = true;
        flow.onSignal(renders.signal);
        flow.onPull(renders.render);
      }
      return { close() { listeners.delete(listener); } };
    },
    onClosed(listener) {
      return { close: flow.onClosed((reason) => listener({ channelId: id, reason })) };
    },
    close() { flow.close(); },
  };
}

/** Install only as the guest's compatibility alias. Calling this function
 * alone never subscribes or takes a flow away from a native device. */
export function legacyDeviceApi(flow: FlowApi, options: LegacyDeviceOptions = {}): LegacyDeviceApi {
  return {
    channel: {
      onOpened(listener) {
        const close = flow.onOpened((handle) => {
          if (!acceptsDevice(handle)) { handle.close(); return; }
          listener(legacyChannel(handle, options));
        });
        return { close };
      },
    },
  };
}
