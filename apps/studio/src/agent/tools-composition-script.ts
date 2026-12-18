import { intIn, numIn, obj, str, ToolError, type AgentTool } from './args.ts';
import { BATCH_TOOLS, MAX_BATCH_OPERATIONS } from './tools-batch.ts';

type Operation = { tool: string; input: Record<string, unknown>; as?: string };
type Scope = ReadonlyMap<string, unknown>;

const LIMIT = 1024;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Only project edits and reads. In particular, scripts cannot start audio, change connections, run modules, or call other scripts. */
const ALLOWED: ReadonlyMap<string, readonly string[] | null> = new Map([
  ['read_clip', null], ['write_clip', null], ['write_pattern', null], ['transform_notes', null],
  ['get_timeline', null],
  ['clip', ['create', 'rename', 'length', 'quantise', 'legato', 'transpose']],
  ['timeline', ['place_clip', 'place_scene', 'move_region', 'trim_region', 'delete_region', 'add_marker', 'remove_marker']],
  ['automation', ['list', 'set_points', 'curve', 'clear']],
  ['tempo', ['list', 'add', 'move', 'set', 'ramp', 'remove']],
  ['meter', ['list', 'set', 'remove']],
]);

function record(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ToolError(`${what} must be an object`);
  return value as Record<string, unknown>;
}

function fields(value: Record<string, unknown>, allowed: readonly string[], what: string): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new ToolError(`unknown ${what} field "${key}"`);
}

function binding(value: unknown): string {
  if (typeof value !== 'string' || value.length > 64 || !IDENT.test(value)) throw new ToolError('a variable name must contain only letters, numbers and underscores, and start with a letter or underscore');
  return value;
}

function local(path: unknown, scope: Scope): unknown {
  const [name, ...keys] = str(path, '$var', 200).split('.');
  if (!scope.has(name!)) throw new ToolError(`unknown variable "${name}"`);
  let value = scope.get(name!);
  for (const key of keys) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) throw new ToolError(`variable "${String(path)}" has no field "${key}"`);
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function list(value: unknown, what: string, limit = LIMIT): unknown[] {
  if (!Array.isArray(value) || value.length > limit) throw new ToolError(`${what} must be an array of at most ${limit} items`);
  return value;
}

