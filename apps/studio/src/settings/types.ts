/**
 * Settings, declared. A feature describes its settings once (kind, default, range, words, who may change them,
 * where they are kept) and every surface reads that description: the SETTINGS window draws its controls from it,
 * the agent's `settings` tool lists and checks against it, FIND finds it, and export/import walks it. The same idea
 * as a module declaring its parameters and the shell drawing them (DESIGN.md rule 3).
 *
 * Declarations are plain data: no Store, no DOM. What only the running studio knows (the live value of a setting
 * that already lives in the studio, the inputs a browser can see, whether WebMCP exists) is attached at run time
 * with Settings.bind (settings/bind.ts).
 */
import type { Slot } from './storage.ts';

/**
 * What an agent may do with a setting. Undeclared means hidden: a new setting is never an agent's to change by
 * accident.
 *   hidden  not listed to agents at all, and an agent that names it is told there is no such setting
 *   read    listed with its value; setting it is refused with a message that says whose it is and where
 *   write   an agent may set it (shown to the musician, who can put it back)
 */
export type Access = 'hidden' | 'read' | 'write';
export type Actor = 'you' | 'agent';
export type Scalar = string | number | boolean | null;
/** A per-unit amount (USD, credits …), as the sound policy keeps its money limits. */
export type Amounts = Readonly<Record<string, number>>;
export type Value = Scalar | Amounts;

interface Common {
  readonly label: string;
  /** One line: what it does, in the musician's words. Agents read it too. */
  readonly help: string;
  readonly agent?: Access;
  /** Where the same control also lives in the studio ("RECORD view", "AGENT panel"). */
  readonly context?: string;
  /** Extra words FIND and the filter match. */
  readonly keywords?: readonly string[];
  /** Where it is kept. Default: one field of `wubl.settings`, named by the setting's full id. */
  readonly store?: Slot;
}

export interface ToggleDef extends Common { readonly kind: 'toggle'; readonly default: boolean; readonly labels?: readonly [off: string, on: string] }
export interface ChoiceDef extends Common {
  readonly kind: 'choice';
  readonly options: readonly Scalar[];
  readonly default: Scalar;
  /** What the window shows for each option (keyed by String(option)); the value itself otherwise. */
  readonly labels?: Readonly<Record<string, string>>;
}
export interface NumberDef extends Common {
  readonly kind: 'number'; readonly default: number; readonly min: number; readonly max: number;
  readonly step?: number; readonly integer?: boolean; readonly unit?: string;
}
export interface TextDef extends Common { readonly kind: 'text'; readonly default: string; readonly max?: number }
/** One of the devices listed at run time (an audio output or input, a MIDI port), or null for the default. */
export interface DeviceDef extends Common { readonly kind: 'device'; readonly default: string | null; readonly none?: string }
/** An amount per unit; units come from the running studio (the providers' units). */
export interface AmountsDef extends Common { readonly kind: 'amounts'; readonly default: Amounts; readonly min: number; readonly max: number; readonly unit?: string }
/** A licence id (SPDX, `LicenseRef-…`) or an https URL to one; drawn as the licence picker (licenses/catalogue.ts). */
export interface LicenseDef extends Common { readonly kind: 'license'; readonly default: string }
/** A way to a panel that keeps its own state (connections, keys, MIDI mappings): no value of its own. */
export interface LinkDef extends Omit<Common, 'store' | 'agent'> { readonly kind: 'link'; readonly button: string }
/** Something to do, not a value (reset pane sizes). */
export interface ActionDef extends Omit<Common, 'store' | 'agent'> { readonly kind: 'action'; readonly button: string; readonly danger?: boolean }

export type ValueDef = ToggleDef | ChoiceDef | NumberDef | TextDef | DeviceDef | AmountsDef | LicenseDef;
export type SettingDef = ValueDef | LinkDef | ActionDef;

export interface SectionDef {
  readonly id: string;
  readonly title: string;
  readonly help: string;
  /** Position in the window; lower first. */
  readonly order: number;
  readonly settings: Readonly<Record<string, SettingDef>>;
}

/** A setting with its section, as the registry hands it out. */
export interface Setting<D extends SettingDef = SettingDef> {
  /** `section.name`, e.g. `audio.count_in`: the id agents, export files and tests use. */
  readonly id: string;
  readonly name: string;
  readonly section: SectionDef;
  readonly def: D;
}

export const hasValue = (d: SettingDef): d is ValueDef => d.kind !== 'link' && d.kind !== 'action';
export const accessOf = (d: SettingDef): Access => (hasValue(d) ? d.agent ?? 'hidden' : 'hidden');

// ---------------------------------------------------------------------------------------------- builders

type Opt<D> = Omit<D, 'kind'>;
export const toggle = (d: Opt<ToggleDef>): ToggleDef => ({ kind: 'toggle', ...d });
export const choice = (d: Opt<ChoiceDef>): ChoiceDef => ({ kind: 'choice', ...d });
export const number = (d: Opt<NumberDef>): NumberDef => ({ kind: 'number', ...d });
export const text = (d: Opt<TextDef>): TextDef => ({ kind: 'text', ...d });
export const device = (d: Opt<DeviceDef>): DeviceDef => ({ kind: 'device', ...d });
export const amounts = (d: Opt<AmountsDef>): AmountsDef => ({ kind: 'amounts', ...d });
export const license = (d: Opt<LicenseDef>): LicenseDef => ({ kind: 'license', ...d });
export const link = (d: Opt<LinkDef>): LinkDef => ({ kind: 'link', ...d });
export const action = (d: Opt<ActionDef>): ActionDef => ({ kind: 'action', ...d });

/** Declare a section. Checked when it is registered (registry.ts). */
export const defineSection = (s: SectionDef): SectionDef => s;
