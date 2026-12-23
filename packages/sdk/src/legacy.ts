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

type Interval = Pick<FlowPull, 'start' | 'length'>;
type Deferred = Interval & { id?: string };

function renderQueue(flow: FlowHandle, options: LegacyDeviceOptions, deliver: (payload: FlowValue) => void) {
  // A legacy block has no request id. Prefer its own render callback. For
  // deferred blocks with identical intervals, request order is the only cue.
  const deferred: Deferred[] = [];
  let active: FlowPull | undefined;
  let settled = false;
  let cancelled = false;

  function violation(message: string): void {
    if (options.onViolation) options.onViolation(message);
    else flow.signal({ type: 'fault', message });
  }

  flow.onCancel(({ pullId }) => {
    if (active?.id === pullId) { cancelled = true; return; }
    const entry = deferred.find(item => item.id === pullId);
    if (entry) delete entry.id;
  });

  function render(pull: FlowPull): void {
    if (!isRenderPull(pull)) { flow.fail(pull.id, 'Invalid render interval'); return; }
    if (deferred.length === flow.capacity) {
      const stale = deferred.findIndex(entry => !entry.id);
      if (stale < 0) { flow.fail(pull.id, 'Device render capacity exceeded'); return; }
      deferred.splice(stale, 1);
    }
    active = pull;
    cancelled = settled = false;
    try {
      deliver(pull.payload);
      // The host owns the deadline. Keep only the clock and live id, never
      // the render payload, input buffers or a timer. Synchronous replies skip this.
      if (active && !settled) deferred.push({ start: pull.start, length: pull.length, id: cancelled ? undefined : pull.id });
    } catch (error) {
      if (active && !settled && !cancelled) flow.fail(pull.id, 'Device render handler threw');
      throw error;
    } finally {
      active = undefined;
    }
  }

  function block(value: Record<string, unknown>): void {
    const matches = (entry: Interval) => entry.start === value.t0 && entry.length === value.frames;
    const immediate = active && matches(active);
    const index = immediate ? -1 : deferred.findIndex(matches);
    const entry = immediate ? active : deferred[index];
    if (!entry || (immediate && settled)) return violation('Unexpected or duplicate block');

    // Keep a cancelled interval's place until a late block arrives or capacity
    // needs the slot. If an old reply never comes, a deferred repeat at exactly
    // the same clock is indistinguishable and its first answer can be dropped.
    if (entry.id && !(immediate && cancelled)) {
      if (!decodePcm(value.pcm, entry.length)) return violation('Invalid device block');
      // Old guests reuse their buffers. Snapshot before returning and keep
      // the request live if the binding refused the handoff and refunded it.
      if (!flow.reply(entry.id, flowPayload(value))) return;
    }
    if (immediate) settled = true;
    else deferred.splice(index, 1);
  }

  function clear(): void { active = undefined; deferred.length = 0; }
  return { render, block, clear };
}

export function legacyChannel(flow: FlowHandle, options: LegacyDeviceOptions = {}): ChannelHandle {
  const id = flow.flowId;
  const peer = 'shell';
  const listeners = new Set<(event: ChannelEvent) => void>();
  let closed = false;
  const renders = renderQueue(flow, options, deliver);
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
        flow.onSignal((value) => {
          if (value && typeof value === 'object' && 'type' in value && value.type === 'render') return;
          deliver(value);
        });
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