/** Expand a JSON program in memory with no host objects, IO, or evaluation of source code. */
export function compileCompositionScript(program: unknown): Operation[] {
  let budget = 60_000;
  function spend(depth: number, cost = 1): void {
    budget -= cost;
    if (depth > 24 || budget < 0) throw new ToolError('the composition script is too large');
  }

  function expand(value: unknown, scope: Scope, depth: number): unknown {
    spend(depth);
    const next = (item: unknown) => expand(item, scope, depth + 1);
    if (Array.isArray(value)) return list(value, 'array').map(next);
    if (typeof value === 'string') {
      spend(depth, Math.ceil(value.length / 16));
      return value;
    }
    if (value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value;
    const node = record(value, 'expression');
    const keys = Object.keys(node);
    const expr = keys.find((k) => k.startsWith('$'));
    if (!expr) {
      spend(depth, keys.length);
      return Object.fromEntries(Object.entries(node).map(([k, v]) => {
        spend(depth, Math.ceil(k.length / 16));
        return [k, next(v)];
      }));
    }
    fields(node, [expr], 'expression');
    const arg = node[expr];
    switch (expr) {
      case '$var': {
        // Charge the size of copied data again, including repeated uses of a large loop variable.
        return next(local(arg, scope));
      }
      case '$range': {
        const a = list(next(arg), '$range', 3);
        if (a.length < 2) throw new ToolError('$range takes [start, endExclusive, step?]');
        const start = intIn(a[0], -1e9, 1e9, 'range start');
        const end = intIn(a[1], -1e9, 1e9, 'range end');
        const step = intIn(a[2] ?? 1, -1e9, 1e9, 'range step');
        if (step === 0) throw new ToolError('range step cannot be zero');
        const length = Math.max(0, Math.ceil((end - start) / step));
        if (length > LIMIT) throw new ToolError(`range is limited to ${LIMIT} items`);
        spend(depth, length);
        return Array.from({ length }, (_, i) => start + i * step);
      }
      case '$map': {
        const m = record(arg, '$map');
        fields(m, ['var', 'in', 'value'], '$map');
        const name = binding(m.var);
        return list(next(m.in), '$map.in').map((item) => expand(m.value, new Map(scope).set(name, item), depth + 1));
      }
      case '$calc': {
        const a = list(arg, '$calc', 3);
        if (a.length !== 3) throw new ToolError('$calc takes [operator, left, right]');
        const left = numIn(next(a[1]), -1e12, 1e12, 'left operand');
        const right = numIn(next(a[2]), -1e12, 1e12, 'right operand');
        let result: number;
        switch (a[0]) {
          case '+': result = left + right; break;
          case '-': result = left - right; break;
          case '*': result = left * right; break;
          case '/': result = left / right; break;
          case '%': result = left % right; break;
          default: throw new ToolError('$calc operators are +, -, *, / and %');
        }
        return numIn(result, -1e12, 1e12, 'calculation result');
      }
      default: throw new ToolError(`unknown expression "${expr}"`);
    }
  }

  const operations: Operation[] = [];
  function steps(raw: unknown, scope: Scope, depth: number): void {
    for (const item of list(raw, 'script steps', MAX_BATCH_OPERATIONS)) {
      spend(depth);
      const step = record(item, 'step');
      if (Object.hasOwn(step, 'each')) {
        fields(step, ['each', 'in', 'do'], 'loop');
        const name = binding(step.each);
        for (const value of list(expand(step.in, scope, depth + 1), 'each.in')) {
          steps(step.do, new Map(scope).set(name, value), depth + 1);
        }
        continue;
      }
      fields(step, ['tool', 'input', 'as'], 'step');
      const tool = str(step.tool, 'tool', 80);
      const actions = ALLOWED.get(tool);
      if (actions === undefined) throw new ToolError(`${tool} is outside the composition sandbox`);
      const input = record(expand(step.input ?? {}, scope, depth + 1), 'tool input');
      if (actions && (typeof input.action !== 'string' || !actions.includes(input.action))) {
        throw new ToolError(`${tool} action must be one of ${actions.join(', ')}`);
      }
      if (operations.length >= MAX_BATCH_OPERATIONS) throw new ToolError(`a script can call at most ${MAX_BATCH_OPERATIONS} operations`);
      operations.push({ tool, input, ...(step.as === undefined ? {} : { as: binding(step.as) }) });
    }
  }
  steps(program, new Map(), 0);
  if (!operations.length) throw new ToolError('the composition script contains no operations');
  return operations;
}

export const COMPOSITION_SCRIPT_TOOLS: readonly AgentTool[] = [
  {
    name: 'composition_script',
    description: 'Program notes, clips, timeline regions, time signatures, tempo and automation in one atomic undo step. program is a JSON array of {tool,input,as?} calls or {each:"i",in:array,do:[steps]} loops. Inside any input: {"$var":"i"} reads a loop variable (including object fields, e.g. "i.pitch"), {"$range":[start,endExclusive,step?]} makes an array, {"$map":{"var":"i","in":array,"value":expression}} builds notes or points, and {"$calc":["+",left,right]} does arithmetic (+ - * / %). Use the same "$name.field" result references as batch_edit. Allowed tools: read_clip, write_clip, write_pattern, transform_notes, get_timeline, clip (create/rename/length/quantise/legato/transpose), timeline (place_clip/place_scene/move_region/trim_region/delete_region/add_marker/remove_marker), automation (list/set_points/curve/clear), tempo (list/add/move/set/ramp/remove), meter (list/set/remove). Maximum 200 calls after expansion. Dry_run checks and rolls back; quiet returns the call count. All output lands in regular editable studio data.',
    inputSchema: obj({
      program: { type: 'array', minItems: 1, maxItems: MAX_BATCH_OPERATIONS, items: { type: 'object' } },
      label: { type: 'string', maxLength: 80 },
      dry_run: { type: 'boolean' },
      quiet: { type: 'boolean' },
    }, ['program']),
    run(store, args) {
      const operations = compileCompositionScript(args.program);
      return BATCH_TOOLS[0]!.run(store, { ...args, operations, label: args.label ?? 'composition script' });
    },
  },
];
