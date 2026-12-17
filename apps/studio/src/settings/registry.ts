/**
 * The sections the studio knows. A feature adds its settings by declaring a section and registering it (one line in
 * sections/index.ts); everything else (window, agent tool, FIND, export) picks it up from here.
 */
import { field, SETTINGS_KEY, type Slot } from './storage.ts';
import { hasValue, type SectionDef, type Setting, type SettingDef, type Value, type ValueDef } from './types.ts';

/** A value that doesn't fit its declaration. The message lists what would. */
export class SettingError extends Error {}

const ID = /^[a-z][a-z0-9_]*$/;

const fmt = (v: unknown): string => (v === null ? 'null' : typeof v === 'string' ? `"${v}"` : String(v));

/** Check a value against its declaration; returns it normalised (numbers rounded to the step) or throws. */
export function validate(s: Setting, v: unknown): Value {
  const d = s.def;
  if (!hasValue(d)) throw new SettingError(`${s.id} holds no value`);
  switch (d.kind) {
    case 'toggle':
      if (typeof v !== 'boolean') throw new SettingError(`${s.id} must be true or false`);
      return v;
    case 'choice':
      if (!d.options.some((o) => o === v)) throw new SettingError(`${s.id} must be one of ${d.options.map(fmt).join(', ')}`);
      return v as Value;
    case 'number': {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new SettingError(`${s.id} must be a number from ${d.min} to ${d.max}`);
      if (v < d.min || v > d.max) throw new SettingError(`${s.id} must be from ${d.min} to ${d.max}${d.unit ? ` ${d.unit}` : ''}`);
      if (d.integer && !Number.isInteger(v)) throw new SettingError(`${s.id} must be a whole number from ${d.min} to ${d.max}`);
      if (!d.step) return v;
      const places = (String(d.step).split('.')[1] ?? '').length;
      return Number((Math.round(v / d.step) * d.step).toFixed(places));
    }
    case 'text':
      if (typeof v !== 'string') throw new SettingError(`${s.id} must be text`);
      if (v.length > (d.max ?? 200)) throw new SettingError(`${s.id} is too long (at most ${d.max ?? 200} characters)`);
      return v;
    case 'device':
      if (v !== null && (typeof v !== 'string' || !v)) throw new SettingError(`${s.id} must be a device id or null for the default`);
      return v;
    case 'amounts': {
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SettingError(`${s.id} must be an object of amounts per unit, e.g. {"USD": 0.5}`);
      const out: Record<string, number> = {};
      for (const [k, n] of Object.entries(v)) {
        if (typeof n !== 'number' || !Number.isFinite(n) || n < d.min || n > d.max) throw new SettingError(`${s.id}.${k} must be a number from ${d.min} to ${d.max}`);
        out[k] = n;
      }
      return out;
    }
  }
}

export class SettingsRegistry {
  private readonly list: SectionDef[] = [];
  private readonly byId = new Map<string, Setting>();

  /** Add a section. Throws on a duplicate or malformed id, or a default that its own declaration refuses. */
  register(section: SectionDef): this {
    if (!ID.test(section.id)) throw new Error(`settings: bad section id "${section.id}"`);
    if (this.list.some((s) => s.id === section.id)) throw new Error(`settings: section "${section.id}" is registered twice`);
    const add: Setting[] = [];
    for (const [name, def] of Object.entries(section.settings)) {
      if (!ID.test(name)) throw new Error(`settings: bad setting id "${section.id}.${name}"`);
      const s: Setting = { id: `${section.id}.${name}`, name, section, def };
      if (!def.label.trim() || !def.help.trim()) throw new Error(`settings: ${s.id} needs a label and help`);
      if (hasValue(def)) validate(s, def.default);
      add.push(s);
    }
    this.list.push(section);
    this.list.sort((a, b) => a.order - b.order);
    for (const s of add) this.byId.set(s.id, s);
    return this;
  }

  sections(): readonly SectionDef[] { return this.list; }
  section(id: string): SectionDef | undefined { return this.list.find((s) => s.id === id); }
  settingsOf(section: SectionDef): Setting[] {
    return Object.keys(section.settings).map((name) => this.byId.get(`${section.id}.${name}`)!);
  }
  get(id: string): Setting | undefined { return this.byId.get(id); }
  all(): Setting[] { return this.list.flatMap((s) => this.settingsOf(s)); }
  values(): Setting<ValueDef>[] { return this.all().filter((s): s is Setting<ValueDef> => hasValue(s.def)); }
}

/** Where a setting is kept: its declared slot, else its field of `wubl.settings`. */
export const slotOf = (s: Setting<ValueDef>): Slot => s.def.store ?? field(SETTINGS_KEY, s.id);

/** Words a filter or FIND matches: label, help, id, section and keywords. */
export function haystack(s: Setting): string {
  const d: SettingDef = s.def;
  return [d.label, d.help, s.id, s.section.title, d.context ?? '', ...(d.keywords ?? [])].join(' ').toLowerCase();
}

/** Every word of the query appears somewhere in the setting's words. */
export const matches = (s: Setting, q: string): boolean => {
  const h = haystack(s);
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => h.includes(w));
};
