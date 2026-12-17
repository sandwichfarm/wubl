/**
 * Agent conversations as files, for EXPORT / IMPORT in the conversations list and for `conversations.json`
 * inside a song file (.wubl.zip).
 *
 *   { "format": "wubl-agent-conversation/1", title, created, updated?, connectionName?, projectName?,
 *     entries: [...], history: [...], requests?: [...] }                      one conversation
 *   { "format": "wubl-agent-conversations/1", conversations: [ <one conversation>… ] }  several
 *
 * The file is someone else's data when it is read back: every entry and turn is checked field by field, and
 * anything that does not fit is dropped (a file that holds nothing usable is refused). What identifies it on
 * another machine never comes from the file: the importer gives it a new id, this profile's connection and the
 * project it lands in. A conversation saved mid-turn is closed off, so it can be carried on.
 * Pure (no IndexedDB): unit tests import it.
 */
import type { ConvBody, ConvMeta, Entry } from './conversations.ts';
import type { Call, Result, Turn } from './history.ts';
import type { RequestRecord, Usage } from './usage.ts';
import { actionRefOf } from '../chat-actions/registry.ts';

export const ONE = 'wubl-agent-conversation/1';
export const MANY = 'wubl-agent-conversations/1';
/** Most conversations read from one file, and most bytes of one file's text. */
export const MAX_CONVERSATIONS = 500;
export const MAX_FILE_BYTES = 64 * 1024 * 1024;

/** A conversation as it is written to a file. */
export interface ConvFile {
  readonly format: typeof ONE;
  readonly title: string;
  readonly created: number;
  readonly updated: number;
  readonly connectionName?: string;
  readonly projectName?: string;
  readonly entries: readonly Entry[];
  readonly history: readonly Turn[];
  readonly requests?: readonly RequestRecord[];
}

/** A conversation read from a file, checked, before it gets an id and a place here. */
export interface Imported {
  readonly title: string;
  readonly created: number;
  readonly updated: number;
  readonly connectionName: string | null;
  readonly entries: readonly Entry[];
  readonly history: readonly Turn[];
  readonly requests: readonly RequestRecord[];
}

export function toFile(meta: Pick<ConvMeta, 'title' | 'created' | 'updated' | 'connectionName' | 'projectName'>, body: Pick<ConvBody, 'entries' | 'history' | 'requests'> | null): ConvFile {
  return {
    format: ONE,
    title: meta.title,
    created: meta.created,
    updated: meta.updated,
    ...(meta.connectionName ? { connectionName: meta.connectionName } : {}),
    ...(meta.projectName ? { projectName: meta.projectName } : {}),
    entries: body?.entries ?? [],
    history: body?.history ?? [],
    ...(body?.requests?.length ? { requests: body.requests } : {}),
  };
}

/** Several conversations in one file. */
export const toBundle = (list: readonly ConvFile[]): { format: typeof MANY; conversations: readonly ConvFile[] } => ({ format: MANY, conversations: list });

/** A file name for one conversation. */
export const fileNameOf = (title: string): string => `${title.replace(/[^\w -]+/g, '').trim().slice(0, 60) || 'conversation'}.json`;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const s = (v: unknown): v is string => typeof v === 'string';
const n = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** A plain JSON value (what `input` and `result` may be), copied; undefined when it isn't one. */
const plain = (v: unknown): unknown => { try { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); } catch { return undefined; } };

function entry(v: unknown): Entry | null {
  if (!isObj(v)) return null;
  switch (v.kind) {
    case 'user': case 'text': case 'error': case 'note': return s(v.text) ? { kind: v.kind, text: v.text } : null;
    case 'tool': {
      if (!s(v.name)) return null;
      const result = plain(v.result);
      // An entry still running when it was saved can't be running here: it is closed, unanswered.
      return {
        kind: 'tool', name: v.name, input: plain(v.input) ?? {},
        ...(result !== undefined ? { result } : {}),
        ...(s(v.error) ? { error: v.error } : !v.done ? { error: 'stopped: the conversation was saved before this call finished' } : {}),
        done: true,
        ...(n(v.tokens) ? { tokens: v.tokens } : {}),
      };
    }
    case 'action': { const a = actionRefOf(v); return a ? { kind: 'action', ...a } : null; }
    default: return null;
  }
}

const call = (v: unknown): Call | null => (isObj(v) && s(v.id) && s(v.name) ? { id: v.id, name: v.name, input: plain(v.input) ?? {} } : null);
const result = (v: unknown): Result | null => (isObj(v) && s(v.id) && s(v.content) ? { id: v.id, content: v.content, ...(v.error === true ? { error: true } : {}) } : null);

/**
 * The model's turns, checked. Provider blocks kept beside a Claude turn (`native`, thinking included) are left
 * out: they would be sent verbatim, and a file may hold anything. Every call is answered: a call left without
 * its result (the conversation was saved mid-turn) gets one saying so, so the next request is well formed.
 */
