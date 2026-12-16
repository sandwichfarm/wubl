/**
 * The AGENT view's state, kept outside the panel so conversations survive switching sidebar views: the
 * connections, the key vault, and the saved conversations (the open one, and any still running in the background).
 */
import type { Store } from '../state.svelte.ts';
import { openId } from '../library.ts';
import { Conversation } from './claude.ts';
import {
  blank, dropSealed, keyFor, loadConnections, saveConnections, sealAll, statusOf, usable,
  type Connection, type ConnectionsFile, type Status,
} from './connections.ts';
import { BUDGETS, ConvStore, idbConversations, titleOf, type Budget, type Cleared, type ConvMeta } from './conversations.ts';
import { readConversations, summaryOf, toBundle, toFile, type ConvFile, type Imported } from './conversation-file.ts';
import { desktopAgent, mcpWanted, setMcp } from './desktop.ts';
import { localVaultStorage, passkeysAvailable, Vault, VaultError, webAuthn, type LockAfter, type VaultState } from './vault.ts';
import { modelContext, setWebMcp, webMcpWanted } from './webmcp.ts';

export type View = 'chat' | 'list' | 'connections' | 'edit' | 'keys' | 'setup';
const BUDGET_KEY = 'wubl.agent.budget';
const SKIP_KEY = 'wubl.vault.skip';
const IDLE: Record<LockAfter, number> = { tab: Infinity, '15m': 15 * 60_000, '1h': 60 * 60_000 };

