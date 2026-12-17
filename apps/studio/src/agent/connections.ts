/**
 * Connections: named ways to reach a model (provider, key, model, endpoint, effort). Any number, several per
 * provider. A key is sealed by the vault when it is on, or kept as typed when it is off (as before connections).
 * The list itself (names, providers, models, endpoints) is not secret and lives in localStorage.
 */
import { provider, type ProviderId } from './providers.ts';
import type { Sealed, Vault, VaultState } from './vault.ts';
import { planAvailable, type PlanAccount } from './chatgpt.ts';
import type { MediaSetting } from './media.ts';
import type { Cap } from './capabilities.ts';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
export const COLORS = ['#FF6B1A', '#3D7BFF', '#1FD18A', '#FF3DA8', '#FFD21F', '#B4B4BE'] as const;

export type Secret = { readonly sealed: Sealed } | { readonly plain: string };
export interface Connection {
  readonly id: string;
  readonly name: string;
  readonly provider: ProviderId;
  /** Empty means the provider's default model. */
  readonly model: string;
  /** Empty means the provider's own API. */
  readonly baseURL: string;
  /** Claude only. */
  readonly effort: Effort;
  readonly color: string;
  readonly secret?: Secret;
  /** ChatGPT plan only: who signed in (no tokens: those are sealed in the desktop app's file). */
  readonly account?: PlanAccount;
  /** Which media the model may be sent (spectrograms, renders). Unset is `auto`: decided per model (agent/media.ts). */
  readonly media?: MediaSetting;
  /** What the person said the model can do, for providers that report nothing (agent/capabilities.ts). */
  readonly caps?: Partial<Record<Cap, 'yes' | 'no'>>;
  /** Roles besides being a chat agent: offered to the chat agent as a sub-agent, and/or used as a sound provider. */
  readonly roles?: { readonly sub?: boolean; readonly sound?: boolean };
  /** More models of this connection the chat agent may hand work to (the connection's own model always counts). */
  readonly subModels?: readonly string[];
}
export interface ConnectionsFile { readonly list: readonly Connection[]; readonly def: string | null }

export type Status = 'ready' | 'local' | 'locked' | 'nokey' | 'setup' | 'signin' | 'noplan' | 'desktop';
export const STATUS_LABEL: Record<Status, string> = { ready: 'READY', local: 'LOCAL', locked: 'LOCKED', nokey: 'NO KEY', setup: 'SET UP', signin: 'SIGN IN', noplan: 'NOT ALLOWED', desktop: 'DESKTOP APP' };

export const modelOf = (c: Connection): string => c.model || provider(c.provider).defaultModel;
export const hostOf = (c: Connection): string => (c.baseURL || provider(c.provider).baseURL).replace(/^https?:\/\//, '').replace(/\/.*$/, '');
const isLocalHost = (h: string): boolean => /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?)/.test(h);

/** Whether a connection can be used now, and if not, why. */
export function statusOf(c: Connection, vault: VaultState, plan: boolean = planAvailable()): Status {
  const p = provider(c.provider);
  if (p.signIn) {
    if (!plan) return 'desktop';
    if (!c.account?.signedIn) return 'signin';
    if (vault !== 'unlocked') return 'locked';
    if (!c.account.planUse) return 'noplan';
    return modelOf(c) ? 'ready' : 'setup';
  }
  if ((p.needsEndpoint && !c.baseURL) || !modelOf(c)) return 'setup';
  if (c.secret && 'sealed' in c.secret && vault !== 'unlocked') return 'locked';
  const needsKey = !p.keyless && !c.baseURL;
  if (needsKey && !c.secret) return 'nokey';
  return p.keyless && isLocalHost(hostOf(c)) ? 'local' : 'ready';
}
export const usable = (s: Status): boolean => s === 'ready' || s === 'local';

/** The key for a request, opened just before it is sent. Empty when the connection has none. */
export async function keyFor(c: Connection, vault: Vault): Promise<string> {
  if (!c.secret) return '';
  if ('plain' in c.secret) return c.secret.plain;
  return vault.open(c.id, c.secret.sealed);
}

