/**
 * Batch editing: many tool calls in one, as one undo step with one label, all or nothing. An operation can use
 * what an earlier one returned ("$bass.chain", "$2.track"). set_params sets many params of one module at once.
 */
import type { Store } from '../state.svelte.ts';
import { MAX_CHAIN, intIn, numIn, obj, ToolError, type AgentTool } from './args.ts';
import { dryRunner } from './dry-run.ts';
import { checkLiveAction } from './live-tools.ts';
import { instanceHello } from './module-authoring.ts';
import { CHAIN_ARG, chain0, moduleIn } from './routing.ts';

/** Tools a batch may not hold: ones that run unshipped code (the musician's yes), move history, or swap the project. */
const NOT_IN_BATCH = new Set(['batch_edit', 'composition_script', 'suggest_musical_memory', 'history', 'project', 'projects', 'create_module', 'load_module', 'variant', 'listen_live', 'render_preview', 'compare_audio', 'record']);
export const MAX_BATCH_OPERATIONS = 200;

/** Read `path` ("chain", "notes.3.pitch") out of a result. */
function pick(v: unknown, path: readonly string[]): unknown {
  let x = v;
  for (const k of path) {
    if (x === null || typeof x !== 'object' || !Object.hasOwn(x, k)) return undefined;
    x = (x as Record<string, unknown>)[k];
  }
  return x;
}

/** Replace "$name.path" and "$3.path" strings in an operation's input with earlier results. A whole-string ref keeps its type. */
export function resolveRefs(input: unknown, results: ReadonlyMap<string, unknown>): unknown {
  if (typeof input === 'string') {
    const whole = /^\$([A-Za-z0-9_]+)((?:\.[A-Za-z0-9_]+)*)$/.exec(input);
    if (whole) {
      if (!results.has(whole[1]!)) throw new ToolError(`"${input}": no earlier operation is called ${whole[1]}`);
      const v = pick(results.get(whole[1]!), whole[2]!.split('.').filter(Boolean));
      if (v === undefined) throw new ToolError(`"${input}": that operation's result has no ${whole[2]!.slice(1) || 'value'}`);
      return v;
    }
    return input.replace(/\$\{([A-Za-z0-9_]+)((?:\.[A-Za-z0-9_]+)*)\}/g, (_m, name: string, path: string) => String(pick(results.get(name), path.split('.').filter(Boolean)) ?? ''));
  }
  if (Array.isArray(input)) return input.map((x) => resolveRefs(x, results));
  if (input && typeof input === 'object') return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, resolveRefs(v, results)]));
  return input;
}

/** Drop what an agent rarely needs back from a batch: long note lists and nested echoes. */
function brief(r: unknown): unknown {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return r;
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Array.isArray(v) && v.length > 16 ? `${v.length} items` : v]));
}

function operation(tools: readonly AgentTool[], raw: unknown, i: number) {
  const op = raw as { tool?: unknown; input?: unknown; as?: unknown };
  const where = `operation ${i + 1}${typeof op?.tool === 'string' ? ` (${op.tool})` : ''}`;
  if (!op || typeof op !== 'object' || typeof op.tool !== 'string') throw new ToolError(`${where}: needs { tool, input }`);
  if (NOT_IN_BATCH.has(op.tool)) throw new ToolError(`${where}: ${op.tool} can't go in a batch; call it on its own`);
  const tool = tools.find((t) => t.name === op.tool);
  if (!tool) throw new ToolError(`${where}: no tool "${op.tool}"`);
  if (op.input !== undefined && (typeof op.input !== 'object' || op.input === null || Array.isArray(op.input))) throw new ToolError(`${where}: input must be an object`);
  return { op, where, tool };
}