const loadBudget = (): Budget => { const v = localStorage.getItem(BUDGET_KEY); const n = v === 'auto' ? 'auto' : Number(v); return BUDGETS.includes(n as Budget) ? (n as Budget) : 50; };
const newConvId = (): string => `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export class AgentPanel {
  // ---- connections and keys
  conns = $state<ConnectionsFile>({ list: [], def: null });
  /** Keys moved over from the single-key settings of before, still to be protected (shown once). */
  migrated = $state(0);
  readonly vault = new Vault(localVaultStorage());
  vaultState = $state<VaultState>('off');
  lockAfter = $state<LockAfter>('tab');
  passkeys = $state(0);
  passkeyAvailable = $state(false);
  /** The person chose to keep keys unencrypted (asked again only from KEYS). */
  skipVault = $state(localStorage.getItem(SKIP_KEY) === '1');
  vaultError = $state('');
  vaultBusy = $state(false);

  // ---- conversations
  readonly convs: ConvStore;
  list = $state<ConvMeta[]>([]);
  current = $state.raw<Conversation>(null as unknown as Conversation);
  /** Bumped whenever a conversation changes. */
  version = $state(0);
  scope = $state<'project' | 'all'>('project');
  budget = $state<Budget>(loadBudget());
  cleared = $state<Cleared | null>(null);
  persisted = $state(false);
  usage = $state<{ usage: number; quota: number } | null>(null);
  private readonly live = new Map<string, Conversation>();
  private readonly saveTimers = new Map<string, ReturnType<typeof setTimeout>>();

  // ---- the panel
  view = $state<View>('chat');
  editing = $state<Connection | null>(null);

  // ---- outside agents (WebMCP in the browser, the MCP endpoint on desktop)
  readonly webMcpAvailable = modelContext() !== null;
  webMcp = $state(false);
  readonly desktop = desktopAgent() !== null;
  mcp = $state<{ url: string; token: string } | null>(null);
  connectError = $state('');

  private lastActive = Date.now();

  constructor(private readonly store: Store) {
    const { file, migrated } = loadConnections();
    this.conns = file;
    this.migrated = migrated;
    this.syncVault();
    this.convs = new ConvStore(idbConversations(), () => this.budget);
    this.current = this.fresh();
    if (!this.desktop) void passkeysAvailable().then((ok) => (this.passkeyAvailable = ok));
    for (const ev of ['pointerdown', 'keydown'] as const) addEventListener(ev, () => (this.lastActive = Date.now()), { capture: true, passive: true });
    setInterval(() => { if (this.vaultState === 'unlocked' && Date.now() - this.lastActive > IDLE[this.lockAfter]) this.lock(); }, 15_000);
  }

  // ------------------------------------------------------------ connections
  get connections(): readonly Connection[] { return this.conns.list; }
  conn(id: string | null | undefined): Connection | undefined { return this.conns.list.find((c) => c.id === id); }
  get defaultConn(): Connection | undefined { return this.conn(this.conns.def) ?? this.conns.list[0]; }
  status(c: Connection): Status { return statusOf(c, this.vaultState); }
  /** The connection the open conversation sends with: its own, else the default. */
  get active(): Connection | undefined { void this.version; return this.conn(this.current.meta.connection) ?? this.defaultConn; }
  /** The open conversation's connection was deleted. */
  get orphaned(): string | null { void this.version; const id = this.current.meta.connection; return id && !this.conn(id) ? (this.current.meta.connectionName ?? 'its connection') : null; }

  private writeConns(f: ConnectionsFile): void { this.conns = f; saveConnections(f); }

  use(id: string): void {
    const c = this.conn(id);
    if (!c) return;
    this.current.meta = { ...this.current.meta, connection: id, connectionName: c.name };
    this.touch(this.current);
  }

  newConnection(): void { this.editing = blank('anthropic', this.conns.list); this.view = 'edit'; }
  edit(id: string): void { this.editing = this.conn(id) ?? null; if (this.editing) this.view = 'edit'; }

  /** Save a connection from the form. `key` is a new key typed in (undefined: keep the one it has; '' removes it). */
  async saveConnection(c: Connection, key: string | undefined): Promise<void> {
    let next: Connection = c;
    if (key !== undefined) {
      const k = key.trim();
      if (!k) next = (({ secret: _, ...rest }) => rest)(c);
      else if (this.vaultState === 'off') next = { ...c, secret: { plain: k } };
      else if (this.vaultState === 'unlocked') next = { ...c, secret: { sealed: await this.vault.seal(c.id, k) } };
      else throw new VaultError('unlock the keys first');
    }
    const isNew = !this.conns.list.some((x) => x.id === c.id);
    const list = isNew ? [...this.conns.list, next] : this.conns.list.map((x) => (x.id === c.id ? next : x));
    this.writeConns({ list, def: this.conns.def && list.some((x) => x.id === this.conns.def) ? this.conns.def : next.id });
    // A connection just added is the one the open conversation goes on with.
    if (isNew || !this.conn(this.current.meta.connection)) this.use(next.id);
    this.version++;
  }

  deleteConnection(id: string): void {
    const list = this.conns.list.filter((c) => c.id !== id);
    this.writeConns({ list, def: this.conns.def === id ? (list[0]?.id ?? null) : this.conns.def });
    this.version++;
  }
  makeDefault(id: string): void { this.writeConns({ ...this.conns, def: id }); }
  duplicate(id: string): void {
    const c = this.conn(id);
    if (!c) return;
    const copy = { ...blank(c.provider, this.conns.list), ...c, id: blank().id, name: `${c.name} copy` };
    // A sealed key is bound to its connection id: the copy is re-sealed when unlocked, else starts without one.
    const sealed = c.secret && 'sealed' in c.secret;
    const add = (x: Connection) => this.writeConns({ ...this.conns, list: [...this.conns.list, x] });
    if (!sealed) { add(copy); return; }
    if (this.vaultState !== 'unlocked') { add((({ secret: _, ...rest }) => rest)(copy)); return; }
    void keyFor(c, this.vault).then(async (k) => add({ ...copy, secret: { sealed: await this.vault.seal(copy.id, k) } }));
  }
  move(id: string, by: number): void {
    const list = [...this.conns.list];
    const i = list.findIndex((c) => c.id === id), j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    this.writeConns({ ...this.conns, list });
  }
  /** The key of a connection, opened for TEST or the model list. */
  keyOf(c: Connection): Promise<string> { return keyFor(c, this.vault); }

  // ------------------------------------------------------------ keys
  private syncVault(): void {
    this.vaultState = this.vault.state;
    this.lockAfter = this.vault.lockAfter;
    this.passkeys = this.vault.passkeys;
  }
  get unprotected(): number { return this.conns.list.filter((c) => c.secret && 'plain' in c.secret).length; }

  private async guard(fn: () => Promise<void>): Promise<boolean> {
    this.vaultError = ''; this.vaultBusy = true;
    try { await fn(); return true; } catch (e) { this.vaultError = e instanceof Error ? e.message : String(e); return false; }
    finally { this.vaultBusy = false; this.syncVault(); this.version++; }
  }

  /** Turn encryption on and seal every key there is. */
  setup(pass: string, lockAfter: LockAfter, passkey: boolean): Promise<boolean> {
    return this.guard(async () => {
      await this.vault.setup(pass, { lockAfter, ...(passkey ? { passkey: webAuthn } : {}) });
      this.writeConns(await sealAll(this.conns, this.vault));
      this.migrated = 0;
      this.lastActive = Date.now();
      this.view = 'chat';
    });
  }
  unlock(pass: string): Promise<boolean> { return this.guard(async () => { await this.vault.unlock(pass); await this.sealStragglers(); this.lastActive = Date.now(); }); }
  unlockWithPasskey(): Promise<boolean> { return this.guard(async () => { await this.vault.unlockWithPasskey(webAuthn); await this.sealStragglers(); this.lastActive = Date.now(); }); }
  addPasskey(pass: string): Promise<boolean> { return this.guard(() => this.vault.addPasskey(pass, webAuthn)); }
  changePassphrase(old: string, next: string): Promise<boolean> { return this.guard(() => this.vault.changePassphrase(old, next)); }
  setLockAfter(l: LockAfter): void { this.vault.setLockAfter(l); this.syncVault(); }
  skip(): void { this.skipVault = true; localStorage.setItem(SKIP_KEY, '1'); this.migrated = 0; this.view = 'chat'; }

  /** Lock now: running turns stop first, then the vault key is dropped from memory. */
  lock(): void {
    for (const c of [this.current, ...this.live.values()]) c.stop();
    this.vault.lock();
    this.syncVault();
    this.version++;
  }

  /** Forgot the passphrase: the encrypted keys go; connections, models and conversations stay. */
  reset(): void {
    for (const c of [this.current, ...this.live.values()]) c.stop();
    this.vault.reset();
    this.writeConns(dropSealed(this.conns));
    this.syncVault();
    this.version++;
  }

  /** A key saved as plain text while the vault was on (an older tab, say) is sealed on unlock. */
  private async sealStragglers(): Promise<void> { if (this.unprotected) this.writeConns(await sealAll(this.conns, this.vault)); }

  // ------------------------------------------------------------ conversations
  private fresh(): Conversation {
    const t = Date.now();
    const def = this.defaultConn;
    const meta: ConvMeta = {
      id: newConvId(), title: 'New conversation', connection: def?.id ?? null, connectionName: def?.name ?? null, project: openId(), projectName: this.store.project?.name ?? '',
      created: t, updated: t, used: t, pinned: false, messages: 0, bytes: 0, search: '',
    };
    return new Conversation(this.store, meta, null, (c) => this.touch(c));
  }

  /** Something in a conversation changed: redraw, and save soon (at once when a turn just ended). */
  private touch(c: Conversation): void {
    this.version++;
    if (!c.entries.length) return;
    clearTimeout(this.saveTimers.get(c.id));
    const now = !c.busy;
    this.saveTimers.set(c.id, setTimeout(() => { this.saveTimers.delete(c.id); void this.save(c); }, now ? 0 : 400));
    if (now && c !== this.current) this.live.delete(c.id);
  }

  async save(c: Conversation = this.current): Promise<void> {
    if (!c.entries.length) return;
    const t = Date.now();
    const users = c.entries.filter((e) => e.kind === 'user').map((e) => (e as { text: string }).text);
    c.meta = {
      ...c.meta, updated: t, used: t,
      title: c.meta.title === 'New conversation' && users[0] ? titleOf(users[0]) : c.meta.title,
      messages: c.entries.filter((e) => e.kind === 'user' || e.kind === 'text').length,
      search: users.join(' \n').toLowerCase().slice(0, 4000),
      connectionName: this.conn(c.meta.connection)?.name ?? c.meta.connectionName ?? null,
    };
    try {
      const keep = new Set([this.current.id, ...[...this.live.values()].filter((x) => x.busy).map((x) => x.id)]);
      const cleared = await this.convs.save(c.meta, c.body(), keep);
      if (cleared.count) this.cleared = { count: (this.cleared?.count ?? 0) + cleared.count, bytes: (this.cleared?.bytes ?? 0) + cleared.bytes, titles: [...(this.cleared?.titles ?? []), ...cleared.titles] };
      if (!this.persisted) this.persisted = (await navigator.storage?.persist?.().catch(() => false)) ?? false;
    } catch (e) {
      this.store.flash(`could not save the conversation: ${e instanceof Error ? e.message : String(e)}`);
    }
    await this.refresh();
    // The title may have just been taken from the first message: redraw the header.
    this.version++;
  }

  async refresh(): Promise<void> {
    try { this.list = await this.convs.list(); } catch { this.list = []; }
    try { const e = await navigator.storage?.estimate?.(); this.usage = e ? { usage: e.usage ?? 0, quota: e.quota ?? 0 } : null; } catch { this.usage = null; }
    try { this.persisted = (await navigator.storage?.persisted?.()) ?? false; } catch { /* not offered */ }
  }

  /** Conversations for the list: this project's (or all), newest first. */
  get shown(): ConvMeta[] {
    const here = openId();
    return this.list.filter((m) => !m.cleared && (this.scope === 'all' || m.project === here)).sort((a, b) => b.updated - a.updated);
  }
  get tombstones(): ConvMeta[] { return this.list.filter((m) => m.cleared).sort((a, b) => b.cleared! - a.cleared!); }
  get bytesUsed(): number { return this.list.filter((m) => !m.cleared).reduce((s, m) => s + m.bytes, 0); }
  running(id: string): boolean { void this.version; return (this.live.get(id) ?? (this.current.id === id ? this.current : null))?.busy ?? false; }
  /** Some conversation, open or in the background, has a turn running. */
  get working(): boolean { void this.version; return this.current.busy || [...this.live.values()].some((c) => c.busy); }

  newConversation(): void {
    this.park();
    this.current = this.fresh();
    this.view = 'chat';
    this.version++;
  }

  async open(id: string): Promise<void> {
    if (id === this.current.id) { this.view = 'chat'; return; }
    const live = this.live.get(id);
    if (live) { this.park(); this.current = live; this.live.delete(id); this.view = 'chat'; this.version++; return; }
    const meta = this.list.find((m) => m.id === id);
    if (!meta || meta.cleared) return;
    const body = await this.convs.body(id);
    this.park();
    this.current = new Conversation(this.store, { ...meta, used: Date.now() }, body, (c) => this.touch(c));
    await this.convs.update(this.current.meta);
    this.view = 'chat';
    this.version++;
  }

  /** Leave the open conversation: one still running keeps going in the background. */
  private park(): void { if (this.current?.busy) this.live.set(this.current.id, this.current); }

  async rename(id: string, title: string): Promise<void> {
    const t = title.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!t) return;
    await this.patch(id, { title: t });
  }
  async pin(id: string, pinned: boolean): Promise<void> { await this.patch(id, { pinned }); }
  private async patch(id: string, p: Partial<ConvMeta>): Promise<void> {
    const c = [this.current, ...this.live.values()].find((x) => x.id === id);
    if (c) { c.meta = { ...c.meta, ...p }; if (c.entries.length) await this.save(c); }
    else { const m = this.list.find((x) => x.id === id); if (m) await this.convs.update({ ...m, ...p }); await this.refresh(); }
    this.version++;
  }
  async remove(id: string): Promise<void> {
    this.live.get(id)?.stop();
    this.live.delete(id);
    await this.convs.delete(id);
    if (this.current.id === id) this.current = this.fresh();
    await this.refresh();
    this.version++;
  }
  /** A conversation as a file: the open or running one as it is now, others as saved. */
  async fileOf(id: string): Promise<ConvFile | null> {
    const live = [this.current, ...this.live.values()].find((c) => c.id === id);
    const m = live?.meta ?? this.list.find((x) => x.id === id);
    if (!m || m.cleared) return null;
    const body = live ? live.body() : await this.convs.body(id);
    return body?.entries.length ? toFile(m, body) : null;
  }
  async exportJson(id: string): Promise<string> { return JSON.stringify(await this.fileOf(id), null, 1); }
  /** Several conversations in one file (EXPORT in the list: the ones it shows). */
  async exportMany(ids: readonly string[]): Promise<{ json: string; count: number }> {
    const files = (await Promise.all(ids.map((id) => this.fileOf(id)))).filter((f): f is ConvFile => !!f);
    return { json: JSON.stringify(toBundle(files), null, 1), count: files.length };
  }
  /** Every conversation of a project, for its song file. */
  async projectFiles(project: string | null): Promise<ConvFile[]> {
    await this.refresh();
    const ids = new Set([...this.list.filter((m) => !m.cleared && m.project === project).map((m) => m.id), ...[this.current, ...this.live.values()].filter((c) => c.meta.project === project && c.entries.length).map((c) => c.id)]);
    const files = (await Promise.all([...ids].map((id) => this.fileOf(id)))).filter((f): f is ConvFile => !!f);
    return files.sort((a, b) => a.created - b.created);
  }

  /**
   * Keep conversations read from a file (checked by readConversations) as new ones here: each gets a new id, this
   * profile's default connection and the given project (the open one when none is given). Returns how many.
   */
  async keep(list: readonly Imported[], project: { id: string | null; name: string } = { id: openId(), name: this.store.project?.name ?? '' }): Promise<number> {
    const def = this.defaultConn;
    let kept = 0;
    for (const c of list) {
      const t = Date.now();
      const meta: ConvMeta = {
        id: newConvId(), title: c.title, connection: def?.id ?? null, connectionName: def?.name ?? c.connectionName,
        project: project.id, projectName: project.name, created: c.created, updated: c.updated, used: t, pinned: false, bytes: 0, ...summaryOf(c.entries),
      };
      const keep = new Set([this.current.id, ...[...this.live.values()].filter((x) => x.busy).map((x) => x.id)]);
      const cleared = await this.convs.save(meta, { id: meta.id, entries: c.entries, history: c.history, requests: c.requests }, keep);
      if (cleared.count) this.cleared = { count: (this.cleared?.count ?? 0) + cleared.count, bytes: (this.cleared?.bytes ?? 0) + cleared.bytes, titles: [...(this.cleared?.titles ?? []), ...cleared.titles] };
      kept++;
    }
    await this.refresh();
    this.version++;
    return kept;
  }
  /** IMPORT in the list: conversation files (one or several each) into this project. */
  async importFiles(files: readonly Blob[]): Promise<{ kept: number; failed: string[] }> {
    let kept = 0;
    const failed: string[] = [];
    for (const f of files) {
      try { kept += await this.keep(readConversations(await f.text())); } catch (e) { failed.push(`${(f as File).name ?? 'file'}: ${e instanceof Error ? e.message : String(e)}`); }
    }
    return { kept, failed };
  }
  setBudget(b: Budget): void { this.budget = b; localStorage.setItem(BUDGET_KEY, String(b)); void this.save(); }
  async askPersist(): Promise<void> { this.persisted = (await navigator.storage?.persist?.().catch(() => false)) ?? false; }

  // ------------------------------------------------------------ sending
  /** Why the open conversation cannot send right now, or null. */
  get blocked(): string | null {
    void this.version;
    const c = this.active;
    if (!c) return 'Add a connection first.';
    const s = this.status(c);
    if (s === 'locked') return 'locked';
    if (s === 'nokey') return `${c.name} has no API key yet.`;
    if (s === 'setup') return `${c.name} needs an endpoint and a model.`;
    return null;
  }

  async send(text: string): Promise<void> {
    const c = this.active;
    if (!c || !usable(this.status(c)) || this.current.busy || !text.trim()) return;
    let key: string;
    try { key = await this.keyOf(c); } catch (e) { this.store.flash(e instanceof Error ? e.message : String(e)); return; }
    await this.current.send(text, c, key);
  }

  // ------------------------------------------------------------ outside agents
  async toggleWebMcp(on: boolean): Promise<void> {
    this.connectError = '';
    try { this.webMcp = await setWebMcp(this.store, on); } catch (e) { this.webMcp = false; this.connectError = e instanceof Error ? e.message : String(e); }
  }

  async toggleMcp(on: boolean): Promise<void> {
    this.connectError = '';
    try { this.mcp = await setMcp(this.store, on); } catch (e) { this.mcp = null; this.connectError = e instanceof Error ? e.message : String(e); }
  }

  /** Restore what the user had turned on last time, and the conversation list. */
  async restore(): Promise<void> {
    void this.refresh();
    if (this.webMcpAvailable && webMcpWanted()) await this.toggleWebMcp(true);
    if (this.desktop && mcpWanted()) await this.toggleMcp(true);
  }
}

let panel: AgentPanel | null = null;
export function agentPanel(store: Store): AgentPanel { return (panel ??= new AgentPanel(store)); }
