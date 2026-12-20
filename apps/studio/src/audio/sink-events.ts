import type { DeviceEvent } from '@wubl/protocol';

// A revoked endpoint may have forwarded a render but died before its reply.
// Keep bounded references to event lists, never PCM, input buffers or jobs.
const MAX_PENDING_BLOCKS = 32;
const MAX_PENDING_EVENTS = 4096;

export class SinkEvents {
  private readonly rows = new Map<number, readonly DeviceEvent[]>();
  private count = 0;
  private pending?: readonly DeviceEvent[];
  private watching = true;
  private overflow = false;
  reconciled = 0;

  sent(t0: number, events: readonly DeviceEvent[]) {
    if (!this.watching || !events.length || this.overflow) return;
    if (this.rows.size >= MAX_PENDING_BLOCKS || this.count + events.length > MAX_PENDING_EVENTS) {
      this.overflow = true;
      return;
    }
    this.rows.set(t0, events);
    this.count += events.length;
  }

  settled(t0: number) {
    if (this.rows.size === 0) return;
    const events = this.rows.get(t0);
    if (!events) return;
    this.count -= events.length;
    this.rows.delete(t0);
  }

  // A state.set after a disconnect is already ordered before the next
  // render on the replacement channel. Never replay a superseded value.
  // If the old endpoint is still live, either message might be lost. In
  // that case reconcile any outstanding parameter at its restored value.
  restoreParams(params: Readonly<Record<string, number>>) {
    const replaces = (event: DeviceEvent) => event.kind === 'param' && Object.hasOwn(params, event.id);
    if (this.pending) this.pending = this.pending.filter(event => !replaces(event));
    for (const [t0, events] of this.rows) {
      if (!events.some(replaces)) continue;
      this.rows.set(t0, events.map(event =>
        event.kind === 'param' && replaces(event) ? { ...event, value:params[event.id]! } : event));
    }
  }

  disconnect(kind?: string, liveTier?: number): boolean {
    this.watching = false;
    if (this.overflow) return false;
    const events = [...this.rows.keys()].sort((a,b) => a-b).flatMap(t => this.rows.get(t)!);
    this.rows.clear();
    // A state.set itself can be lost when the port dies. The host knows
    // the effective tier even when no render carried that change.
    if (liveTier !== undefined) events.push({ kind:'param', id:'quality', value:liveTier, t:0 });
    this.pending = reconcile(events, kind === 'poly' || kind === 'keys');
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
      // Module-specific commands can be non-idempotent. Do not replay them.
      case 'data': break;
    }
  }
  return [...(panic ? [panic] : []), ...params.values(), ...[...notes.values()].flat()];
}
