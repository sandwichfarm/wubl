/** Host clock and format for the wubl 0.6 device protocol. */
export const WUBL_FLOW = { format: 'wubl.device', ticksPerSecond: 48000, capacity: 256 } as const;

type NumericView = ArrayBufferView & { readonly length: number; readonly BYTES_PER_ELEMENT: number };
export type FlowValue = number | string | boolean | null | ArrayBuffer | NumericView
  | readonly FlowValue[] | Readonly<{ [key: string]: FlowValue }>;

// A render with an empty event list visits just two containers. Keep those
// references inline and allocate an alias map only for larger graphs.
// A null result marks a container still being visited, so a repeat is a cycle.
type Seen = {
  root: object;
  first: object | undefined;
  firstResult: FlowValue;
  rest: Map<object, FlowValue> | undefined;
};

function arrayFields(source: readonly unknown[], seen: Seen): FlowValue {
  let copy: unknown[] | undefined;
  for (let i = 0; i < source.length; i++) {
    const next = visit(source[i], seen);
    if (next !== source[i]) (copy ??= source.slice())[i] = next;
  }
  return (copy ?? source) as FlowValue;
}

function objectFields(source: Record<string, unknown>, seen: Seen): FlowValue {
  const proto = Object.getPrototypeOf(source);
  if (proto !== null && proto !== Object.prototype) throw new TypeError('Expected a device payload record');
  let copy: Record<string, unknown> | undefined;
  for (const key in source) {
    if (!Object.hasOwn(source, key)) continue;
    const field = source[key];
    if (field === undefined) {
      copy ??= { ...source };
      delete copy[key];
    } else {
      const next = visit(field, seen);
      if (next !== field) (copy ??= { ...source })[key] = next;
    }
  }
  return (copy ?? source) as FlowValue;
}

function fields(value: object, seen: Seen): FlowValue {
  return Array.isArray(value) ? arrayFields(value, seen) : objectFields(value as Record<string, unknown>, seen);
}

function visit(value: unknown, seen?: Seen): FlowValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return value as FlowValue;
  if (value instanceof ArrayBuffer) return value;
  if (ArrayBuffer.isView(value) && 'BYTES_PER_ELEMENT' in value) return value as NumericView;
  if (typeof value !== 'object') throw new TypeError('Expected a device payload value');
  if (!seen) return fields(value, { root: value, first: undefined, firstResult: null, rest: undefined });
  const prior = value === seen.first ? seen.firstResult : seen.rest?.get(value);
  if (value === seen.root || prior === null) throw new TypeError('Cyclic device payload');
  if (prior !== undefined) return prior;
  if (!seen.first) {
    seen.first = value;
    seen.firstResult = fields(value, seen);
    return seen.firstResult;
  }
  const rest = seen.rest ??= new Map();
  rest.set(value, null);
  const result = fields(value, seen);
  rest.set(value, result);
  return result;
}

/** Omit absent optional object fields. Copy only changed paths, preserving
 * aliases and typed views. The Web binding validates and snapshots the result. */
export function flowPayload(message: unknown): FlowValue {
  return visit(message);
}
