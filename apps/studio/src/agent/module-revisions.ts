import type { DeviceRef } from '@wubl/engine';
import type { Hello, ParamSpec } from '@wubl/protocol';
import { compareModules } from '../bench/compare.ts';
import { pinOf } from '../audio/module-source.ts';
import { loadLocalModule, parseLocalKind } from '../modules.ts';
import { samePin } from '../module-kind.ts';
import type { Store } from '../state.svelte.ts';
import { bool, oneOf, opt, str, ToolError } from './args.ts';
import { authorModule, draftSource, editableSource, FORMAT, type Target } from './module-authoring.ts';
import { chainLabel, moduleIn } from './routing.ts';

/** Apply exact, once-only replacements in order. */
function applyEdits(code: string, edits: unknown): string {
  if (!Array.isArray(edits) || !edits.length || edits.length > 64) throw new ToolError('edits must be a list of 1–64 { old_text, new_text }');
  let out = code;
  edits.forEach((e: Record<string, unknown>, i) => {
    const o = typeof e?.old_text === 'string' ? e.old_text : null, n = typeof e?.new_text === 'string' ? e.new_text : null;
    if (!o || n === null) throw new ToolError(`edit ${i + 1}: needs old_text (non-empty) and new_text`);
    if (out.length + n.length - o.length > 1024 * 1024) throw new ToolError('Edited document exceeds 1 MiB.');
    const count = out.split(o).length - 1;
    if (count !== 1) throw new ToolError(`edit ${i + 1}: old_text occurs ${count} times in the source${i ? ' (after the edits before it)' : ''}; it must occur exactly once: ${count ? 'include more surrounding text' : 'read it again with get_module_source'}`);
    const at = out.indexOf(o);
    out = out.slice(0, at) + n + out.slice(at + o.length);
  });
  return out;
}

function confirmChange(message: string) {
  // A connected agent cannot confirm its own request by setting a tool argument.
  if (!window.confirm?.(message)) throw new ToolError('Cancelled. The original module is unchanged.');
}

async function confirmFork(t: Target, draft: ReturnType<typeof authorModule>, signal?: AbortSignal) {
  const { address, hash } = await draftSource(draft);
  if (hash === t.src.hash || await loadLocalModule(address)) throw new ToolError('This document already exists. Edit the HTML to make a distinct fork.');
  signal?.throwIfAborted();
  confirmChange(`Save a separate local FLOW fork?\n\nOriginal · ${t.src.hash}\nFork · ${hash}\n\nThis runs the new HTML in quarantine. The original stays on every track. Nothing will be published.`);
}

function revisionOptions(t: Target, a: Record<string, unknown>, format: 'flow' | 'javascript', local: boolean) {
  const fork = opt(a.fork, v => bool(v, 'fork')) ?? false;
  const onlyHere = opt(a.only_here, v => bool(v, 'only_here')) ?? false;
  const target = a.format === undefined ? format : oneOf(a.format, FORMAT.enum, 'format');
  if (fork && a.only_here !== undefined) throw new ToolError('fork leaves every instance unchanged. Leave out only_here.');
  if (onlyHere && !t.ref) throw new ToolError('only_here needs track and chain');
  if (format === 'flow' && target !== format) throw new ToolError('FLOW documents must keep their restricted format.');
  if ((!local || target !== format) && (!fork || target !== 'flow')) throw new ToolError('Use fork true and format flow to keep a separate local copy.');
  if (target !== format && a.code === undefined) throw new ToolError('A FLOW port needs the complete rewritten HTML in code.');
  return { fork, onlyHere, target };
}

export async function makeRevision(t: Target, a: Record<string, unknown>, version: number | null, signal?: AbortSignal) {
  const { code, format, local } = await editableSource(t);
  const { fork, onlyHere, target } = revisionOptions(t, a, format, local);
  if (a.edits !== undefined && a.code !== undefined) throw new ToolError('give either edits or code, not both');
  if (a.edits === undefined && a.code === undefined && !fork) throw new ToolError('give either edits or code');
  const next = a.code !== undefined ? a.code : a.edits !== undefined ? applyEdits(code, a.edits) : code;
  if (next === code && (!fork || target === 'flow')) throw new ToolError('the edits change nothing');
  const title = t.src.title;
  const name = opt(a.name, v => str(v, 'name', 24).trim()) ?? (fork ? `${title.slice(0, 19)} FORK` : title);
  const note = opt(a.note, v => str(v, 'note', 200));
  const draft = authorModule(name, next, target);
  if (fork && target === 'flow') await confirmFork(t, draft, signal);
  const origin = fork ? { note: note ?? `forked from ${title}${version ? ' v' + version : ''}` } : { parent: t.kind, note };
  return { ...draft, code, note, origin, onlyHere, fork };
}

