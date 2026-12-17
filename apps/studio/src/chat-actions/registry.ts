/**
 * In-chat actions: something the musician decides or does right in the agent's conversation (approve a paid sound
 * request, and later others) instead of going to the pane that owns it.
 *
 * The parts:
 *   ChatActionRef   what a conversation keeps: the action's type, the id of the thing it is about, a key that tells
 *                   that thing apart from another with the same id (ids such as snd_0003 are per browser), and a
 *                   title and summary to show when the thing is gone. Saved with the conversation and its file.
 *   ChatActionType  one kind of action, registered once (chat-actions/index.ts): how to show it now (`view`, read
 *                   from the live state that owns it, so deciding in the chat or in the pane is the same decision)
 *                   and what its buttons and options do.
 *   offer()         how a tool puts an action in the chat: attached to its result beside the JSON (symbol keys never
 *                   serialise, so the model doesn't see it); runTool lifts it out and the conversation that made the
 *                   call shows it after the call.
 *
 * Only the musician's clicks reach `press` and `option`: no tool calls them, so an agent can offer an action but
 * never take it.
 */
import type { Store } from '../state.svelte.ts';

export interface ChatActionRef {
  readonly type: string;
  readonly ref: string;
  /** Tells the thing `ref` names apart from another with the same id (another browser, an imported conversation). */
  readonly key?: string;
  /** Shown when the thing is gone (cleaned up, or in another browser). */
  readonly title: string;
  readonly summary: string;
}

export interface ActionButton { readonly id: string; readonly label: string; readonly primary?: boolean; readonly hint?: string }
export interface ActionOption { readonly id: string; readonly label: string; readonly on: boolean; readonly hint?: string }

/**
 * How an action looks now. `open`: waiting for the musician (buttons). `settled`: decided, shown as one line with
 * its outcome. `gone`: what it was about is not here any more; the saved summary is shown, nothing can be done.
 */
export interface ActionView {
  readonly state: 'open' | 'settled' | 'gone';
  /** Small caps label: what kind of action this is. */
  readonly kind: string;
  readonly headline: string;
  readonly lines: readonly string[];
  /** Long text behind a disclosure (a prompt). */
  readonly detail?: { readonly label: string; readonly text: string };
  /** The outcome, for a settled action ("APPROVED · generating 1/2"). */
  readonly outcome?: string;
  readonly tone?: 'ok' | 'warn' | 'bad';
  readonly buttons: readonly ActionButton[];
  readonly options?: readonly ActionOption[];
  /** A settled action shows its options behind MORE, unless this is set. An open one always shows them. */
  readonly optionsInView?: boolean;
  /** A button that opens the pane that owns the thing. */
  readonly reveal?: string;
}

export interface ChatActionType {
  readonly type: string;
  /** Reactive: read the state it depends on, so the card follows changes made elsewhere. */
  view(store: Store, a: ChatActionRef): ActionView;
  press(store: Store, a: ChatActionRef, button: string): unknown;
  option?(store: Store, a: ChatActionRef, id: string, on: boolean): void;
  reveal?(store: Store, a: ChatActionRef): void;
}

const types = new Map<string, ChatActionType>();

export function defineAction(t: ChatActionType): ChatActionType {
  types.set(t.type, t);
  return t;
}
export const actionType = (type: string): ChatActionType | undefined => types.get(type);

/** The view of an action whose type this build doesn't know (a newer conversation file): its saved summary. */
export function unknownView(a: ChatActionRef): ActionView {
  return { state: 'gone', kind: a.title, headline: a.summary, lines: [], buttons: [] };
}

/** The view of an action whose type is known but whose thing is gone. */
export function goneView(a: ChatActionRef, why: string): ActionView {
  return { state: 'gone', kind: a.title, headline: a.summary, lines: [why], buttons: [] };
}

const OFFERS = Symbol('chat-actions');
/** Put actions in the chat from a tool's result. Adds to any already offered. */
export function offer<T extends object>(result: T, refs: readonly (ChatActionRef | null | undefined)[]): T {
  const list = refs.filter((r): r is ChatActionRef => !!r);
  if (!list.length) return result;
  const had = offersOf(result) ?? [];
  Object.defineProperty(result, OFFERS, { value: [...had, ...list], enumerable: false, configurable: true });
  return result;
}
export const offersOf = (result: unknown): readonly ChatActionRef[] | undefined =>
  result && typeof result === 'object' ? (result as Record<symbol, readonly ChatActionRef[] | undefined>)[OFFERS] : undefined;

/** A saved action ref, checked (conversation files are untrusted). */
export function actionRefOf(v: Record<string, unknown>): ChatActionRef | null {
  const s = (x: unknown, max: number): x is string => typeof x === 'string' && x.length > 0 && x.length <= max;
  if (!s(v.type, 60) || !s(v.ref, 120) || !s(v.title, 120) || typeof v.summary !== 'string' || v.summary.length > 400) return null;
  return { type: v.type, ref: v.ref, ...(s(v.key, 200) ? { key: v.key } : {}), title: v.title, summary: v.summary };
}
