/** Equality of the ordered project JSON. Unchanged immutable clips, samples and
 * module state need no traversal or temporary serialization during a guard or merge. */
export function sameProjectData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (direct(a) && direct(b)) {
    if (Array.isArray(a) && Array.isArray(b)) return sameArray(a, b);
    if (plain(a) && plain(b)) {
      const left = keys(a), right = keys(b);
      if (left && right) {
        return left.length === right.length && left.every((k, i) => k === right[i] && sameProjectData(a[k], b[k]));
      }
    }
  }
  return serialized(a, b);
}

const serialized = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const omitted = (v: unknown) => v === undefined || typeof v === 'function' || typeof v === 'symbol';

// A toJSON hook receives its actual property name or array index. Let the
// native serializer invoke it from the containing object, never as the root.
function direct(v: unknown): boolean {
  if (typeof v === 'bigint') return false;
  return v === null || (typeof v !== 'object' && typeof v !== 'function') || !('toJSON' in v);
}

function plain(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function keys(v: Record<string, unknown>): string[] | undefined {
  const result = [];
  for (const k of Object.keys(v)) {
    const value = v[k];
    if (!direct(value)) return;
    if (!omitted(value)) result.push(k);
  }
  return result;
}

function sameArray(a: unknown[], b: unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x === y) continue;
    if (!direct(x) || !direct(y)) return serialized(a, b);
    if (!sameProjectData(omitted(x) ? null : x, omitted(y) ? null : y)) return false;
  }
  return true;
}