function preserves(previous: readonly ParamSpec[], next: readonly ParamSpec[]) {
  return previous.every(p => {
    const n = next.find(s => s.id === p.id);
    return n && p.min === n.min && p.max === n.max && p.default === n.default && p.step === n.step &&
      (p.curve ?? 'lin') === (n.curve ?? 'lin') && JSON.stringify(p.options) === JSON.stringify(n.options);
  });
}

function checkControls(ref: DeviceRef, before: Hello, after: Hello) {
  const compatible = before.role === after.role && (!before.sidechain || after.sidechain) &&
    (!before.samples || after.samples) && preserves(before.params, after.params) &&
    preserves(before.noteFx ?? [], after.noteFx ?? []);
  if (!compatible) throw new ToolError('Keep the role, parameter ranges, note effects, sample and sidechain support before switching.');
  for (const [id, value] of Object.entries(ref.params)) {
    const spec = after.params.find(p => p.id === id);
    if (!spec || !Number.isFinite(value) || value < spec.min || value > spec.max) throw new ToolError(`The fork cannot preserve the current value of ${id}.`);
  }
}

function runningOriginal(store: Store, t: Target, ref: DeviceRef) {
  const live = store.studio.deviceInfo(ref.id);
  if (live?.kind !== t.kind || !live.hello || live.status === 'stopped' || !samePin(live.pin, pinOf(t.src))) {
    throw new ToolError('The verified original module must be running.');
  }
  if (t.position?.track !== live.track || t.position.slot !== live.slot || moduleIn(store.project, live.track, live.slot) !== ref) {
    throw new ToolError('Slot changed. Check the selection again.');
  }
  return { track: live.track, slot: live.slot, hello: live.hello };
}

// Only this module can mark a result. JSON from an agent or a guest cannot carry that identity.
const confirmedSwitches = new WeakSet<object>();

export function consumeSwitchApproval(result: unknown) {
  return result !== null && typeof result === 'object' && confirmedSwitches.delete(result);
}

/** Recheck both implementations on the same input before the musician switches one slot. */
export async function adoptFork(store: Store, t: Target, a: Record<string, unknown>, signal?: AbortSignal) {
  const { ref } = t;
  if (!ref || Object.keys(a).some(k => !['track', 'chain', 'adopt_fork'].includes(k))) {
    throw new ToolError('Use only track, chain and adopt_fork to switch a single slot.');
  }
  if (ref.state != null) throw new ToolError('This slot has saved processor state. A compatible state migration is required.');
  await editableSource(t);
  const kind = str(a.adopt_fork, 'adopt_fork', 128);
  const pin = parseLocalKind(kind);
  if (kind === t.kind || pin?.protocol !== 'flow' || pin.projection !== 'iframe') throw new ToolError('Select a different local FLOW HTML fork.');
  const src = await store.moduleBytes(kind, pin);
  if (!src) throw new ToolError('The selected fork is missing.');
  if (!samePin(pinOf(src), pin)) throw new ToolError('The selected fork has different bytes.');
  await editableSource({ kind, src });
  const result = await store.studio.probeSource(src, { exercise: true, restore: ref });
  if (!result.ok) throw new ToolError(result.reason);
  if (!samePin(result.pin, pin)) throw new ToolError('The selected fork changed during verification.');
  const before = runningOriginal(store, t, ref);
  checkControls(ref, before.hello, result.hello);
  const comparison = await compareModules(
    () => store.studio.benchDriver(t.src), () => store.studio.benchDriver(src), ['Original', 'Fork'],
    { paramsA: ref.params, paramsB: ref.params },
  );
  const current = runningOriginal(store, t, ref);
  if (store.liveRender || store.project.tracks[current.track]?.frozen) {
    throw new ToolError('Slot changed or is unavailable. Check the selection again.');
  }
  signal?.throwIfAborted();
  confirmChange(`Switch ${chainLabel(current.track)}, slot ${current.slot}, to this FLOW fork?\n\nOriginal · ${t.src.hash}\nFork · ${pin.hash}\n\n${comparison.verdict}\n\nOther slots and the original stay available. Undo restores this slot.`);
  const swap = store.swapModule(t.kind, kind, result.hello.params, ref.id);
  const outcome = Object.freeze({ ok: true, module: kind, previous: t.kind, swapped: swap.swapped, comparison: comparison.verdict });
  if (swap.swapped === 1) confirmedSwitches.add(outcome);
  return outcome;
}
