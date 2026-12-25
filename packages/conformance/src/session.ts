import {
  WUBL_FLOW, checkHello, decodePcm, encodePcm, flowPayload, negotiateEncoding,
  type DeviceToShell, type Encoding, type Render, type ShellToDevice,
} from '@wubl/protocol';
import { isRenderPull } from '@wubl/sdk';
import type { OpenGuest } from './guest.ts';

export interface Session {
  readonly out: DeviceToShell[];
  readonly deliver: (msg: unknown) => void;
}

type Post = Parameters<OpenGuest>[1];
type Pull = { id: string; start: number; length: number };

// Keep malformed messages for the suite's own field-by-field diagnostics.
function deviceMessage(value: unknown): DeviceToShell | undefined {
  if (!value || typeof value !== 'object' || !('type' in value)) return;
  return value as DeviceToShell;
}

function renderPayload(message: Render, encoding: Encoding) {
  if (encoding === 'f32') return flowPayload(message);
  const encode = (data: Render['input']) => data instanceof Float32Array ? encodePcm(data, encoding) : data;
  return flowPayload({ ...message, input: encode(message.input), sidechain: encode(message.sidechain) });
}

// structuredClone also accepts transfers unrelated to its value. FLOW does
// not grant ownership of those buffers, even if a module lists them by mistake.
function snapshot(value: DeviceToShell, transfer?: readonly ArrayBuffer[]): DeviceToShell {
  if (!transfer?.length) return structuredClone(value);
  const missing = new Set<object>(transfer);
  const seen = new Set<object>();
  function visit(item: unknown) {
    if (!item || typeof item !== 'object' || seen.has(item)) return;
    seen.add(item);
    if (ArrayBuffer.isView(item)) missing.delete(item.buffer);
    else if (!missing.delete(item)) Object.values(item).forEach(visit);
  }
  visit(value);
  if (missing.size) throw new TypeError('transfer not contained in the FLOW payload');
  return structuredClone(value, { transfer: [...transfer] });
}

function result(payload: DeviceToShell, pull: Pull, encoding: Encoding): DeviceToShell | string {
  if (payload.type !== 'block') return 'a pull must return a block';
  if (payload.t0 !== pull.start || payload.frames !== pull.length) {
    return `block t0/frames ${payload.t0}/${payload.frames}, wanted ${pull.start}/${pull.length}`;
  }
  if (encoding === 'f32') return payload;
  const pcm = typeof payload.pcm === 'string' && decodePcm(payload.pcm, pull.length);
  return pcm ? { ...payload, pcm } : 'expected an i16b64 stereo block';
}

let nextFlow = 0;

/** Synchronous shell endpoint. A render owns one id until its first matching result. */
export function openFlow(open: OpenGuest, cloneIntoFrame: typeof structuredClone): Session {
  const flowId = `wubl-conformance-${++nextFlow}`;
  const out: DeviceToShell[] = [];
  let encoding: Encoding = 'f32';
  let pending: Pull | undefined;
  let nextPull = 0;
  let closed = false;
  let failure: string | undefined;
  function refused(detail: string): false {
    failure ??= detail;
    return false;
  }
  const post: Post = (message, transfer) => {
    if (message.flowId !== flowId) return refused('reply from a different flow');
    if (closed) return refused('message after flow close');
    if (message.type === 'flow.close') {
      closed = true;
      return true;
    }
    if ('error' in message) return refused(`pull failed: ${message.error}`);
    const data = deviceMessage(message.payload);
    if (!data) return refused('expected a device message');
    let payload = data;
    if (message.type === 'flow.signal') {
      if (payload.type === 'block') return refused('a block cannot be sent as a signal');
    } else {
      if (!pending || message.id !== pending.id) return refused('unknown or repeated pull result');
      const block = result(payload, pending, encoding);
      if (typeof block === 'string') return refused(block);
      payload = block;
    }
    // Refuse unknown work before moving any buffer. Snapshot accepted payloads
    // immediately in this realm so the device can safely reuse its scratch space.
    out.push(snapshot(payload, transfer));
    if (message.type === 'flow.pull.result') pending = undefined;
    return true;
  };
  const receive = open(cloneIntoFrame({ type: 'flow.opened', flowId, ...WUBL_FLOW }), post, refused);

  function deliver(raw: unknown) {
    if (closed) throw new Error('device closed the flow');
    const message = raw as ShellToDevice;
    if (message.type === 'configure') {
      const hello = checkHello(out[0]);
      const selected = typeof hello === 'string' ? null : negotiateEncoding(hello.encodings);
      if (!selected) throw new Error('device did not declare a supported encoding in a valid hello');
      encoding = selected;
    }
    if (message.type === 'render') {
      const payload = renderPayload(message, encoding);
      const pull = { id: String(++nextPull), start: message.t0, length: message.frames, payload };
      if (!isRenderPull(pull)) throw new RangeError('invalid render interval');
      pending = pull;
      try {
        receive(cloneIntoFrame({ type: 'flow.pull', flowId, ...pull }));
      } finally {
        pending = undefined;
      }
    } else {
      const payload = flowPayload(message.type === 'configure' ? { ...message, encoding } : message);
      receive(cloneIntoFrame({ type: 'flow.signal', flowId, payload }));
    }
    if (failure) throw new Error(failure);
  }
  return { out, deliver };
}
