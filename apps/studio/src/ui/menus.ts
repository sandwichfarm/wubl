/**
 * Menus and drop targets several views share: a track (GROOVE, TIMELINE, MIX headers) and a module (chain cards,
 * mixer chain buttons, browser rows dropped on a track).
 */
import { chainCapacity, MAX_TRACKS, TRACK_COLORS, type DeviceRef } from '@wubl/engine';
import { formatParam, unitFromParam, paramFromUnit, type ParamSpec } from '@wubl/protocol';
import type { Store } from '../state.svelte.ts';
import { duplicateHint } from '../track-projection.ts';
import { builtinPin } from '../builtin-projection.ts';
import { dropEl, SEP, type DropTarget, type MenuEntry } from './gesture.ts';

export function trackMenu(store: Store, i: number, rename?: () => void): MenuEntry[] {
  const t = store.project.tracks[i]!;
  const tv = store.tracks[i];
  const ed = t.editor;
  const canAdd = store.project.tracks.length < MAX_TRACKS;
  return [
    ...(rename ? [{ label: 'Rename', hint: 'dbl-click', run: rename }] : []),
    { label: 'Colour', row: TRACK_COLORS.map((c) => ({ label: c, color: c, title: `colour ${c}`, on: t.color === c, run: () => store.setTrackColor(i, c) })) },
    { label: 'Duplicate track', hint: duplicateHint(store, i), run: () => store.duplicateTrack(i) },
    SEP,
    { label: t.mute ? 'Unmute' : 'Mute', hint: '⇧M', on: t.mute, run: () => store.editTrack(i, (x) => ({ ...x, mute: !x.mute })) },
    { label: t.solo ? 'Unsolo' : 'Solo', hint: '⇧S', on: t.solo, run: () => store.editTrack(i, (x) => ({ ...x, solo: !x.solo })) },
    { label: 'Editor', row: ([['AUTO', undefined], ['ROLL', 'roll'], ['STEPS', 'steps'], ['TRK', 'tracker']] as const).map(([l, v]) => ({ label: l, on: ed === v, run: () => store.setTrackEditor(i, v) })) },
    ...(tv?.source === 'session' ? [{ label: 'Back to the timeline', live: true, run: () => store.backToTimeline(i) }] : []),
    { label: 'Stop its clip', live: true, run: () => store.stopTrack(i) },
    { label: store.armed === i ? 'Disarm recording' : 'Arm for recording', hint: '⇧R', on: store.armed === i, live: true, run: () => store.toggleArm(i) },
    { label: 'Bounce to audio…', hint: '⌘B', live: true, run: () => store.openBounce(i, store.scene) },
    ...automationMenu(store, i),
    SEP,
    ...(t.group
      ? [{ label: 'Ungroup', run: () => store.ungroup(i) }]
      : [{ label: 'Put in new group', run: canAdd ? () => store.groupTracks([i]) : undefined }]),
    ...(t.group ? [] : [t.frozen
      ? { label: 'Unfreeze', run: () => store.unfreeze(i) }
      : { label: 'Freeze', live: true, run: () => void store.freeze(i) }]),
    ...(t.frozen ? [{ label: 'Flatten to audio', hint: 'one clip', run: () => void store.flatten(i) }] : []),
    SEP,
    ...(t.group ? [] : [{ label: 'Clear track', danger: true, run: t.frozen ? undefined : () => store.clearTrack(i) }]),
    { label: t.group ? 'Delete group' : 'Delete track', danger: true, run: store.project.tracks.length > 1 ? () => store.deleteTrack(i) : undefined },
  ];
}