export const BATCH_TOOLS: readonly AgentTool[] = [
  {
    name: 'batch_edit',
    description: 'Run many tool calls as one: one undo step with your `label`, all or nothing (if any operation fails, none of them happened and the error says which). Each operation is { tool, input, as? }: any tool except batch_edit, composition_script, suggest_musical_memory, history, project(s), create_module, load_module, variant, listen_live, render_preview, compare_audio and record. An input string "$name.field" (or "$3.field", operations counted from 1) is replaced by that field of an earlier operation\'s result, keeping its type; "${name.field}" works inside longer text. dry_run: true checks edits on a private copy and returns the results. Freeze and flatten are checked without rendering (checked_only). Actions that affect playback, storage or external services are refused. quiet: true answers only ok and the count. Use it to build a track (module, params, name, mix, sends, clip) or apply a set of related edits in one call.',
    inputSchema: obj({
      label: { type: 'string', maxLength: 80 },
      operations: { type: 'array', minItems: 1, maxItems: MAX_BATCH_OPERATIONS, items: obj({ tool: { type: 'string' }, input: { type: 'object' }, as: { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_]*$' } }, ['tool']) },
      dry_run: { type: 'boolean' }, quiet: { type: 'boolean' },
    }, ['operations']),
    async run(store, a, signal) {
      // Imported here: tools.ts imports this file.
      const { TOOLS } = await import('./tools.ts');
      if (!Array.isArray(a.operations) || !a.operations.length || a.operations.length > MAX_BATCH_OPERATIONS) throw new ToolError(`operations must be a list of 1 to ${MAX_BATCH_OPERATIONS}`);
      const label = typeof a.label === 'string' && a.label.trim() ? a.label.trim().slice(0, 80) : `batch of ${a.operations.length}`;
      const check = a.dry_run === true ? dryRunner(store) : null;
      if (!check) store.labelStep(label);
      const results = new Map<string, unknown>();
      const out: unknown[] = [];
      const ops = a.operations as unknown[];
      for (const [i, raw] of ops.entries()) {
        const { op, where, tool } = operation(TOOLS, raw, i);
        let result: unknown;
        try {
          const input = resolveRefs(op.input ?? {}, results) as Record<string, unknown>;
          if (!check) checkLiveAction(store, tool.name, input);
          result = await (check ? check(tool, input) : tool.run(store, input, signal));
        } catch (e) {
          throw new ToolError(`${where} failed, so nothing in the batch was changed: ${e instanceof Error ? e.message : String(e)}`);
        }
        if (result && typeof result === 'object' && (result as { ok?: unknown }).ok === false) {
          throw new ToolError(`${where} failed, so nothing in the batch was changed: ${(result as { reason?: string }).reason ?? JSON.stringify(result)}`);
        }
        results.set(String(i + 1), result);
        if (typeof op.as === 'string') results.set(op.as, result);
        out.push(brief(result));
      }
      const answer = a.quiet === true
        ? { ok: true, label, operations: out.length }
        : { ok: true, label, operations: out.length, results: out };
      return check ? { ...answer, dry_run: true, note: 'checked on a copy: nothing changed' } : answer;
    },
  },
  {
    name: 'set_params',
    description: 'Set several parameters of one module at once, in their own units (clamped to range): values is { param id: value }. track is a track from 1, a return "A".."H" or "master"; chain 0 is the instrument, 1–8 the effects. Unknown ids fail the whole call (nothing is set) and list the ids the module has. Answers with the values as set.',
    inputSchema: obj({ track: CHAIN_ARG, chain: { type: 'integer', minimum: 0, maximum: MAX_CHAIN }, values: { type: 'object', additionalProperties: { type: 'number' } } }, ['track', 'chain', 'values']),
    run(store: Store, a) {
      const ref = moduleIn(store.project, chain0(a.track), intIn(a.chain, 0, MAX_CHAIN, 'chain'));
      const h = instanceHello(store, ref);
      if (!h) throw new ToolError('the module has not started yet: try again in a moment');
      if (!a.values || typeof a.values !== 'object' || Array.isArray(a.values)) throw new ToolError('values must be { param id: number }');
      const entries = Object.entries(a.values as Record<string, unknown>);
      if (!entries.length) throw new ToolError('values is empty');
      const unknown = entries.filter(([k]) => !h.params.some((p) => p.id === k)).map(([k]) => k);
      if (unknown.length) throw new ToolError(`no param ${unknown.map((k) => `"${k}"`).join(', ')}; it has ${h.params.map((p) => p.id).join(', ')}`);
      const set: Record<string, number> = {};
      for (const [k, raw] of entries) {
        const spec = h.params.find((p) => p.id === k)!;
        const v = Math.min(spec.max, Math.max(spec.min, numIn(raw, -1e9, 1e9, k)));
        store.setParam(ref.id, spec.id, spec.options || spec.step === 1 ? Math.round(v) : v);
      }
      const now = store.findDevice(ref.id)?.ref ?? ref;
      for (const [k] of entries) set[k] = store.paramValue(now, h.params.find((p) => p.id === k)!) as number;
      return { ok: true, module: ref.kind, values: set };
    },
  },
];
