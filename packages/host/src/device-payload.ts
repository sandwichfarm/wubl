import { ownedBuffer } from './pcm.ts';

export const record = (value: unknown) =>
  value !== null && typeof value === 'object' ? value as Record<string, unknown> : null;

export interface Interval { t0: number; frames: number }

export function validInterval(start: unknown, length: unknown): boolean {
  return typeof start === 'number' && typeof length === 'number' && start >= 0 && length > 0
    && Number.isSafeInteger(start) && Number.isSafeInteger(length) && Number.isSafeInteger(start + length);
}

/** A malformed render must never become an unclocked signal. */
export function renderInterval(payload: unknown): Interval | null {
  const request = record(payload);
  if (request?.type !== 'render') return null;
  const { t0, frames } = request;
  if (typeof t0 !== 'number' || typeof frames !== 'number' || !validInterval(t0, frames)) throw new RangeError('invalid render interval');
  return { t0, frames };
}

function shares(value: unknown, buffer: ArrayBuffer): boolean {
  if (!value || typeof value !== 'object') return false;
  if (ArrayBuffer.isView(value)) return value.buffer === buffer;
  if (value instanceof ArrayBuffer) return value === buffer;
  if (Array.isArray(value)) return value.some(item => shares(item, buffer));
  return Object.values(value).some(item => shares(item, buffer));
}

/** The caller relinquishes only input. A sidechain or event sharing that storage remains borrowed. */
export function handOff(payload: unknown): ArrayBuffer | undefined {
  const render = record(payload);
  if (render?.type !== 'render') return;
  const buffer = ownedBuffer(render.input);
  if (!buffer) return;
  for (const key in render) if (key !== 'input' && shares(render[key], buffer)) return;
  return buffer;
}
