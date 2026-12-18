/**
 * The AGENT view's state, kept outside the panel so conversations survive switching sidebar views: the
 * connections, the key vault, and the saved conversations (the open one, and any still running in the background).
 */
import type { Store } from '../state.svelte.ts';
import { openId } from '../library.ts';
import { Conversation, type PlanAuth } from './claude.ts';
import {
  authorizeUrl, chatgptBridge, exchange, fetchJwks, newAttempt, PlanError, planAllowed, planModels, PlanSession, readCallback, revoke, verifyIdToken,
  type PlanAccount, type PlanModel, type TokenSet,
} from './chatgpt.ts';
import { listModelInfo, provider } from './providers.ts';
import { capsOf, infoOf, rememberInfo, soundKindOf, canSound, type CapsView } from './capabilities.ts';
import { loadTeam, membersOf, saveTeam, setDelegateHost, type Member, type TeamSettings } from './delegate.ts';
import { LlmSoundProvider } from '../sound/llm.ts';
import type { Sealed } from './vault.ts';
import {
  blank, dropSealed, keyFor, modelOf, loadConnections, saveConnections, sealAll, statusOf, usable,
  type Connection, type ConnectionsFile, type Status,
} from './connections.ts';
import { BUDGETS, ConvStore, idbConversations, titleOf, type Budget, type Cleared, type ConvMeta } from './conversations.ts';
import { readConversations, summaryOf, toBundle, toFile, type ConvFile, type Imported } from './conversation-file.ts';
import { desktopAgent, mcpWanted, setMcp } from './desktop.ts';
import { passkeysAvailable, VaultError, webAuthn, type LockAfter, type VaultMode, type VaultState } from './vault.ts';
import { dropNostrKeys, nostrKeyCount, startVault, vault } from '../secrets.ts';
import { modelContext, setWebMcp, webMcpWanted } from './webmcp.ts';

export type View = 'chat' | 'list' | 'connections' | 'edit' | 'keys' | 'setup';
const BUDGET_KEY = 'wubl.agent.budget';
/** The one-time "You're using your ChatGPT plan" confirmation was seen. */
const WELCOMED_KEY = 'wubl.chatgpt.welcomed';
/** Sealed with this additional data, so a sealed sign-in cannot pass for an API key or move to another connection. */
const planAad = (id: string): string => `${id}:chatgpt-plan`;
const SKIP_KEY = 'wubl.vault.skip';
const IDLE: Record<LockAfter, number> = { tab: Infinity, '15m': 15 * 60_000, '1h': 60 * 60_000 };

