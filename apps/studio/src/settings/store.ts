/**
 * The settings, live: one place to read, change, reset, export and import every declared setting, by the musician
 * or an agent. Plain TypeScript (no Svelte), so tests and headless tools use it as the studio does.
 *
 * A setting is either kept here (read from its slot, written back on every change) or bound to a value the running
 * studio already holds (the metronome, the agent's mode): then reads go to the studio, a change goes through the
 * studio's own setter, and the slot keeps a copy so it survives a reload. Bound values that change elsewhere (a
 * contextual control) are written back by the live bridge (live.svelte.ts) calling `persist`.
 */
import { SettingError, slotOf, validate, type SettingsRegistry } from './registry.ts';
import type { KV } from './storage.ts';
import { accessOf, hasValue, type Actor, type Setting, type Value, type ValueDef } from './types.ts';

export interface Prompt { readonly text: string; readonly alert?: boolean; readonly buttons: readonly { label: string; run(): void }[] }

/** What the running studio attaches to a declared setting. Every part is optional. */
export interface Binding {
  /** The live value (read reactively by the window when it is Svelte state). */
  read?(): Value;
  /** Make the studio use this value (validated already). */
  write?(v: Value): void | Promise<unknown>;
  /** False hides the setting: WebMCP in a browser without it, the desktop MCP in a browser. */
  available?(): boolean;
  /** Choices known only at run time: audio inputs (device), cost units (amounts). */
  options?(): Promise<readonly { id: string; label: string }[]> | readonly { id: string; label: string }[];
  /**
   * Hand a kept value to `write` at bind time (default). False when the owner restores it itself (the outside
   * connections, agentPanel.restore) or must check it first (an input device that may be unplugged).
   */
  restore?: boolean;
  /** A link or action: what pressing its button does. */
  run?(): void;
  /** A link's one-line state ("3 connections"). */
  status?(): string;
  /** A few words beside the value with what to do about them (MUTED · UNMUTE), or null. Never a paragraph. */
  prompt?(): Prompt | null;
}

export interface Change { readonly id: string; readonly was: Value; readonly now: Value; readonly actor: Actor }

/** What an agent sees of one setting (the `settings` tool's list). */
export interface AgentView {
  readonly id: string; readonly label: string; readonly help: string; readonly kind: string;
  readonly value: Value; readonly default: Value; readonly access: 'read' | 'write';
  readonly options?: readonly unknown[]; readonly min?: number; readonly max?: number; readonly unit?: string;
  readonly also_in?: string;
}

/** The file Export writes and Import reads. */
export interface SettingsFile { readonly wubl_settings: 1; readonly exported?: string; readonly values: Readonly<Record<string, Value>> }

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

export class Settings {
  private readonly bindings = new Map<string, Binding>();
  private readonly listeners = new Set<(c: Change) => void>();
  /** The last change an agent made to each setting, so the musician can put it back. */
  readonly byAgent = new Map<string, Change>();

  constructor(readonly registry: SettingsRegistry, private readonly kv: KV | null) {}

  /**
   * Attach the running studio to a setting. A value kept from an earlier session is handed to `write` straight
   * away, so the studio starts as the musician left it.
   */
  bind(id: string, b: Binding): void {
    const s = this.need(id);
    this.bindings.set(id, b);
    if (!hasValue(s.def) || !b.write || b.restore === false) return;
    const kept = this.stored(s as Setting<ValueDef>);
    if (kept !== undefined && (!b.read || !same(b.read(), kept))) void b.write(kept);
  }

  binding(id: string): Binding | undefined { return this.bindings.get(id); }
  /** The value kept from an earlier session, if any (valid for its declaration). */
  kept(id: string): Value | undefined { const s = this.need(id); return hasValue(s.def) ? this.stored(s as Setting<ValueDef>) : undefined; }
  available(id: string): boolean { return this.bindings.get(id)?.available?.() ?? true; }

  /** The current value: the studio's when bound, else the kept one, else the default. */
  get(id: string): Value {
    const s = this.need(id);
    if (!hasValue(s.def)) throw new SettingError(`${id} holds no value`);
    const live = this.bindings.get(id)?.read;
    if (live) return live();
    return this.stored(s as Setting<ValueDef>) ?? s.def.default;
  }

  isDefault(id: string): boolean { const s = this.need(id); return hasValue(s.def) && same(this.get(id), s.def.default); }