/** Show / hide a track's automation lane, and every track's. Opening one also brings the TIMELINE into the centre. */
export function automationMenu(store: Store, i: number): MenuEntry[] {
  const t = store.project.tracks[i]!;
  const shown = !!store.autoShown[t.id];
  const n = store.autoCount(i);
  const toTimeline = () => { if (store.layout.centre.view !== 'timeline') store.setLayout((l) => ({ ...l, centre: { view: 'timeline' } })); };
  const items: (MenuEntry | null)[] = [
    { label: shown ? 'Hide automation' : `Show automation${n ? ` (${n} automated)` : ''}`, on: shown, run: () => { store.showAutomation(i); if (!shown) toTimeline(); } },
    n > 1 && !store.allAutomatedShown(i) ? { label: `Show all ${n} automated lanes`, run: () => { store.showAutomated(i, true); toTimeline(); } } : null,
    store.allAutoShown ? null : { label: 'Show all automation', hint: '⇧A', run: () => { store.showAllAutomation(true); toTimeline(); } },
    store.anyAutoShown ? { label: 'Hide all automation', hint: store.allAutoShown ? '⇧A' : undefined, run: () => store.showAllAutomation(false) } : null,
    store.everyAutomatedShown ? null : { label: 'Show every automated lane', hint: '⌥⇧A', run: () => { store.showAutomated(null, true); toTimeline(); } },
  ];
  return items.filter((x): x is MenuEntry => !!x);
}

export function moduleMenu(store: Store, track: number, slot: number, ref: DeviceRef): MenuEntry[] {
  const hello = store.hello(ref);
  const t = store.chainView(track);
  const n = t.effects.length;
  const win = store.windows.some((w) => w.id === ref.id);
  const pc = store.paramClipboard;
  return [
    { label: slot === 0 ? 'Duplicate to a free track' : 'Duplicate', hint: '⌥-drag', run: slot === 0 || n < chainCapacity(track) ? () => store.duplicateModule(track, slot) : undefined },
    { label: ref.bypass ? 'Turn on' : 'Bypass', on: !!ref.bypass, run: () => store.toggleBypass(ref.id) },
    builtinPin(ref.kind, 'wasm') ? { label: 'Engine', row: (['iframe', 'wasm'] as const).map(projection => ({
      label: projection === 'iframe' ? 'HTML' : 'WASM',
      on: ref.pin?.protocol === 'flow' && ref.pin.projection === projection,
      run: () => void store.setProjection(ref.id, projection),
    })) } : null,
    ...(slot > 0 ? [
      { label: 'Process', row: ([['ST', null], ['MID', 'mid'], ['SIDE', 'side']] as const).map(([l, v]) => ({ label: l, title: v ? `process the ${v} only` : 'process stereo', on: (ref.ms ?? null) === v, run: () => { store.setSlot(ref.id, { ms: v }); } })) },
      { label: `Mix to 100% wet${ref.mix !== undefined ? ` (now ${Math.round(ref.mix * 100)}%)` : ''}`, hint: 'dbl-click MIX', run: ref.mix !== undefined ? () => { store.setSlot(ref.id, { mix: 1 }); } : undefined },
      { label: 'Mix to 50%', hint: 'parallel', run: () => { store.setSlot(ref.id, { mix: 0.5 }); } },
    ] : []),
    SEP,
    hello?.surface ? { label: win ? 'Close its window' : 'Open its window', hint: '⧉', run: () => store.toggleWindow(ref.id) } : null,
    hello?.surface ? { label: store.cardSurface.includes(ref.id) ? 'Show its encoders' : 'Show its interface here', hint: 'UI', run: () => store.toggleCardSurface(ref.id) } : null,
    { label: 'Copy settings', run: () => store.copyParams(ref) },
    { label: 'Paste settings', run: pc && pc.kind === ref.kind ? () => store.pasteParams(ref) : undefined },
    SEP,
    slot > 0 ? { label: 'Move left', run: slot > 1 ? () => store.dropModule({ track, slot }, { track, slot: slot - 1 }, false) : undefined } : null,
    slot > 0 ? { label: 'Move right', run: slot < n ? () => store.dropModule({ track, slot }, { track, slot: slot + 2 }, false) : undefined } : null,
    { label: 'Reload', run: () => void store.studio.reload(ref.id) },
    SEP,
    { label: 'Remove', danger: true, run: () => store.removeDevice(track, slot) },
  ].filter((x): x is MenuEntry => !!x);
}

/** A track header under the pointer, as a drop target for a dragged track. */
export function trackTarget(store: Store, el: Element | null, from: number): DropTarget | null {
  const h = dropEl(el, 'drop-track');
  if (!h) return null;
  const i = Number(h.dataset.dropTrack);
  const t = store.project.tracks[i];
  if (i === from || !t) return null;
  return {
    rect: h.getBoundingClientRect(),
    label: `track ${i + 1}${/^\d+$/.test(t.name) ? '' : ` (${t.name})`}`,
    apply: (copy) => store.dropTrack(from, i, copy),
  };
}