const loadBudget = (): Budget => { const v = localStorage.getItem(BUDGET_KEY); const n = v === 'auto' ? 'auto' : Number(v); return BUDGETS.includes(n as Budget) ? (n as Budget) : 50; };
const newConvId = (): string => `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export class AgentPanel {
  // ---- connections and keys
  conns = $state<ConnectionsFile>({ list: [], def: null });
  /** Keys moved over from the single-key settings of before, still to be protected (shown once). */
  migrated = $state(0);
  /** The studio's one vault (secrets.ts): API keys, the ChatGPT sign-in, sound provider keys and a nostr key. */
  readonly vault = vault;
  vaultState = $state<VaultState>('off');
  /** How the vault key is kept: by this computer's keystore (nothing to type) or under a passphrase. */
  vaultMode = $state<VaultMode>('passphrase');
  /** The desktop app is still asking the system keystore: nothing is locked or unprotected yet. */
  vaultOpening = $state(false);
  /** A passphrase vault on a computer with a keystore: the next unlock moves the keys there, for good. */
  vaultMoving = $state(false);
  /** The keystore vault could not be opened, and why. */
  vaultUnavailable = $state<string | null>(null);
  /** What was just brought into the system keystore (shown once): a passphrase vault, and keys kept as typed. */
  moved = $state<{ passphrase: boolean; plain: number } | null>(null);
  nostrKeys = $state(0);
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

  // ---- ChatGPT plan (desktop only)
  /** Live tokens per connection, opened from the sealed file; dropped on lock. */
  private readonly sessions = new Map<string, PlanSession>();
  /** A sign-in in progress: its authorize URL (OPEN AGAIN, COPY LINK) and connection. */
  signing = $state<{ conn: string; url: string } | null>(null);
  planError = $state('');
  /** Shown once, the first time plan usage is on. */
  welcome = $state(false);
  /** Connections whose plan usage limit was reached: paused until the person sends again. */
  paused = $state<string[]>([]);
  /** The last sign-out: whether OpenAI confirmed the revoke. */
  signedOut = $state<{ conn: string; confirmed: boolean } | null>(null);
  planModelList = $state<PlanModel[]>([]);
  /** Why the model list is empty, when loading it failed. */
  planModelsError = $state('');

  // ---- the team: who the chat agent may hand work to (agent/delegate.ts)
  team = $state<TeamSettings>(loadTeam());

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
    this.vault.subscribe(() => this.vaultChanged());
    // The desktop's system keystore opens the vault without a question; keys kept as typed are sealed right after.
    this.vaultOpening = !!window.wublKeystore;
    void startVault().finally(() => { this.vaultOpening = false; this.vaultChanged(); });
    this.convs = new ConvStore(idbConversations(), () => this.budget);
    this.current = this.fresh();
    if (!this.desktop) void passkeysAvailable().then((ok) => (this.passkeyAvailable = ok));
    for (const ev of ['pointerdown', 'keydown'] as const) addEventListener(ev, () => (this.lastActive = Date.now()), { capture: true, passive: true });
    setInterval(() => { if (this.vaultState === 'unlocked' && Date.now() - this.lastActive > IDLE[this.lockAfter]) this.lock(); }, 15_000);
    setDelegateHost({
      members: () => this.members,
      team: () => this.team,
      open: (c) => (provider(c.provider).signIn ? this.planAuth(c) : this.keyOf(c)),
      changed: () => this.version++,
    });
    this.syncSound();
    void this.learnModels();
  }

  // ------------------------------------------------------------ capabilities, team and sound

  /** What a connection's model (its own, or another of its models) can do, and where each answer came from. */
  capsOf(c: Connection, model: string = modelOf(c)): CapsView { void this.version; return capsOf(c, model); }
  /** Everyone the chat agent may hand work to now: connections on the TEAM that can be used. */
  get members(): Member[] {
    void this.version;
    return membersOf(this.conns.list.filter((c) => usable(this.status(c))), (c, m) => capsOf(c, m).caps, (c, m) => soundKindOf(infoOf(c.provider, c.baseURL, m)));
  }
  setTeam(patch: Partial<TeamSettings>): void { this.team = { ...this.team, ...patch }; saveTeam(this.team); }
  /** Put a connection on the TEAM or take it off; offer it as a sound provider or not. */
  setRole(id: string, role: 'sub' | 'sound', on: boolean): void {
    this.writeConns({ ...this.conns, list: this.conns.list.map((c) => (c.id === id ? { ...c, roles: { ...c.roles, [role]: on } } : c)) });
    this.version++;
  }

  /** Connections whose model makes sound and that are offered as sound providers become SAMPLES › GENERATE providers. */
  private syncSound(): void {
    const list: LlmSoundProvider[] = [];
    for (const c of this.conns.list) {
      const info = infoOf(c.provider, c.baseURL, modelOf(c));
      const kind = soundKindOf(info);
      if (!(c.roles?.sound || c.roles?.sub) || !kind || !info || !canSound(capsOf(c, modelOf(c), info).caps)) continue;
      list.push(new LlmSoundProvider({ connection: c.id, name: c.name, kind, info, baseURL: c.baseURL || provider(c.provider).baseURL, key: () => this.keyOf(c) }));
    }
    this.store.sound?.setConnectionProviders(list);
  }

  /**
   * OpenRouter's model list is public: read what it says about the models in use, once per visit even when known from
   * an earlier one (a model can gain audio, and a "latest" alias can move to another model). Runs at start,
   * after a connection is saved, and while a form shows a model it doesn't know (`extra`), so a model picked after
   * the app started isn't left "not known to make sound".
   */
  private learning: Promise<void> | null = null;
  private readonly asked = new Set<string>();
  /** Endpoints whose list was read this visit. */
  private readonly listed = new Set<string>();
  learnModels(extra: readonly Connection[] = []): Promise<void> {
    return (this.learning ??= this.learnNow(extra).finally(() => { this.learning = null; }));
  }
  private async learnNow(extra: readonly Connection[]): Promise<void> {
    // Each unknown model is asked about once per visit: one OpenRouter doesn't list (or a failed fetch) isn't retried in a loop.
    const fresh = (c: Connection, m: string): boolean => !(this.listed.has(c.baseURL) && infoOf(c.provider, c.baseURL, m)) && !this.asked.has(`${c.baseURL}|${m}`);
    const or = [...this.conns.list, ...extra].filter((c) => c.provider === 'openrouter' && [modelOf(c), ...(c.subModels ?? [])].some((m) => fresh(c, m)));
    for (const c of or) for (const m of [modelOf(c), ...(c.subModels ?? [])]) this.asked.add(`${c.baseURL}|${m}`);
    for (const base of new Set(or.map((c) => c.baseURL))) {
      try { rememberInfo('openrouter', base, await listModelInfo(provider('openrouter'), '', base)); this.listed.add(base); } catch { /* offline: stays as it was */ }
    }
    if (or.length) { this.syncSound(); this.version++; }
  }
  /** The model list a form fetched: keep what it says about each model. */
  learned(c: Connection, list: Parameters<typeof rememberInfo>[2]): void { rememberInfo(c.provider, c.baseURL, list); this.syncSound(); this.version++; }

  // ------------------------------------------------------------ connections
  get connections(): readonly Connection[] { return this.conns.list; }
  conn(id: string | null | undefined): Connection | undefined { return this.conns.list.find((c) => c.id === id); }
  get defaultConn(): Connection | undefined { return this.conn(this.conns.def) ?? this.conns.list[0]; }
  status(c: Connection): Status { return statusOf(c, this.vaultState); }
  /** The connection the open conversation sends with: its own, else the default. */
  get active(): Connection | undefined { void this.version; return this.conn(this.current.meta.connection) ?? this.defaultConn; }
  /** The open conversation's connection was deleted. */
  get orphaned(): string | null { void this.version; const id = this.current.meta.connection; return id && !this.conn(id) ? (this.current.meta.connectionName ?? 'its connection') : null; }

  private writeConns(f: ConnectionsFile): void { this.conns = f; saveConnections(f); this.syncSound(); void this.learnModels(); }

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
    const gone = this.conn(id);
    if (gone?.account?.signedIn) void this.signOut(gone);
    const list = this.conns.list.filter((c) => c.id !== id);
    this.writeConns({ list, def: this.conns.def === id ? (list[0]?.id ?? null) : this.conns.def });
    this.version++;
  }
  makeDefault(id: string): void { this.writeConns({ ...this.conns, def: id }); }
  duplicate(id: string): void {
    const c = this.conn(id);
    if (!c) return;
    const copy = { ...blank(c.provider, this.conns.list), ...c, id: blank().id, name: `${c.name} copy` };
    // A ChatGPT sign-in belongs to its connection: the copy signs in on its own.
    if (c.account) { const { account: _a, ...rest } = copy; this.writeConns({ ...this.conns, list: [...this.conns.list, rest] }); return; }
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
    this.vaultMode = this.vault.mode;
    this.vaultMoving = this.vault.moving;
    this.vaultUnavailable = this.vault.unavailable;
    this.lockAfter = this.vault.lockAfter;
    this.passkeys = this.vault.passkeys;
    this.nostrKeys = nostrKeyCount();
  }
  get unprotected(): number { return this.conns.list.filter((c) => c.secret && 'plain' in c.secret).length; }
  /** Every secret the vault holds: API keys, ChatGPT sign-ins, sound provider keys and nostr keys. */
  get sealedCount(): number {
    void this.version;
    return this.conns.list.filter((c) => (c.secret && 'sealed' in c.secret) || c.account?.signedIn).length + (this.store.sound?.sealedCount ?? 0) + this.nostrKeys;
  }

  /** The vault changed, here or elsewhere (the sign-in dialog unlocks it too). */
  private vaultChanged(): void {
    const was = this.vaultState;
    this.syncVault();
    if (this.vaultState !== 'unlocked') this.sessions.clear();
    if (this.vaultState === 'unlocked' && (was !== 'unlocked' || this.unprotected)) void this.protect();
    this.version++;
  }

  /**
   * The vault is open: seal what is still kept as typed (connections and sound providers). With the system keystore
   * this is how keys from before it move in, so it is said once (`moved`).
   */
  private protect(): Promise<void> { return (this.protecting = this.protecting.then(() => this.protectNow())); }
  private protecting: Promise<void> = Promise.resolve();
  private async protectNow(): Promise<void> {
    const passphrase = this.vault.moved;
    this.vault.moved = false;
    let plain = 0;
    try {
      plain = this.unprotected;
      if (plain) this.writeConns(await sealAll(this.conns, this.vault));
      plain += (await this.store.sound?.protect()) ?? 0;
    } catch { /* still locked or mid-reset: the next change tries again */ }
    if (this.vaultMode === 'keystore' && (passphrase || plain)) {
      this.moved = { passphrase: passphrase || !!this.moved?.passphrase, plain: plain + (this.moved?.plain ?? 0) };
      this.migrated = 0;
    }
    this.syncVault();
    this.version++;
  }

  private async guard(fn: () => Promise<void>): Promise<boolean> {
    this.vaultError = ''; this.vaultBusy = true;
    try { await fn(); return true; } catch (e) { this.vaultError = e instanceof Error ? e.message : String(e); return false; }
    finally { this.vaultBusy = false; this.syncVault(); this.version++; }
  }

  /** Turn encryption on and seal every key there is. */
  setup(pass: string, lockAfter: LockAfter, passkey: boolean, stay = false): Promise<boolean> {
    return this.guard(async () => {
      await this.vault.setup(pass, { lockAfter, ...(passkey ? { passkey: webAuthn } : {}) });
      await this.protect();
      this.migrated = 0;
      this.lastActive = Date.now();
      if (!stay) this.view = 'chat';
    });
  }
  unlock(pass: string): Promise<boolean> { return this.guard(async () => { await this.vault.unlock(pass); await this.protect(); this.lastActive = Date.now(); }); }
  unlockWithPasskey(): Promise<boolean> { return this.guard(async () => { await this.vault.unlockWithPasskey(webAuthn); await this.protect(); this.lastActive = Date.now(); }); }
  addPasskey(pass: string): Promise<boolean> { return this.guard(() => this.vault.addPasskey(pass, webAuthn)); }
  changePassphrase(old: string, next: string): Promise<boolean> { return this.guard(() => this.vault.changePassphrase(old, next)); }
  setLockAfter(l: LockAfter): void { this.vault.setLockAfter(l); this.syncVault(); }
  skip(): void { this.skipVault = true; localStorage.setItem(SKIP_KEY, '1'); this.migrated = 0; this.view = 'chat'; }

  /** Lock now: running turns stop first, then the vault key is dropped from memory. A keystore vault has no lock. */
  lock(): void {
    if (this.vaultMode === 'keystore') return;
    for (const c of [this.current, ...this.live.values()]) c.stop();
    this.vault.lock();
    this.sessions.clear();
    this.syncVault();
    this.version++;
  }

  /**
   * Forgot the passphrase (or the keystore lost the key): everything the vault sealed goes, a nostr key kept on this
   * computer included; connections, models and conversations stay. With a system keystore a new, empty vault is ready
   * at once.
   */
  reset(): void {
    for (const c of [this.current, ...this.live.values()]) c.stop();
    this.sessions.clear();
    for (const c of this.conns.list) if (c.account?.signedIn) void chatgptBridge()?.write(c.id, null);
    this.writeConns({ ...dropSealed(this.conns), list: dropSealed(this.conns).list.map((c) => (c.account ? { ...c, account: { ...c.account, signedIn: false } } : c)) });
    this.store.sound?.dropSealed();
    dropNostrKeys();
    this.moved = null;
    void this.vault.reset().finally(() => { this.syncVault(); this.version++; });
    this.syncVault();
    this.version++;
  }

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
    if (s === 'setup') return `${c.name} needs ${provider(c.provider).signIn ? 'a model' : 'an endpoint and a model'}.`;
    if (s === 'signin') return `${c.name}: sign in with ChatGPT first.`;
    if (s === 'noplan') return `${c.name}: plan usage isn't allowed for this sign-in.`;
    if (s === 'desktop') return 'ChatGPT plan works in the wubl desktop app.';
    return null;
  }

  async send(text: string): Promise<void> {
    const c = this.active;
    if (!c || !usable(this.status(c)) || this.current.busy || !text.trim()) return;
    let key: string | PlanAuth;
    try { key = provider(c.provider).signIn ? await this.planAuth(c) : await this.keyOf(c); } catch (e) { this.store.flash(e instanceof Error ? e.message : String(e)); return; }
    this.paused = this.paused.filter((x) => x !== c.id);
    const conv = this.current;
    if (!conv.entries.length) {
      // The first project's ID can arrive after the chat panel opens.
      await this.store.projectReady;
      if (!conv.entries.length) conv.meta = { ...conv.meta, project: openId(), projectName: this.store.project.name };
    }
    await conv.send(text, c, key);
    const last = conv.entries.at(-1);
    if (last?.kind === 'error' && last.plan === 'limit') this.paused = [...this.paused, c.id];
    if (last?.kind === 'error' && last.plan === 'signin') await this.endSession(c);
  }

  // ------------------------------------------------------------ ChatGPT plan

  /** The connection's live tokens: opened from its sealed file the first time after an unlock. */
  async planAuth(c: Connection): Promise<PlanAuth> {
    const live = this.sessions.get(c.id);
    if (live) return live;
    const bridge = chatgptBridge();
    if (!bridge) throw new Error('ChatGPT plan works in the wubl desktop app.');
    if (!c.account?.signedIn) throw new Error(`${c.name}: sign in with ChatGPT first.`);
    const rec = (await bridge.read(c.id)) as { v?: number; sealed?: Sealed } | null;
    if (!rec?.sealed) { await this.endSession(c); throw new Error(`${c.name}: the ChatGPT sign-in is missing. Sign in again.`); }
    const set = JSON.parse(await this.vault.open(planAad(c.id), rec.sealed)) as TokenSet;
    const s = new PlanSession(set, c.account.clientId, (next) => this.persistTokens(c.id, next));
    this.sessions.set(c.id, s);
    return s;
  }

  private async persistTokens(id: string, set: TokenSet): Promise<void> {
    const bridge = chatgptBridge();
    if (!bridge) throw new Error('no desktop bridge');
    await bridge.write(id, { v: 1, sealed: await this.vault.seal(planAad(id), JSON.stringify(set)) });
  }

  private setAccount(id: string, account: PlanAccount | undefined, patch: Partial<Connection> = {}): void {
    const list = this.conns.list.map((x) => (x.id === id ? { ...x, ...patch, ...(account ? { account } : {}) } : x));
    this.writeConns({ ...this.conns, list });
    this.version++;
  }

  /** The tokens are no longer usable (refresh refused, file gone): forget them, keep the account and its client id. */
  async endSession(c: Connection): Promise<void> {
    this.sessions.delete(c.id);
    await chatgptBridge()?.write(c.id, null);
    const now = this.conn(c.id);
    if (now?.account) this.setAccount(c.id, { ...now.account, signedIn: false });
  }

  /**
   * Continue with ChatGPT: register (first time) or reauthorize in the system browser, check the reply and the ID
   * token, keep the tokens sealed, and pick the first model of the account's catalog when none is set. `c` may be a
   * connection not saved yet (the NEW CONNECTION form): it is saved on success. `consent` asks for plan usage again.
   */
  async signIn(c: Connection, opts: { consent?: boolean } = {}): Promise<boolean> {
    this.planError = '';
    this.signedOut = null;
    const bridge = chatgptBridge();
    if (!bridge) { this.planError = 'ChatGPT plan works in the wubl desktop app.'; return false; }
    if (this.vaultOpening) await startVault();
    if (this.vaultState === 'off') { this.planError = 'Choose a passphrase first: the ChatGPT sign-in is encrypted with it.'; return false; }
    if (this.vaultState !== 'unlocked') { this.planError = 'Unlock your keys first.'; return false; }
    const prev = c.account;
    try {
      const host = await bridge.host();
      const port = await bridge.listen();
      const attempt = await newAttempt(port, prev?.clientId ?? null);
      const url = authorizeUrl(attempt, host, { ...(prev?.email ? { loginHint: prev.email } : {}), ...(opts.consent ? { consent: true } : {}) });
      this.signing = { conn: c.id, url };
      const q = await bridge.open(url);
      const { code, clientId } = readCallback(q, attempt);
      const set = await exchange(code, clientId, attempt);
      const claims = await verifyIdToken(set.idToken, { clientId, nonce: attempt.nonce, jwks: await fetchJwks() });
      if (prev?.sub && prev.sub !== claims.sub) throw new PlanError(`That is a different ChatGPT account than ${prev.email || 'this connection\'s'}. Add another connection for it.`, 'invalid');
      const planUse = planAllowed(set.scopes);
      await this.persistTokens(c.id, set);
      this.sessions.set(c.id, new PlanSession(set, clientId, (next) => this.persistTokens(c.id, next)));
      const account: PlanAccount = { clientId, sub: claims.sub, email: claims.email, signedIn: true, planUse };
      let model = c.model;
      if (planUse) {
        try { this.planModelList = await planModels(set.access); this.planModelsError = ''; } catch (e) { this.planModelList = []; this.planModelsError = e instanceof Error ? e.message : String(e); }
        if (!model || !this.planModelList.some((m) => m.slug === model)) model = this.planModelList[0]?.slug ?? model;
      }
      const saved = { ...c, model, account };
      if (this.conn(c.id)) this.setAccount(c.id, account, { model });
      else await this.saveConnection(saved, undefined);
      if (planUse && localStorage.getItem(WELCOMED_KEY) !== '1') this.welcome = true;
      return true;
    } catch (e) {
      this.planError = e instanceof Error ? e.message : String(e);
      return false;
    } finally {
      this.signing = null;
    }
  }

  cancelSignIn(): void { void chatgptBridge()?.cancel(); }
  reopenSignIn(): void { if (this.signing) void chatgptBridge()?.reopen(this.signing.url); }
  dismissWelcome(): void { this.welcome = false; localStorage.setItem(WELCOMED_KEY, '1'); }

  /** Sign out: stop its requests, revoke the refresh token with OpenAI, forget the tokens. The registration stays for next time. */
  async signOut(c: Connection): Promise<boolean> {
    for (const x of [this.current, ...this.live.values()]) if (x.meta.sentWith === c.id) x.stop();
    let confirmed = false;
    try {
      const s = this.sessions.get(c.id) ?? (this.vaultState === 'unlocked' && c.account?.signedIn ? ((await this.planAuth(c).catch(() => null)) as PlanSession | null) : null);
      confirmed = s ? await revoke(s.set, c.account!.clientId) : false;
    } catch { confirmed = false; }
    await this.endSession(c);
    this.signedOut = { conn: c.id, confirmed };
    return confirmed;
  }

  /** The account's models for the picker (a catalog: a model is only confirmed when a reply completes). */
  async loadPlanModels(c: Connection): Promise<PlanModel[]> {
    try {
      const auth = await this.planAuth(c);
      this.planModelList = await planModels(await auth.token());
      this.planModelsError = '';
    } catch (e) {
      this.planModelsError = e instanceof Error ? e.message : String(e);
      throw e;
    }
    return this.planModelList;
  }

  /** Pick another model for a connection (the "model not on your plan" card). */
  setModel(id: string, model: string): void {
    const c = this.conn(id);
    if (c) this.setAccount(id, undefined, { model });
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
