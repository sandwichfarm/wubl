import { editModule, findModule, type DevicePin, type DeviceRef } from '@wubl/engine';
import type { Hello, ParamSpec } from '@wubl/protocol';
import type { Store } from './state.svelte.ts';
import { samePin } from './module-kind.ts';
import { BUNDLED_DEVICE_PINS } from './generated/device-pins.ts';
import { BUNDLED_WASM_PINS } from './generated/wasm-devices.ts';

/** Choose one implementation of the same bundled instrument or effect. */
export function builtinPin(kind: string, projection: DevicePin['projection'] = 'iframe'): DevicePin | undefined {
  if (projection !== 'iframe' && projection !== 'wasm') return;
  const registry = projection === 'iframe' ? BUNDLED_DEVICE_PINS : BUNDLED_WASM_PINS;
  const hash = Object.hasOwn(registry, kind) && registry[kind];
  if (hash) return { protocol: 'flow', projection, hash };
}

function sameControls(before: readonly ParamSpec[], after: readonly ParamSpec[]): boolean {
  const controls = new Map(after.map(p => [p.id, p]));
  return controls.size === before.length && before.every(p => {
    const other = controls.get(p.id);
    return other && other.min === p.min && other.max === p.max && other.default === p.default
      && other.step === p.step && other.curve === p.curve && JSON.stringify(other.options) === JSON.stringify(p.options);
  });
}

function compatible(before: Hello | null, after: Hello, ref: DeviceRef, slot: number): boolean {
  if (after.role !== (slot === 0 ? 'instrument' : 'effect')) return false;
  if (!before) return Object.keys(ref.params).every(id => after.params.some(p => p.id === id));
  return before.sidechain === after.sidechain && sameControls(before.params, after.params)
    && sameControls(before.noteFx ?? [], after.noteFx ?? []);
}

const choices = new WeakMap<DeviceRef, symbol>();

/** Audition with the saved patch before touching the live slot. Concurrent edits invalidate this choice. */
export async function switchProjection(store: Store, id: string, projection: DevicePin['projection']): Promise<boolean> {
  const at = findModule(store.project, id);
  if (!at || store.liveRender || store.project.tracks[at.chain]?.frozen) return false;
  const { ref, slot } = at;
  const pin = builtinPin(ref.kind, projection);
  if (!pin || !builtinPin(ref.kind, 'wasm')) return false;
  const choice = Symbol();
  choices.set(ref, choice);
  if (samePin(ref.pin, pin)) return true;
  const current = () => {
    const now = findModule(store.project, id);
    return choices.get(ref) === choice && !store.liveRender && now?.ref === ref && now.chain === at.chain
      && now.slot === slot && !store.project.tracks[now.chain]?.frozen;
  };
  try {
    const source = await store.moduleBytes(ref.kind, pin);
    if (!source) throw new Error('module is unavailable');
    const trial = await store.studio.probeSource(source, { exercise: true, restore: ref });
    if (!trial.ok) throw new Error(trial.reason);
    if (!samePin(trial.pin, pin) || !compatible(store.hello(ref), trial.hello, ref, slot)) {
      throw new Error('module controls are incompatible');
    }
    if (!current()) return false;
    store.edit(p => editModule(p, id, d => ({ ...d, pin })), { label: `${trial.hello.name} · ${projection === 'wasm' ? 'WASM' : 'HTML'}` });
    return true;
  } catch (e) {
    if (current()) store.flash(`Kept the current module. ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}
