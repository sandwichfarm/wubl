import type { ChainBlock, Stage } from './sink-worker-core.ts';

export type HostWorkerMessage =
  | { t: 'attach'; sink: number; port: MessagePort }
  | { t: 'mixer'; port: MessagePort; transfer: boolean }
  | { t: 'send'; sink: number; message: unknown }
  | { t: 'chain'; id: number; stages: Stage[]; block: ChainBlock }
  | { t: 'retire'; sink: number; channel: string }
  | { t: 'cancel'; track?: number }
  | { t: 'cancelJobs'; ids: number[] }
  | { t: 'confirmSlow'; id: number; stage: number }
  | { t: 'ping'; id: number }
  | { t: 'watch'; port: MessagePort };

export type WorkerHostMessage =
  | { t: 'done'; id: number; ms: (number | null)[]; error?: string; stage?: number; pcm?: Float32Array }
  | { t: 'slow'; id: number; stage: number }
  | { t: 'stalled'; id: number; stage: number; at: unknown }
  | { t: 'sink'; sink: number; message: unknown }
  | { t: 'sinkError'; sink: number; reason: string }
  | { t: 'pong'; id: number };

export const readEnvelope = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' ? value as Record<string, unknown> : null;
const safeInteger = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);

function finiteTimingList(value: unknown): value is (number | null)[] {
  return Array.isArray(value) && value.every((sample) => sample === null || (typeof sample === 'number' && Number.isFinite(sample)));
}

/** Messages from the sink are private host traffic, but parse them before dispatch. */
export function readWorkerMessage(value: unknown): WorkerHostMessage | null {
  const message = readEnvelope(value);
  if (!message) return null;
  switch (message.t) {
    case 'done': return readDone(message);
    case 'slow': return readSlow(message);
    case 'stalled': return readStalled(message);
    case 'sink': return safeInteger(message.sink) ? { t: 'sink', sink: message.sink, message: message.message } : null;
    case 'sinkError':
      return safeInteger(message.sink) ? { t: 'sinkError', sink:message.sink, reason:String(message.reason) } : null;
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
