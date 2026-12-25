/** Wire values come from the bounded FLOW decoder. Local callers may also submit plain records. */
export function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

export function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256;
}

export function parameter(value: unknown): value is { id: string; value: number } {
  return record(value) && identifier(value.id) && finite(value.value);
}

export function parameterChanges(changes: unknown, limit: number): boolean {
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > limit) return false;
  const ids = new Set<string>();
  for (const change of changes) {
    if (!parameter(change) || ids.has(change.id)) return false;
    ids.add(change.id);
  }
  return true;
}

export function requireAudio(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new TypeError('Invalid wubl audio ' + reason);
}
