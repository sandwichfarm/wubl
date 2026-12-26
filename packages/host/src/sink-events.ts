import { recoveryParameters, recoveryTransitions } from '@wubl/protocol/host';
import type { DeviceEvent } from '@wubl/protocol';

// A revoked endpoint may have forwarded a render but died before its reply.
// Keep scalar transitions only. Charge every original event, even one-shot commands.
const MAX_PENDING_BLOCKS = 32;
const MAX_PENDING_EVENTS = 4096;

export class SinkEvents {
  private readonly rows = new Map<number, { edits: readonly DeviceEvent[]; charged: number }>();
  private count = 0;
  private pending?: readonly DeviceEvent[];
  // A state or sample write has no reply of its own. The first successful
  // block requested after it proves delivery on the same ordered channel.
  private change?: { params: Map<string, number>; following: Set<number>; opaque: boolean };
  private watching = true;
  private overflow = false;
  private projecting = false;
  reconciled = 0;

  constructor(private readonly remount?: () => void) {}

  private refusePatch() {
    // The old processor may still be holding a note. If handoff has already
    // happened, never silently drop its pending releases and continue.
    const uncertain = !!this.pending?.length;
    this.dispose();
    if (uncertain) this.remount?.();
  }

  sent(t0: number, events: readonly DeviceEvent[]): void {
    if (!this.watching || this.overflow) return;
    if (this.projecting || !Number.isSafeInteger(t0) || t0 < 0) return this.dispose();
    // A previous pull may have expired without a Studio reply. An empty
    // retry, even a refused one, must not confirm or discard its edits.
    if (this.rows.size && this.rows.has(t0)) return this.dispose();
    if (this.change) {
      if (this.change.following.has(t0)) return this.dispose();
      if (this.change.following.size >= MAX_PENDING_BLOCKS) { this.overflow = true; return; }
      this.change.following.add(t0);
    }
    this.projecting = true;
    try {
      const charged = events.length;
      if (charged === 0) return;
      if (!Number.isSafeInteger(charged)) return this.dispose();
      if (this.rows.size >= MAX_PENDING_BLOCKS || charged > MAX_PENDING_EVENTS - this.count) {
        this.overflow = true;
        return;
      }
      const edits = recoveryTransitions(events, charged);
      if (!this.watching) return;
      this.rows.set(t0, { edits, charged });
      this.count += charged;
    } catch { this.dispose(); } // Reconcile only fully validated transitions.
    finally { this.projecting = false; }
  }

  settled(t0: number): void {
    if (this.change?.following.has(t0)) this.change = undefined;
    this.discarded(t0);
  }

  discarded(t0: number): void {
    this.change?.following.delete(t0);
    if (this.rows.size === 0) return;
    const events = this.rows.get(t0);
    if (!events) return;
    this.count -= events.charged;
    this.rows.delete(t0);
  }

  /** Opaque patches and samples must be remounted if delivery is uncertain.
   * Keep no sample, state object or PCM references in the recovery ledger. */
  changedState(opaque = true): void {
    if (!this.watching) return;
    if (this.projecting) return this.dispose();
    const change = this.change ??= {params:new Map<string, number>(), following:new Set<number>(), opaque:false};
    change.following.clear();
    change.opaque ||= opaque !== false;
  }

  // A state.set after a disconnect is already ordered before the next
  // render on the replacement channel. Never replay a superseded value.
  // If the old endpoint is still live, either message might be lost. In
  // that case reconcile any outstanding parameter at its restored value.
  restoreParams(params: Readonly<Record<string, number>>, opaque = false): void {
    if (this.projecting) return this.refusePatch();
    if (!this.watching && !this.pending?.length) return;
    let values: ReadonlyMap<string, number>;
    this.projecting = true;
    try { values = recoveryParameters(params, MAX_PENDING_EVENTS); }
    catch { return this.refusePatch(); } // A malformed patch cannot safely supersede prior controls.
    finally { this.projecting = false; }
    this.changedState(opaque);
    if (this.change) {
      const saved = this.change.params;
      for (const [id, value] of values) {
        if (saved.size >= MAX_PENDING_EVENTS && !saved.has(id)) return this.dispose();
        saved.set(id, value);
      }
    }
    const replaces = (event: DeviceEvent) => event.kind === 'param' && values.has(event.id);
    if (this.pending) this.pending = this.pending.filter(event => !replaces(event));
    for (const row of this.rows.values()) {
      if (!row.edits.some(replaces)) continue;
      row.edits = row.edits.map(event =>
        event.kind === 'param' && replaces(event) ? { ...event, value:values.get(event.id)! } : event);
    }
  }