/**
 * Where a module would land under the pointer: between chain cards (`data-drop-chain="track:slot"`, an insertion
 * bar), or on a track header (its instrument place, or the end of its effects).
 */
export function moduleTarget(store: Store, el: Element | null, x: number, y: number, role: 'instrument' | 'effect', place: (to: { track: number; slot: number }, copy: boolean) => void, from?: { track: number; slot: number }): DropTarget | null {
  const card = dropEl(el, 'drop-chain');
  if (card) {
    const [ts, ss] = card.dataset.dropChain!.split(':');
    const track = Number(ts);
    const slot = Number(ss);
    const t = store.chainView(track);
    const r = card.getBoundingClientRect();
    const vertical = card.dataset.dropAxis === 'y';
    if (role === 'instrument') {
      // Returns and the master take effects only.
      if (t.bus || slot !== 0 || (from && from.track === track)) return null;
      return { rect: r, label: `${t.name} instrument`, verb: (copy) => (t.instrument ? (copy || !from ? 'REPLACE' : 'SWAP') : copy ? '⌥ COPY' : from ? 'MOVE' : 'ADD'), apply: (copy) => place({ track, slot: 0 }, copy) };
    }
    const after = vertical ? y > r.top + r.height / 2 : x > r.left + r.width / 2;
    const at = Math.max(1, slot + (after ? 1 : 0));
    if (from && from.track === track && (at === from.slot || at === from.slot + 1)) return null;
    const edge = after || slot === 0 ? (vertical ? r.bottom : r.right) : vertical ? r.top : r.left;
    const bar = vertical ? { x: r.left, y: edge - 2, w: r.width, h: 3 } : { x: edge - 2, y: r.top, w: 3, h: r.height };
    const pos = at - 1 === 0 ? `before ${t.effects[0] ? store.hello(t.effects[0])?.name ?? 'the first effect' : 'the end'}` : 'after ' + (store.hello(t.effects[at - 2] ?? null)?.name ?? store.hello(t.instrument)?.name ?? 'the instrument');
    return { bar, label: `${t.name} · ${at - 1 === 0 && slot === 0 ? `after ${store.hello(t.instrument)?.name ?? 'the instrument'}` : pos}`, verb: from ? undefined : () => 'ADD', apply: (copy) => place({ track, slot: at }, copy) };
  }
  const h = dropEl(el, 'drop-track');
  if (!h) return null;
  const track = Number(h.dataset.dropTrack);
  if (from && from.track === track) return null;
  const t = store.chainView(track);
  if (role === 'instrument' && t.bus) return null;
  if (role === 'instrument') return { rect: h.getBoundingClientRect(), label: `${t.name} instrument`, verb: (copy) => (t.instrument ? (copy || !from ? 'REPLACE' : 'SWAP') : copy ? '⌥ COPY' : from ? 'MOVE' : 'ADD'), apply: (copy) => place({ track, slot: 0 }, copy) };
  return { rect: h.getBoundingClientRect(), label: `${t.name} · end of chain`, verb: from ? undefined : () => 'ADD', apply: (copy) => place({ track, slot: 0 }, copy) };
}

/** A copied parameter position (0..1 of its travel), so it pastes onto any parameter. */
let copiedUnit: number | null = null;

export function paramMenu(store: Store, ref: DeviceRef, spec: ParamSpec): MenuEntry[] {
  const v = store.paramValue(ref, spec);
  return [
    { label: `Reset to ${formatParam(spec, spec.default)}`, hint: 'dbl-click', run: v === spec.default ? undefined : () => store.resetParam(ref, spec) },
    { label: `Copy value (${formatParam(spec, v)})`, run: () => { copiedUnit = unitFromParam(spec, v); store.flash(`copied ${spec.name} ${formatParam(spec, v)}`); } },
    { label: 'Paste value', run: copiedUnit === null ? undefined : () => store.setParam(ref.id, spec.id, paramFromUnit(spec, copiedUnit!)) },
  ];
}