function turns(v: unknown): Turn[] {
  const out: Turn[] = [];
  for (const t of Array.isArray(v) ? v : []) {
    if (!isObj(t)) continue;
    if (t.role === 'user' && s(t.text)) out.push({ role: 'user', text: t.text });
    else if (t.role === 'assistant' && s(t.text)) out.push({ role: 'assistant', text: t.text, calls: (Array.isArray(t.calls) ? t.calls : []).map(call).filter((c): c is Call => !!c) });
    else if (t.role === 'tool') { const r = (Array.isArray(t.results) ? t.results : []).map(result).filter((x): x is Result => !!x); if (r.length) out.push({ role: 'tool', results: r }); }
  }
  // Pair calls with results: drop results for calls that aren't there, add one for each call left unanswered.
  const fixed: Turn[] = [];
  for (let i = 0; i < out.length; i++) {
    const t = out[i]!;
    if (t.role === 'tool') continue;
    fixed.push(t);
    if (t.role !== 'assistant' || !t.calls.length) continue;
    const next = out[i + 1];
    const got = next?.role === 'tool' ? next.results : [];
    const ids = new Set(t.calls.map((c) => c.id));
    fixed.push({ role: 'tool', results: [
      ...got.filter((r) => ids.has(r.id)),
      ...t.calls.filter((c) => !got.some((r) => r.id === c.id)).map((c) => ({ id: c.id, content: 'stopped: the conversation was saved before this call finished', error: true })),
    ] });
  }
  return fixed;
}

const count = (v: unknown): number => (n(v) && v >= 0 ? v : 0);
function usage(v: unknown): Usage | null {
  if (!isObj(v) || !n(v.input) || !n(v.output)) return null;
  return { input: count(v.input), output: count(v.output), cacheRead: count(v.cacheRead), cacheWrite: count(v.cacheWrite), reasoning: count(v.reasoning), ...(n(v.cost) && v.cost >= 0 ? { cost: v.cost } : {}) };
}
/** The token meters, rebuilt field by field: `at` must point at one of the entries, or the record is dropped. */
function requests(v: unknown, entries: number): RequestRecord[] {
  const out: RequestRecord[] = [];
  for (const r of Array.isArray(v) ? v : []) {
    if (!isObj(r) || !Number.isInteger(r.at) || (r.at as number) < 0 || (r.at as number) > entries || !n(r.ms) || r.ms < 0) continue;
    out.push({ at: r.at as number, usage: usage(r.usage), model: s(r.model) ? r.model.slice(0, 120) : 'unknown', ms: r.ms, retries: Number.isInteger(r.retries) && (r.retries as number) >= 0 ? (r.retries as number) : 0 });
  }
  return out;
}

function one(v: unknown, now: number): Imported | null {
  if (!isObj(v) || v.format !== ONE) return null;
  const entries = (Array.isArray(v.entries) ? v.entries : []).map(entry).filter((e): e is Entry => !!e);
  if (!entries.length) return null;
  const created = n(v.created) ? v.created : now;
  const title = (s(v.title) ? v.title.replace(/\s+/g, ' ').trim().slice(0, 80) : '') || 'Imported conversation';
  return {
    title, created, updated: n(v.updated) ? v.updated : created,
    connectionName: s(v.connectionName) ? v.connectionName.slice(0, 80) : null,
    entries, history: turns(v.history), requests: requests(v.requests, entries.length),
  };
}

/**
 * Read conversations from a file's text (or its parsed JSON): one conversation or several.
 * Throws when it is not a conversation file or holds none that can be used.
 */
export function readConversations(input: string | unknown, now = Date.now()): Imported[] {
  let v: unknown = input;
  if (typeof input === 'string') {
    if (input.length > MAX_FILE_BYTES) throw new Error('not a wubl conversation: the file is too big');
    try { v = JSON.parse(input); } catch { throw new Error('not a wubl conversation: not JSON'); }
  }
  if (!isObj(v) || (v.format !== ONE && v.format !== MANY)) throw new Error('not a wubl conversation: no wubl-agent-conversation format');
  const list = v.format === MANY ? (Array.isArray(v.conversations) ? v.conversations : []) : [v];
  const out = list.slice(0, MAX_CONVERSATIONS).map((c) => one(c, now)).filter((c): c is Imported => !!c);
  if (!out.length) throw new Error('not a wubl conversation: it holds no messages');
  return out;
}

/** Lower-case text of the user's messages (what the list searches), and how many messages it shows. */
export function summaryOf(entries: readonly Entry[]): { search: string; messages: number } {
  const users = entries.filter((e) => e.kind === 'user').map((e) => (e as { text: string }).text);
  return { search: users.join(' \n').toLowerCase().slice(0, 4000), messages: entries.filter((e) => e.kind === 'user' || e.kind === 'text').length };
}