  dispose(): void {
    this.watching = false;
    this.change = undefined;
    this.pending = undefined;
    this.rows.clear();
    this.count = 0;
  }

  disconnect(kind?: string, sentTier?: number): boolean {
    // A failed worker is replaced by the main sink for this host's lifetime.
    // A second disconnect has no journal and requires normal recovery.
    if (!this.watching || this.projecting || this.overflow || this.change?.opaque ||
        (sentTier !== undefined && !Number.isFinite(sentTier))) {
      this.dispose();
      return false;
    }
    const events: DeviceEvent[] = [];
    if (this.change) {
      for (const [id, value] of this.change.params) events.push({t:0,kind:'param',id,value});
      this.change = undefined;
    }
    for (const t of [...this.rows.keys()].sort((a,b) => a-b)) events.push(...this.rows.get(t)!.edits);
    this.dispose();
    // A state.set itself can be lost when the port dies. The host knows
    // the last sent tier even when no render carried that change.
    if (sentTier !== undefined) events.push({ kind:'param', id:'quality', value:sentTier, t:0 });
    if (events.length > MAX_PENDING_EVENTS) return false;
    const pending = reconcile(events, kind === 'poly' || kind === 'keys');
    // Reconciliation can add one release per retained attack.
    if (pending.length > MAX_PENDING_EVENTS) return false;
    this.pending = pending;
    return true;
  }

  // Never resend an old render. Only restore uncertain transitions on the next
  // live block, ahead of any newer events. Lost audio remains counted.
  next(t0: number, events: readonly DeviceEvent[]): readonly DeviceEvent[] {
    const pending = this.pending;
    if (!pending?.length) return events;
    this.pending = undefined;
    this.reconciled += pending.length;
    return [...pending.map(e => ({ ...e, t:t0 })), ...events];
  }
}

function reconcile(events: readonly DeviceEvent[], ignoresSilentAttacks: boolean): DeviceEvent[] {
  const params = new Map<string, DeviceEvent>();
  const notes = new Map<number, DeviceEvent[]>();
  const modifiers = new Map<number, DeviceEvent[]>();
  let panic: DeviceEvent | undefined;
  for (const e of events) {
    switch (e.kind) {
      case 'param': params.set(e.id,e); break;
      case 'panic': panic = e; notes.clear(); modifiers.clear(); break;
      case 'off': notes.delete(e.note); notes.set(e.note,[e]); modifiers.delete(e.note); break;
      case 'zone':
      case 'fx': {
        const list = modifiers.get(e.note) ?? [];
        list.push(e);
        modifiers.set(e.note,list);
        break;
      }
      case 'on': {
        // Keys and Poly ignore these attacks. Synthesizing an Off would cut a held key.
        if (ignoresSilentAttacks && !(e.vel > 0)) { modifiers.delete(e.note); break; }
        // Release only this uncertain key first. If the original attack already
        // reached the processor, it can retrigger here without stacking voices.
        const off: DeviceEvent = { kind:'off', note:e.note, t:e.t };
        const before = modifiers.get(e.note)?.filter(m => m.t === e.t) ?? [];
        // A retrigger takes its last position in the voice allocation order.
        notes.delete(e.note);
        notes.set(e.note,[off,...before,e]);
        modifiers.delete(e.note);
        break;
      }
    }
  }
  return [...(panic ? [panic] : []), ...params.values(), ...[...notes.values()].flat()];
}
