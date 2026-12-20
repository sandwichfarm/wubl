/**
 * The sections the studio knows. A feature adds its settings by declaring a section and registering it (one line in
 * sections/index.ts); everything else (window, agent tool, FIND, export) picks it up from here.
 */
import { cleanLicense } from '@wubl/engine';
import { field, SETTINGS_KEY, type Slot } from './storage.ts';
import { hasValue, type AmountsDef, type NumberDef, type SectionDef, type Setting, type SettingDef, type Value, type ValueDef } from './types.ts';

/** A value that doesn't fit its declaration. The message lists what would. */
export class SettingError extends Error {}

const ID = /^[a-z][a-z0-9_]*$/;

const fmt = (v: unknown): string => (v === null ? 'null' : typeof v === 'string' ? `"${v}"` : String(v));

type Check<D extends ValueDef> = (id: string, d: D, v: unknown) => Value;
function fail(msg: string): never { throw new SettingError(msg); }

function checkNumber(id: string, d: NumberDef, v: unknown): Value {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fail(`${id} must be a number from ${d.min} to ${d.max}`);
  if (v < d.min || v > d.max) fail(`${id} must be from ${d.min} to ${d.max}${d.unit ? ` ${d.unit}` : ''}`);
  if (d.integer && !Number.isInteger(v)) fail(`${id} must be a whole number from ${d.min} to ${d.max}`);
  if (!d.step) return v;
  const places = (String(d.step).split('.')[1] ?? '').length;
  return Number((Math.round(v / d.step) * d.step).toFixed(places));
}

function checkAmounts(id: string, d: AmountsDef, v: unknown): Value {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return fail(`${id} must be an object of amounts per unit, e.g. {"USD": 0.5}`);
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v)) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < d.min || n > d.max) fail(`${id}.${k} must be a number from ${d.min} to ${d.max}`);
    out[k] = n;
  }
  return out;
}

/** One check per kind of setting: each returns the value normalised or throws a message that says what would fit. */
const CHECKS: { readonly [K in ValueDef['kind']]: Check<Extract<ValueDef, { kind: K }>> } = {
  toggle: (id, _d, v) => (typeof v === 'boolean' ? v : fail(`${id} must be true or false`)),
  choice: (id, d, v) => (d.options.some((o) => o === v) ? (v as Value) : fail(`${id} must be one of ${d.options.map(fmt).join(', ')}`)),
  number: checkNumber,
  text: (id, d, v) => {
    if (typeof v !== 'string') return fail(`${id} must be text`);
    return v.length > (d.max ?? 200) ? fail(`${id} is too long (at most ${d.max ?? 200} characters)`) : v;
  },
  device: (id, _d, v) => (v === null || (typeof v === 'string' && v) ? v : fail(`${id} must be a device id or null for the default`)),
  license: (id, _d, v) => cleanLicense(v) ?? fail(`${id} must be a licence id (SPDX, e.g. "CC-BY-4.0", or "LicenseRef-All-Rights-Reserved") or an https URL`),
  amounts: checkAmounts,
};

/** Check a value against its declaration; returns it normalised (numbers rounded to the step) or throws. */
export function validate(s: Setting, v: unknown): Value {
  const d = s.def;
  if (!hasValue(d)) throw new SettingError(`${s.id} holds no value`);
  return (CHECKS[d.kind] as Check<ValueDef>)(s.id, d, v);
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