/** The last four characters, for "•••• 8f3Q". Never more. */
export const keyHint = (c: Connection): string => (c.secret && 'plain' in c.secret ? c.secret.plain.slice(-4) : '');

export const newId = (): string => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function blank(p: ProviderId = 'anthropic', taken: readonly Connection[] = []): Connection {
  const base = provider(p).label.toLowerCase().replace(/ \(.*\)$/, '');
  let name = base;
  for (let i = 2; taken.some((c) => c.name === name); i++) name = `${base} ${i}`;
  return { id: newId(), name, provider: p, model: '', baseURL: '', effort: 'medium', color: COLORS[taken.length % COLORS.length]!, };
}

const FILE = 'wubl.connections';
const LEGACY = 'wubl.agent';

interface Legacy { provider?: string; keys?: Record<string, string>; models?: Record<string, string>; effort?: Effort; baseURL?: string; apiKey?: string; model?: string }

/**
 * Settings from before connections (one key per provider, one shared endpoint) become connections: one per
 * provider that had a key, plus the active provider when it needs none. Returns null when there were none.
 */
export function migrate(raw: Legacy): ConnectionsFile | null {
  const keys: Record<string, string> = { ...(raw.apiKey ? { anthropic: raw.apiKey } : {}), ...(raw.keys ?? {}) };
  const models: Record<string, string> = { ...(raw.model ? { anthropic: raw.model } : {}), ...(raw.models ?? {}) };
  const active = provider(raw.provider ?? 'anthropic').id;
  const ids = new Set(Object.keys(keys).filter((k) => keys[k]?.trim()).map((k) => provider(k).id));
  if (provider(active).keyless && (raw.baseURL || models[active])) ids.add(active);
  if (!ids.size) return null;
  const list: Connection[] = [];
  for (const p of ids) {
    const c = blank(p, list);
    list.push({
      ...c, model: models[p] ?? '', effort: raw.effort ?? 'medium',
      // The endpoint was shared by every provider: it belonged to the one in use.
      baseURL: p === active ? (raw.baseURL ?? '') : '',
      ...(keys[p]?.trim() ? { secret: { plain: keys[p]!.trim() } } : {}),
    });
  }
  return { list, def: list.find((c) => c.provider === active)?.id ?? list[0]!.id };
}

/** Load the connections, moving settings from before connections over (and deleting them) the first time. */
export function loadConnections(storage: Storage = localStorage): { file: ConnectionsFile; migrated: number } {
  try {
    const raw = storage.getItem(FILE);
    if (raw) return { file: JSON.parse(raw) as ConnectionsFile, migrated: 0 };
    const legacy = storage.getItem(LEGACY);
    if (legacy) {
      const file = migrate(JSON.parse(legacy) as Legacy) ?? { list: [], def: null };
      storage.setItem(FILE, JSON.stringify(file));
      storage.removeItem(LEGACY);
      return { file, migrated: file.list.filter((c) => c.secret).length };
    }
  } catch { /* unreadable: start empty */ }
  return { file: { list: [], def: null }, migrated: 0 };
}
export function saveConnections(f: ConnectionsFile, storage: Storage = localStorage): void { storage.setItem(FILE, JSON.stringify(f)); }

/** Seal every plain key (the vault was just turned on). */
export async function sealAll(f: ConnectionsFile, vault: Vault): Promise<ConnectionsFile> {
  const list = await Promise.all(f.list.map(async (c) => (c.secret && 'plain' in c.secret ? { ...c, secret: { sealed: await vault.seal(c.id, c.secret.plain) } } : c)));
  return { ...f, list };
}

/** Drop every sealed key (the vault was reset): the connections stay, without keys. */
export function dropSealed(f: ConnectionsFile): ConnectionsFile {
  return { ...f, list: f.list.map((c) => (c.secret && 'sealed' in c.secret ? (({ secret: _, ...rest }) => rest)(c) : c)) };
}
