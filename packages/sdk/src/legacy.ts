import type { ChannelEvent, ChannelHandle, Subscription } from '@napplet/core';
import { flowPayload, type FlowValue } from '@wubl/protocol';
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

export function legacyChannel(flow: FlowHandle, options: LegacyDeviceOptions = {}): ChannelHandle {
  const id = flow.flowId;
  const peer = 'shell';
  const listeners = new Set<(event: ChannelEvent) => void>();
  let closed = false;
  let active: FlowPull | undefined;
  flow.onClosed(() => { closed = true; active = undefined; listeners.clear(); });
  flow.onCancel(({ pullId }) => { if (active?.id === pullId) active = undefined; });

  function deliver(payload: FlowValue): void {
    const event = { channelId: id, sender: peer, payload };
    for (const listener of listeners) listener(event);
  }

  // Older device contracts require one synchronous block. Only the current
  // callback can answer its pull, including on seeks that repeat an interval.
  function render(pull: FlowPull): void {
    if (!isRenderPull(pull)) { flow.fail(pull.id, 'Invalid render interval'); return; }
    active = pull;
    try {
      deliver(pull.payload);
    } finally {
      if (active) {
        active = undefined;
        flow.fail(pull.id, 'Device returned no block');
      }
    }
  }

  function emit(message?: unknown): void {
    if (closed) return;
    const value = flowPayload(message);
    if (value !== null && typeof value === 'object' && 'type' in value) {
      if (value.type === 'hello') {
        if (flow.signal({ ...value, transport: 'legacy' })) options.onLegacyHello?.();
        return;
      }
      if (value.type === 'block') {
        if (!active || active.start !== value.t0 || active.length !== value.frames) {
          options.onViolation?.('Unexpected or duplicate block');
          return;
        }
        // Older renderers reuse their output buffers. Snapshot before returning.
        if (flow.reply(active.id, value)) active = undefined;
        return;
      }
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
        flow.onPull(render);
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