  /**
   * Change a setting. An agent may only change settings declared `write`; a hidden one doesn't exist for it.
   * Throws SettingError with a message fit to hand back to the agent or show the musician.
   */
  set(id: string, value: unknown, actor: Actor = 'you'): Change {
    const s = this.registry.get(id);
    if (!s || (actor === 'agent' && accessOf(s.def) === 'hidden') || !this.available(id)) throw new SettingError(`there is no setting "${id}"${actor === 'agent' ? ': the settings tool\'s list action shows the ones you can see' : ''}`);
    if (!hasValue(s.def)) throw new SettingError(`${id} holds no value`);
    if (actor === 'agent' && accessOf(s.def) !== 'write') {
      throw new SettingError(`${id} is the musician's to set (SETTINGS › ${s.section.title} › ${s.def.label}${s.def.context ? `, or the ${s.def.context}` : ''}). Ask them if it needs to change.`);
    }
    const now = validate(s, value);
    const was = this.get(id);
    const c: Change = { id, was, now, actor };
    if (same(was, now)) return c;
    const b = this.bindings.get(id);
    if (b?.write) void b.write(now);
    this.keep(s as Setting<ValueDef>, now);
    if (actor === 'agent') this.byAgent.set(id, c); else this.byAgent.delete(id);
    this.emit(c);
    return c;
  }

  /** Put an agent's last change to a setting back (the window's REVERT). */
  revert(id: string): Change | null {
    const c = this.byAgent.get(id);
    if (!c) return null;
    const out = this.set(id, c.was, 'you');
    this.byAgent.delete(id);
    return out;
  }

  /** Back to the declared default: one setting, or a whole section. */
  reset(id: string): Change[] {
    const sec = this.registry.section(id);
    const targets = sec ? this.registry.settingsOf(sec) : [this.need(id)];
    const out: Change[] = [];
    for (const s of targets) {
      if (!hasValue(s.def) || !this.available(s.id)) continue;
      out.push(this.set(s.id, s.def.default, 'you'));
    }
    return out.filter((c) => !same(c.was, c.now));
  }

  /**
   * Keep a bound setting's current value (called when the studio changed it from a contextual control). Values
   * the declaration refuses are not kept.
   */
  persist(id: string): void {
    const s = this.registry.get(id);
    if (!s || !hasValue(s.def)) return;
    let v: Value;
    try { v = validate(s, this.get(id)); } catch { return; }
    const kept = this.stored(s as Setting<ValueDef>);
    if (kept !== undefined && same(kept, v)) return;
    if (kept === undefined && same(v, s.def.default)) return;
    this.keep(s as Setting<ValueDef>, v);
    // Changed again by someone else: it is no longer the agent's change to put back.
    const a = this.byAgent.get(id);
    if (a && !same(a.now, v)) this.byAgent.delete(id);
  }

  subscribe(fn: (c: Change) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /** What an agent may see: every setting not hidden (and available), with its value and what it accepts. */
  agentView(): AgentView[] {
    return this.registry.values().filter((s) => accessOf(s.def) !== 'hidden' && this.available(s.id)).map((s) => {
      const d = s.def;
      return {
        id: s.id, label: d.label, help: d.help, kind: d.kind, value: this.get(s.id), default: d.default,
        access: accessOf(d) as 'read' | 'write',
        ...(d.kind === 'choice' ? { options: d.options } : {}),
        ...(d.kind === 'number' || d.kind === 'amounts' ? { min: d.min, max: d.max, ...(d.unit ? { unit: d.unit } : {}) } : {}),
        ...(d.context ? { also_in: d.context } : {}),
      };
    });
  }

  /** Every value setting, for a file the musician can keep or carry to another browser. */
  export(): SettingsFile {
    const values: Record<string, Value> = {};
    for (const s of this.registry.values()) if (this.available(s.id)) values[s.id] = this.get(s.id);
    return { wubl_settings: 1, exported: new Date().toISOString(), values };
  }

  /** Apply a settings file. Each value is checked on its own: one bad value doesn't stop the rest. */
  import(file: unknown): { applied: Change[]; skipped: { id: string; why: string }[] } {
    const f = file as Partial<SettingsFile> | null;
    if (!f || typeof f !== 'object' || f.wubl_settings !== 1 || !f.values || typeof f.values !== 'object') throw new SettingError('not a wubl settings file');
    const applied: Change[] = [], skipped: { id: string; why: string }[] = [];
    for (const [id, v] of Object.entries(f.values)) {
      try { const c = this.set(id, v, 'you'); if (!same(c.was, c.now)) applied.push(c); } catch (e) { skipped.push({ id, why: e instanceof Error ? e.message : String(e) }); }
    }
    return { applied, skipped };
  }

  private need(id: string): Setting {
    const s = this.registry.get(id);
    if (!s) throw new SettingError(`there is no setting "${id}"`);
    return s;
  }

  /** The kept value, if there is one and it still fits the declaration. */
  private stored(s: Setting<ValueDef>): Value | undefined {
    if (!this.kv) return undefined;
    const v = slotOf(s).read(this.kv);
    if (v === undefined) return undefined;
    try { return validate(s, v); } catch { return undefined; }
  }

  private keep(s: Setting<ValueDef>, v: Value): void { if (this.kv) slotOf(s).write(this.kv, v); }

  private emit(c: Change): void { for (const f of this.listeners) { try { f(c); } catch (e) { console.warn('[wubl] settings listener failed', e); } } }
}
