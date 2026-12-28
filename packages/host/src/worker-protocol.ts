import type { ChainBlock, Stage } from './sink-worker-core.ts';
import type { RenderControl } from './device-flow.ts';
import { record, validInterval } from './device-payload.ts';

type DeviceMessage = { t: 'device'; channel: string; payload: unknown };

export type HostWorkerMessage =
  | RenderControl
  | DeviceMessage
  | { t: 'mixer'; port: MessagePort; transfer: boolean }
  | { t: 'chain'; id: number; stages: Stage[]; block: ChainBlock }
  | { t: 'result'; id: number; channel: string; payload: unknown; validated?: true }
  | { t: 'failure'; id: number; channel: string; error: string }
  | { t: 'retire'; channel: string }
  | { t: 'cancel'; track?: number }
  | { t: 'cancelJobs'; ids: number[] }
  | { t: 'confirmSlow'; id: number; stage: number }
  | { t: 'ping'; id: number }
  | { t: 'watch'; port: MessagePort };

export type WorkerHostMessage =
  | RenderControl
  | DeviceMessage
  | { t: 'done'; id: number; ms: (number | null)[]; error?: string; stage?: number; pcm?: Float32Array }
  | { t: 'slow'; id: number; stage: number }
  | { t: 'stalled'; id: number; stage: number; at: unknown }
  | { t: 'pull'; id: number; channel: string; payload: unknown }
  | { t: 'pong'; id: number };

const safeInteger = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);

/** Chained rendering also respects the engine's per-block size limit. */
export function validChainInterval(start: unknown, length: unknown): boolean {
  return typeof length === 'number' && length <= 8192 && validInterval(start, length);
}

function readPull(message: Record<string, unknown>): WorkerHostMessage | null {
  const { id, channel } = message;
  const payload = record(message.payload);
  if (!safeInteger(id) || typeof channel !== 'string' || !channel || payload?.type !== 'render'
      || !validChainInterval(payload.t0, payload.frames) || !Array.isArray(payload.events)
      || typeof payload.bpm !== 'number' || !Number.isFinite(payload.bpm) || payload.bpm <= 0
      || typeof payload.playing !== 'boolean') return null;
  return { t: 'pull', id, channel, payload };
}

function finiteTimingList(value: unknown): value is (number | null)[] {
  return Array.isArray(value) && value.every((sample) => sample === null || (typeof sample === 'number' && Number.isFinite(sample)));
}

/** Messages from the sink are private host traffic, but parse them before dispatch. */
export function readWorkerMessage(value: unknown): WorkerHostMessage | null {
  const message = record(value);
  if (!message) return null;
  switch (message.t) {
    case 'done': return readDone(message);
    case 'cancelOffline':
      return safeInteger(message.epoch) && message.epoch > 0
        ? { t: 'cancelOffline', epoch: message.epoch } : null;
    case 'callerTimed':
      return typeof message.channel === 'string' && message.channel
        ? { t: 'callerTimed', channel: message.channel } : null;
    case 'slow': return readSlow(message);
    case 'stalled': return readStalled(message);
    case 'device':
      return typeof message.channel === 'string' && message.channel && Object.hasOwn(message, 'payload')
        ? { t: 'device', channel: message.channel, payload: message.payload } : null;
    case 'pull': return readPull(message);
    case 'pong':
      return safeInteger(message.id) ? { t: 'pong', id: message.id } : null;
    default:
      return null;
  }
}

function readDone(message: Record<string, unknown>): WorkerHostMessage | null {
  if (!safeInteger(message.id) || !finiteTimingList(message.ms)) return null;
  if (message.stage !== undefined && (typeof message.stage !== 'number' || !Number.isInteger(message.stage))) return null;
  if (message.pcm !== undefined && !(message.pcm instanceof Float32Array)) return null;
  return {
    t: 'done', id: message.id, ms: message.ms,
    ...(message.error ? { error: String(message.error) } : {}),
    ...(typeof message.stage === 'number' ? { stage: message.stage } : {}),
    ...(message.pcm instanceof Float32Array ? { pcm: message.pcm } : {}),
  };
}

function readSlow(message: Record<string, unknown>): WorkerHostMessage | null {
  return safeInteger(message.id) && typeof message.stage === 'number' && Number.isInteger(message.stage)
    ? { t: 'slow', id: message.id, stage: message.stage } : null;
}

function readStalled(message: Record<string, unknown>): WorkerHostMessage | null {
  return safeInteger(message.id) && typeof message.stage === 'number' && Number.isInteger(message.stage)
    ? { t: 'stalled', id: message.id, stage: message.stage, at: message.at } : null;
}
