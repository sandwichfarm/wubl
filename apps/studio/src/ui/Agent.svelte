<script lang="ts">
  import type { Store } from '../state.svelte.ts';
  import AgentMode from './AgentMode.svelte';
  import Proposals from './Proposals.svelte';
  import { agentPanel } from '../agent/state.svelte.ts';
  import type { AgentEntry } from '../agent/claude.ts';
  import { modelOf, STATUS_LABEL, usable, type Connection } from '../agent/connections.ts';
  import { roughTokens } from '../agent/history.ts';
  import { line as usageLine, tokens, total, usd, type RequestRecord, type Totals } from '../agent/usage.ts';
  import { when } from '../projects.ts';
  import { TOOLS } from '../agent/tools.ts';
  import { turnState } from '../history-view.ts';
  import { historyUi } from './history-ui.svelte.ts';
  import { openMenu, SEP } from './gesture.ts';
  import AgentConnections from './AgentConnections.svelte';
  import AgentConversations from './AgentConversations.svelte';
  import AgentKeys from './AgentKeys.svelte';
  import ChatGPTButton from './ChatGPTButton.svelte';
  import { openUsage } from '../agent/chatgpt.ts';
  import { provider } from '../agent/providers.ts';
  import { blank } from '../agent/connections.ts';
  import AgentDelegation from './AgentDelegation.svelte';
  import ChatAction from './ChatAction.svelte';
  import AgentCaps from './AgentCaps.svelte';
  import { TEAM_MAX } from '../agent/delegate.ts';
  import Markdown from './Markdown.svelte';
  import { copyText, edit, hasSelection, MOD, saveSelection } from './clipboard.ts';

  import { MEMORY_LIMIT, readMusicalMemory, saveMusicalMemory, subscribeMusicalMemory } from '../agent/musical-memory.ts';

  let { store }: { store: Store } = $props();
  const a = $derived(agentPanel(store));
  let draft = $state('');
  let memorySaved = $state(readMusicalMemory());
  let memoryDraft = $state(readMusicalMemory());
  let memoryError = $state('');
  let memoryOpen = $state(false);

  $effect(() => subscribeMusicalMemory((notes) => {
    if (memoryDraft === memorySaved) memoryDraft = notes;
    memorySaved = notes;
  }));
  function saveMemory(notes: string): void {
    memoryError = '';
    try {
      saveMusicalMemory(notes);
      memoryDraft = memorySaved;
    } catch (e) {
      memoryError = e instanceof Error ? e.message : String(e);
    }
  }
  let log: HTMLDivElement | undefined = $state();
  let box: HTMLTextAreaElement | undefined = $state();
  let showToken = $state(false);
  let copied = $state('');
  let picker = $state(false);
  let teamPop = $state(false);
  const teamCount = $derived.by(() => { void a.version; return a.members.length; });
  let pass = $state('');
  let renaming = $state(false);

  const conv = $derived.by(() => { void a.version; return a.current; });
  /** Read through version: `conv` stays the same object when its title is set from the first message. */
  const title = $derived.by(() => { void a.version; return a.current.meta.title; });
  const entries = $derived.by(() => { void a.version; return [...a.current.entries]; });
  const busy = $derived.by(() => { void a.version; return a.current.busy; });
  const active = $derived.by(() => { void a.version; return a.active; });
  const blocked = $derived.by(() => { void a.version; void a.vaultState; return a.blocked; });
  const ready = $derived(!blocked);
  const ctx = $derived.by(() => { void a.version; const t = roughTokens(a.current.history); return t ? `~${t < 1000 ? t : `${Math.round(t / 1000)}k`} tokens` : ''; });
  /** Token use: each request's meter (shown before the entries its reply wrote), the current turn, the whole conversation. */
  const usage = $derived.by(() => {
    void a.version;
    const reqs = [...a.current.requests];
    const at = new Map<number, RequestRecord[]>();
    for (const r of reqs) at.set(r.at, [...(at.get(r.at) ?? []), r]);
    const start = a.current.turn?.start;
    return { at, tail: reqs.filter((r) => r.at >= entries.length), turn: start === undefined ? null : total(reqs.filter((r) => r.at >= start)), all: total(reqs), waiting: a.current.waiting };
  });
  const secs = (ms: number) => `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`;
  const reqTitle = (r: RequestRecord) => r.usage
    ? `${r.model} · prompt ${r.usage.input} tokens (${r.usage.cacheRead} read from cache, ${r.usage.cacheWrite} written to cache) · reply ${r.usage.output} tokens${r.usage.reasoning ? ` (${r.usage.reasoning} thinking)` : ''}${r.usage.cost !== undefined ? ` · ${usd(r.usage.cost)}` : ''} · ${secs(r.ms)}${r.retries ? ` · ${r.retries} retr${r.retries === 1 ? 'y' : 'ies'}` : ''}`
    : `${r.model} · the provider reported no token counts · ${secs(r.ms)}`;
  const totalTitle = (t: Totals, what: string) => `${what}: ${t.requests} request${t.requests === 1 ? '' : 's'} · ${t.input} prompt tokens (${t.cacheRead} from cache) · ${t.output} reply tokens${t.cost !== undefined ? ` · ${usd(t.cost)}` : ''}${t.unknown ? ` · ${t.unknown} without counts` : ''}${t.retries ? ` · ${t.retries} retries` : ''} · latest prompt ${t.context} tokens`;
  /** A usable connection to offer while the keys are locked (a local one, say). */
  const fallback = $derived.by(() => { void a.version; return a.connections.find((c) => c.id !== active?.id && usable(a.status(c))); });
  const IDEAS = [
    'Write a soft bell instrument and put it on track 6',
    'Make a four-bar bassline in A minor on track 2, slot 1',
    'Write a tape-stop style effect for track 1',
  ];

  // First run with keys from before connections: offer to protect them.
  $effect(() => { if (a.migrated && a.vaultState === 'off' && !a.vaultOpening && !a.skipVault && a.view === 'chat') a.view = 'setup'; });
  /**
   * Follow the conversation while the reader is at the bottom of the log (scrolling up to read stops it; sending
   * starts it again). When a turn ends, stay at the bottom only as far as the top of its last reply: a long reply,
   * or a turn card taller than the log, must not push what the agent said out of view.
   */
  let follow = true;
  const replyAt = $derived.by(() => {
    const start = conv.turn?.start;
    if (start === undefined) return -1;
    for (let i = entries.length - 1; i >= start; i--) if (entries[i]!.kind === 'text' || entries[i]!.kind === 'error') return i;
    return -1;
  });
  function atBottom() { if (log) follow = log.scrollHeight - log.scrollTop - log.clientHeight < 24; }

  /**
   * Finding your way in a long conversation: while you read a reply whose prompt has scrolled away, a bar at the
   * top of the log names that prompt (click it to go back to it), ▲ ▼ step from prompt to prompt, and ↓ LATEST
   * returns to the end. Nothing shows while the log is at the bottom with the prompt in view.
   */
  let nav = $state<{ pin: { i: number; text: string } | null; prev: boolean; next: boolean; away: boolean }>({ pin: null, prev: false, next: false, away: false });
  const prompts = () => (log ? [...log.querySelectorAll<HTMLElement>('[data-prompt]')] : []);
  /** The prompt being read: the last one whose top is above the log's top edge (or the first one in view). */
  function reading(ps: HTMLElement[], top: number): number {
    let cur = -1;
    for (let k = 0; k < ps.length; k++) if (ps[k]!.getBoundingClientRect().top <= top + 8) cur = k;
    return cur;
  }
  let navFrame = 0;
  function updateNav() {
    navFrame = 0;
    if (!log) return;
    const box = log.getBoundingClientRect();
    const ps = prompts();
    const cur = reading(ps, box.top);
    const el = cur >= 0 ? ps[cur]! : null;
    const gone = !!el && el.getBoundingClientRect().bottom < box.top + 4;
    const away = log.scrollHeight - log.scrollTop - log.clientHeight > 48;
    const text = el ? (entries[Number(el.dataset.prompt)] as { text?: string } | undefined)?.text ?? '' : '';
    nav = {
      pin: gone && el ? { i: cur, text: text.replace(/\s+/g, ' ').trim() } : null,
      prev: cur > 0 || gone,
      next: cur + 1 < ps.length && ps[cur + 1]!.getBoundingClientRect().top > box.top + 8,
      away,
    };
  }
  function queueNav() { if (!navFrame) navFrame = requestAnimationFrame(updateNav); }
  function onLogScroll() { atBottom(); queueNav(); }
  const smooth = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth') as ScrollBehavior;
  function toPrompt(k: number) {
    const el = prompts()[k];
    if (!log || !el) return;
    follow = false; // before the first scroll event: an update in between must not pull the log back down
    log.scrollTo({ top: log.scrollTop + el.getBoundingClientRect().top - log.getBoundingClientRect().top - 6, behavior: smooth() });
  }
  function prevPrompt() {
    if (!log) return;
    const ps = prompts();
    const cur = reading(ps, log.getBoundingClientRect().top);
    if (cur < 0) return;
    // Inside a reply: back to its own prompt first; at a prompt already: the one before.
    const at = ps[cur]!.getBoundingClientRect().top < log.getBoundingClientRect().top - 2 ? cur : cur - 1;
    toPrompt(Math.max(0, at));
  }
  function nextPrompt() {
    if (!log) return;
    const ps = prompts();
    const top = log.getBoundingClientRect().top;
    const k = ps.findIndex((p) => p.getBoundingClientRect().top > top + 8);
    if (k >= 0) toPrompt(k); else latest();
  }
  function latest() { if (!log) return; follow = true; log.scrollTo({ top: log.scrollHeight, behavior: smooth() }); }
  function navKeys(e: KeyboardEvent) {
    // ⌥↑ / ⌥↓ step between prompts (in the log, and in the composer while it is empty).
    if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return false;
    if (e.key === 'ArrowUp') prevPrompt();
    else if (e.key === 'ArrowDown') nextPrompt();
    else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  /**
   * Each reply, ready to copy in one click: the texts the agent wrote between one prompt and the next (around its
   * tool calls), as written (markdown). Keyed by the reply's last text, where the COPY button sits.
   */
  const replies = $derived.by(() => {
    const out = new Map<number, string>();
    let parts: string[] = [];
    let last = -1;
    const close = () => { if (last >= 0) out.set(last, parts.join('\n\n')); parts = []; last = -1; };
    entries.forEach((e, i) => {
      if (e.kind === 'user') close();
      else if (e.kind === 'text' && e.text.trim()) { parts.push(e.text.trim()); last = i; }
    });
    // The reply still being written gets its button when the turn ends.
    if (!busy) close();
    return out;
  });
  /** Which reply (by key) was just copied, and whether that worked. */
  let copiedReply = $state<{ at: number; ok: boolean } | null>(null);
  async function copyReply(at: number) {
    const text = replies.get(at);
    if (text === undefined) return;
    const mark = { at, ok: await copyText(text) };
    copiedReply = mark;
    setTimeout(() => { if (copiedReply === mark) copiedReply = null; }, 1500);
  }
  /** The reply an entry belongs to (the key of its COPY button), or -1. */
  function replyOf(i: number): number {
    for (const k of replies.keys()) if (k >= i) {
      // Same reply when no prompt sits between the entry and the key.
      for (let j = i + 1; j <= k; j++) if (entries[j]!.kind === 'user') return -1;
      return k;
    }
    return -1;
  }

  /** Right-click in the log: copy the selection, the reply, or the prompt. Elsewhere in the log: the studio menu. */
  function logMenu(e: MouseEvent) {
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-entry]');
    if (!el) return;
    const i = Number(el.dataset.entry);
    const entry = entries[i];
    if (!entry) return;
    const restore = hasSelection() ? saveSelection() : null;
    const at = entry.kind === 'text' ? replyOf(i) : -1;
    openMenu(store, e, entry.kind === 'user' ? 'prompt' : 'reply', [
      restore ? { label: 'Copy', hint: `${MOD}C`, run: () => { restore(); void edit('copy'); } } : null,
      at >= 0 ? { label: 'Copy reply', run: () => void copyReply(at) } : null,
      entry.kind === 'user' ? { label: 'Copy prompt', run: () => void copyText(entry.text) } : null,
      entry.kind === 'user' ? { label: 'Edit as new prompt', run: () => { draft = entry.text; box?.focus(); } } : null,
      SEP,
      { label: 'Select all in the log', run: () => { if (!log) return; const r = document.createRange(); r.selectNodeContents(log); const sel = getSelection(); sel?.removeAllRanges(); sel?.addRange(r); } },
    ]);
  }

  function scroll() {
    if (!log || !follow) return;
    let top = log.scrollHeight - log.clientHeight;
    const reply = busy ? null : log.querySelector<HTMLElement>('[data-reply]');
    // 34 px, not flush: room for the pinned prompt bar, which shows once the turn's prompt is scrolled away.
    if (reply) top = Math.min(top, log.scrollTop + reply.getBoundingClientRect().top - log.getBoundingClientRect().top - 34);
    log.scrollTop = top;
  }
  $effect(() => { void entries; void busy; void turn; void usage.waiting; if (log) queueMicrotask(() => { scroll(); queueNav(); }); });
  $effect(() => { if (!log) return; const ro = new ResizeObserver(queueNav); ro.observe(log); return () => { ro.disconnect(); if (navFrame) cancelAnimationFrame(navFrame); navFrame = 0; }; });

  // While a turn runs: what it is doing, and for how long.
  let now = $state(Date.now());
  $effect(() => { if (!busy) return; now = Date.now(); const t = setInterval(() => (now = Date.now()), 250); return () => clearInterval(t); });
  const doing = $derived.by(() => {
    if (!busy) return null;
    const last = entries.at(-1);
    const what = last?.kind === 'tool' && !last.done ? `running ${line(last)}` : 'thinking';
    const s = Math.max(0, Math.floor((now - (conv.turn?.t0 ?? now)) / 1000));
    return { what, time: s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` };
  });

  /** The finished turn's card lists its calls; a long list folds after the first few. */
  const FOLD = 4;
  let unfolded = $state(-1);

  function send(text = draft) {
    if (!text.trim() || busy || !ready) return;
    draft = '';
    follow = true;
    void a.send(text);
  }

  function pick(c: Connection) { a.use(c.id); picker = false; box?.focus(); }

  // ---- ChatGPT plan
  const onPlan = $derived(!!active && !!provider(active.provider).signIn);
  const planPaused = $derived(!!active && a.paused.includes(active.id));
  let pickModel = $state('');
  /** The "model not on your plan" card lists the account's models. */
  $effect(() => {
    const last = entries.at(-1);
    if (last?.kind === 'error' && last.plan === 'model' && active && !a.planModelList.length) void a.loadPlanModels(active).catch(() => {});
  });
  function resend(model: string) {
    if (!active || !model) return;
    a.setModel(active.id, model);
    const lastUser = [...entries].reverse().find((e) => e.kind === 'user');
    if (lastUser && lastUser.kind === 'user') send(lastUser.text);
  }
  function useKey() { a.editing = blank('openai', a.connections); a.view = 'edit'; }

  /** One line per tool call: what it did, in the musician's words. */
  function line(e: Extract<AgentEntry, { kind: 'tool' }>): string {
    const i = (e.input ?? {}) as Record<string, unknown>;
    const r = (e.result ?? {}) as Record<string, unknown>;
    switch (e.name) {
      case 'listen_live': return `${e.error ? 'listen to' : e.done ? 'captured' : 'listening to'} ${String(r.source ?? (i.track === undefined ? 'master mix' : `track ${String(i.track)}`))} · ${String(i.seconds ?? 4)}s stereo`;
      case 'create_module': return `write module ${String(i.name ?? '')}${r.ok ? ` → track ${String(r.track)}` : ''}`;
      case 'load_module': return `load module${i.title ? ` ${String(i.title)}` : ''}`;
      case 'add_module': return `add ${String(i.module ?? '')} to track ${String(i.track ?? '')}`;
      case 'set_param': return `${String(i.param ?? '')} = ${String(i.value ?? '')} (track ${String(i.track ?? '')})`;
      case 'write_clip': return `clip on track ${String(i.track ?? '')} slot ${String(i.slot ?? '')} · ${Array.isArray(i.notes) ? i.notes.length : 0} notes`;
      case 'transport': return `${String(i.action ?? '').replace('_', ' ')}${i.bpm ? ` ${String(i.bpm)}` : ''}`;
      default: return e.name.replace(/_/g, ' ');
    }
  }
  const failed = (e: Extract<AgentEntry, { kind: 'tool' }>) => !!e.error || (e.result as { ok?: boolean } | undefined)?.ok === false;

  /** The last finished turn of this session, when it changed the song: its tool calls, its steps, and what the card can do. */
  const turn = $derived.by(() => {
    void a.version;
    const t = a.current.turn;
    if (busy || !t || t.after === null) return null;
    const rows = store.history.slice(t.before, t.after);
    const steps = rows.filter(row => row.actor === 'agent');
    const span = { before: t.before, after: t.after, interleaved: rows.length !== steps.length };
    const state = turnState(span, store.undoCount, store.undoCount + store.redoCount);
    if (state === 'none') return null;
    const calls = entries.slice(t.start).filter((e): e is Extract<AgentEntry, { kind: 'tool' }> => e.kind === 'tool' && e.done && !failed(e) && !TOOLS.find((x) => x.name === e.name)?.readOnly);
    // Never let a whole-turn jump take a musician's intervening edit with it.
    if (span.interleaved && !steps.length) return null;
    const labels = calls.map((c, i) => (steps.length === calls.length ? steps[i]!.label : line(c)));
    return { ...span, count: steps.length, t0: t.t0, state, calls, labels };
  });
  const folded = $derived(!!turn && turn.calls.length > FOLD && unfolded !== turn.t0);
  const kept = $derived(conv.resumedAt === null ? 0 : entries.slice(0, conv.resumedAt).filter((e) => e.kind === 'user' || e.kind === 'text').length);

  async function copy(text: string, what: string) {
    try {
      if (window.wublAgent?.copy) await window.wublAgent.copy(text);
      else await navigator.clipboard.writeText(text);
      copied = what; setTimeout(() => (copied = ''), 1500);
    } catch { copied = 'failed'; }
  }
  const claudeCmd = $derived(a.mcp ? `claude mcp add --transport http wubl ${a.mcp.url} --header "Authorization: Bearer ${a.mcp.token}"` : '');
  const stop = (e: KeyboardEvent) => e.stopPropagation();
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

  function keys(e: KeyboardEvent) {
    stop(e);
    // ⌥↑ / ⌥↓ move the caret by paragraph in a draft: they step between prompts only while it is empty.
    if (!draft && navKeys(e)) return;
    // ⌥1–9: switch connection while typing.
    if (e.altKey && !e.metaKey && !e.ctrlKey && /^Digit[1-9]$/.test(e.code)) {
      const c = a.connections[Number(e.code.slice(5)) - 1];
      if (c) { e.preventDefault(); pick(c); }
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    if (e.key === 'Escape') { if (picker || teamPop) { picker = false; teamPop = false; } else (e.currentTarget as HTMLTextAreaElement).blur(); }
  }

  function lockMenu(e: MouseEvent) {
    openMenu(store, e, 'KEYS · UNLOCKED', [
      { label: 'Lock now', run: () => a.lock() },
      { label: 'Lock after', row: (['tab', '15m', '1h'] as const).map((l) => ({ label: l === 'tab' ? 'TAB CLOSES' : l.toUpperCase().replace('M', ' MIN').replace('H', ' H'), on: a.lockAfter === l, run: () => a.setLockAfter(l) })) },
      a.passkeyAvailable ? { label: 'Add a passkey…', run: () => (a.view = 'keys') } : null,
      { label: 'Change passphrase…', run: () => (a.view = 'keys') },
      SEP,
      { label: 'Forgot passphrase: reset keys…', danger: true, run: () => (a.view = 'keys') },
    ]);
  }

  async function unlock() { if (await a.unlock(pass)) { pass = ''; box?.focus(); } }
  function rename(e: Event) { const v = (e.currentTarget as HTMLInputElement).value; renaming = false; void a.rename(conv.id, v); }
</script>

<div class="ag" data-agent>
  <div class="cbar">
    <button class="list" class:on={a.view === 'list'} title="Conversations" data-conv-list onclick={() => { a.view = a.view === 'list' ? 'chat' : 'list'; void a.refresh(); }}>☰</button>
    {#if renaming}
      <!-- svelte-ignore a11y_autofocus -->
      <input class="ren" value={title} autofocus onkeydown={(e) => { stop(e); if (e.key === 'Enter') rename(e); if (e.key === 'Escape') renaming = false; }} onblur={rename} />
    {:else}
      <span class="ti" data-conv-title title="Double-click to rename" ondblclick={() => { if (conv.entries.length) renaming = true; }} role="heading" aria-level="2">{title}</span>
    {/if}
    {#if busy}<span class="eq sm" data-busy title="The agent is working" aria-label="The agent is working"><i></i><i></i><i></i></span>{/if}
    {#if a.vaultOpening}<!-- the system keystore is being asked -->
    {:else if a.vaultMode === 'keystore' && a.vaultState === 'unlocked'}<button class="lock open" title="Keys are kept by this computer's keystore" data-keystore onclick={() => (a.view = 'keys')}>🔑</button>
    {:else if a.vaultState === 'unlocked'}<button class="lock open" title="Keys unlocked for this session" data-lock-menu onclick={lockMenu}>🔓</button>
    {:else if a.vaultState === 'locked'}<button class="lock shut" data-locked onclick={() => { a.view = 'chat'; queueMicrotask(() => document.querySelector<HTMLInputElement>('[data-unlock] input')?.focus()); }}>🔒 LOCKED</button>{/if}
    <button class="btn" data-conv-new onclick={() => a.newConversation()}>+ NEW</button>
  </div>
  <AgentMode {store} />

  {#if a.view === 'list'}
    <AgentConversations {store} />
  {:else if a.view === 'connections' || a.view === 'edit'}
    <AgentConnections {store} />
  {:else if a.view === 'keys' || a.view === 'setup'}
    <AgentKeys {store} />
  {:else}
    <div class="logwrap">
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div class="log" bind:this={log} role="log" aria-live="polite" tabindex="0" onscroll={onLogScroll} oncontextmenu={logMenu} onkeydown={navKeys}>
      {#if !entries.length}
        <div class="empty">
          <p>Ask for changes in plain words. The agent reads the session, places modules, turns parameters and writes clips, and can <b>write new modules</b>. Each new module is checked in quarantine before it plays.</p>
          {#each IDEAS as idea (idea)}
            <button class="idea" disabled={!ready || busy} onclick={() => send(idea)}>{idea}</button>
          {/each}
          {#if !a.connections.length}<p class="hint">Add a connection (a provider and its API key) to start. <button class="btn" data-conn-add onclick={() => a.newConnection()}>+ CONNECTION</button></p>
          {:else if blocked && blocked !== 'locked'}<p class="hint">{blocked} <button class="btn" onclick={() => active && a.edit(active.id)}>SET UP</button></p>{/if}
          {#if a.unprotected && a.vaultState === 'off' && !a.vaultOpening}<p class="note">{a.unprotected} key{a.unprotected === 1 ? ' is' : 's are'} stored unencrypted in this {a.desktop ? 'app' : 'browser'}. <button class="btn" data-protect onclick={() => (a.view = 'setup')}>PROTECT KEYS</button></p>{/if}
        </div>
      {/if}
      {#snippet meter(rs: RequestRecord[])}
        {#each rs as r, j (j)}<div class="req" data-req title={reqTitle(r)}>{r.usage ? usageLine(r.usage) : '↑? ↓?'} · {secs(r.ms)}{r.retries ? ` · ↻${r.retries}` : ''}</div>{/each}
      {/snippet}
      {#each entries as e, i (i)}
        {#if usage.at.has(i)}{@render meter(usage.at.get(i)!)}{/if}
        {#if conv.resumedAt !== null && i === conv.resumedAt}<div class="div" data-resumed>{conv.resumedFrom ? when(conv.resumedFrom).toUpperCase() : ''} · RESUMED · {kept} MESSAGE{kept === 1 ? '' : 'S'} KEPT</div>{/if}
        {#if e.kind === 'user'}<div class="u" data-prompt={i} data-entry={i}>{e.text}</div>
        {:else if e.kind === 'text'}<div class="t" data-reply={i === replyAt ? '' : undefined} data-entry={i}><Markdown text={e.text} /></div>
          {#if replies.has(i)}
            <div class="ra" data-reply-actions>
              <button class="rb" class:done={copiedReply?.at === i} data-copy-reply title="Copy this reply as written (markdown)" onclick={() => copyReply(i)}>{copiedReply?.at === i ? (copiedReply.ok ? '✓ COPIED' : 'COULD NOT COPY') : 'COPY'}</button>
            </div>
          {/if}
        {:else if e.kind === 'error' && e.plan}
          <div class="ccard" data-plan-card={e.plan} data-reply={i === replyAt ? '' : undefined}>
            <div class="hd"><span class="lg" aria-hidden="true"></span>ChatGPT</div>
            {#if e.plan === 'limit'}
              <b class="h2">Usage limit reached</b>
              <p class="note">This is your ChatGPT plan's limit, or one you set for wubl. Review it in ChatGPT settings, or continue on another connection.</p>
              <span class="row"><button class="btn wh" data-plan-manage onclick={openUsage}>MANAGE USAGE ↗</button><button class="btn" onclick={() => (picker = true)}>SWITCH CONNECTION</button></span>
            {:else if e.plan === 'model'}
              <b class="h2">{e.model} isn't available on your plan</b>
              <p class="note">Your message wasn't sent. Choose a model this account can use.</p>
              <span class="row"><select data-plan-pick bind:value={pickModel} onkeydown={stop}>
                <option value="" disabled>{a.planModelList.length ? 'choose a model' : 'loading models…'}</option>
                {#each a.planModelList.filter((m) => m.slug !== e.model) as m (m.slug)}<option value={m.slug}>{m.name}</option>{/each}
              </select><button class="btn wh" data-plan-resend disabled={!pickModel || busy} onclick={() => resend(pickModel)}>RESEND</button></span>
            {:else if e.plan === 'signin'}
              <b class="h2">Sign in again to continue</b>
              <p class="note">The ChatGPT session{active?.account?.email ? ` for ${active.account.email}` : ''} ended. Your conversation is kept.</p>
              <span class="row"><ChatGPTButton small onclick={() => active && void a.signIn(active)} /><button class="btn" onclick={() => (picker = true)}>SWITCH CONNECTION</button></span>
              {#if a.planError}<p class="err">{a.planError}</p>{/if}
            {:else}
              <b class="h2">Not available for this account</b>
              <p class="note">ChatGPT plan usage isn't offered for this account or workspace. Use an API key instead.</p>
              <span class="row"><button class="btn" data-plan-usekey onclick={useKey}>USE AN API KEY INSTEAD</button></span>
            {/if}
          </div>
        {:else if e.kind === 'error'}<div class="err" data-reply={i === replyAt ? '' : undefined}>{e.text}</div>
        {:else if e.kind === 'note'}<div class="div b" data-switched>{e.text.toUpperCase()}</div>
        {:else if e.kind === 'action'}<ChatAction {store} action={e} />
        {:else if e.name === 'delegate' && !(e.done && e.result && typeof e.result === 'object' && 'members' in e.result) && !e.error}
          <AgentDelegation {store} {a} done={e.done} result={e.result} {busy} onsend={(t) => send(t)} />
        {:else}
          <details class="tool" class:fail={failed(e)}>
            <summary><span class="st" class:run={!e.done}>{!e.done ? '···' : failed(e) ? '!' : '✓'}</span><span class="tl">{line(e)}</span>{#if e.tokens !== undefined}<span class="tk" data-tool-tokens title="About {e.tokens} tokens: this call's arguments and result, carried in every later request of this conversation">~{tokens(e.tokens)}</span>{/if}</summary>
            <pre>{JSON.stringify(e.error ? { error: e.error } : e.result, null, 1)}</pre>
          </details>
        {/if}
      {/each}
      {#if conv.resumedAt !== null && conv.resumedAt === entries.length}<div class="div" data-resumed>{conv.resumedFrom ? when(conv.resumedFrom).toUpperCase() : ''} · RESUMED · {kept} MESSAGE{kept === 1 ? '' : 'S'} KEPT</div>{/if}
      {@render meter(usage.tail)}
      {#if doing}
        <div class="working" data-working aria-live="off">
          <span class="eq" class:hold={!!usage.waiting} aria-hidden="true"><i></i><i></i><i></i><i></i></span>
          {#if usage.waiting}<span class="wait" data-waiting>waiting {secs(usage.waiting.ms)} · {usage.waiting.why} · try {usage.waiting.attempt} of {usage.waiting.of}</span>
          {:else}<span class="what" data-working-what>{doing.what}</span>{/if}
          <span class="time" data-working-time>{doing.time}</span>
        </div>
      {/if}
      {#if a.orphaned}<div class="warn" data-orphaned><b>{a.orphaned}</b>, which this conversation used, was deleted. It continues on the connection below.</div>{/if}
      {#if turn}
        <div class="turn" data-turn>
          <div class="th"><span>AGENT · {turn.calls.length} TOOL CALL{turn.calls.length === 1 ? '' : 'S'}</span><span class="n">{turn.count} STEP{turn.count === 1 ? '' : 'S'}</span></div>
          {#each folded ? turn.calls.slice(0, FOLD - 1) : turn.calls as c, i (i)}<div class="tc"><span class="tl">{c.name} · {turn.labels[i]}</span><span class="ok">✓</span></div>{/each}
          {#if folded}<button class="more" data-turn-more onclick={() => (unfolded = turn.t0)}>+ {turn.calls.length - FOLD + 1} MORE</button>{/if}
          <div class="ta">
            {#if turn.state === 'undone'}<button data-redo-turn onclick={() => store.goto(turn.after)}>REDO THIS TURN</button>
            {:else}<button data-undo-turn disabled={turn.state !== 'ready'} title={turn.interleaved ? 'Your edits are in this turn. Use HISTORY to review the steps.' : turn.state === 'stale' ? 'The history has moved on since this turn: use HISTORY to jump' : 'Back to before this turn, in one jump'} onclick={() => store.goto(turn.before)}>UNDO THIS TURN</button>{/if}
            <button data-history-open onclick={() => (historyUi.open = true)}>HISTORY</button>
          </div>
        </div>
      {/if}
    </div>
    {#if nav.pin}
      <button class="pin" data-prompt-pin title="Back to this prompt" onclick={() => nav.pin && toPrompt(nav.pin.i)}><span class="ar">↑</span><span class="pt">{nav.pin.text}</span></button>
    {/if}
    {#if nav.prev || nav.next || nav.away}
      <div class="nav" data-chat-nav>
        <button data-nav-prev disabled={!nav.prev} title="Previous prompt (⌥↑ in the log)" aria-label="Previous prompt" onclick={prevPrompt}>▲</button>
        <button data-nav-next disabled={!nav.next && !nav.away} title="Next prompt (⌥↓ in the log)" aria-label="Next prompt" onclick={nextPrompt}>▼</button>
        {#if nav.away}<button class="lt" data-nav-latest title="Back to the latest message" onclick={latest}>↓ LATEST</button>{/if}
      </div>
    {/if}
    </div>

    <Proposals {store} />

    <div class="compose">
      {#if picker}
        <div class="pop" data-conn-picker role="listbox">
          <div class="ph"><span>CONNECTIONS</span><span>⌥1–9</span></div>
          {#each a.connections as c, i (c.id)}
            {@const s = a.status(c)}
            <button class="pi" class:h={c.id === active?.id} class:dim={s === 'nokey' || s === 'setup'} data-conn-item={c.name} role="option" aria-selected={c.id === active?.id} onclick={() => pick(c)}>
              <span class="dot" style:background={c.color}></span><span class="nm">{c.name}</span><span class="sub">{modelOf(c)}</span>
              {#if s !== 'ready'}<span class="tag {s}">{STATUS_LABEL[s]}</span>{/if}
              <span class="k">{c.id === a.conns.def ? '★ ' : ''}{i < 9 ? `⌥${i + 1}` : ''}{c.id === active?.id ? ' ✓' : ''}</span>
            </button>
          {/each}
          {#if a.connections.length}<div class="sep"></div>{/if}
          <button class="pi" data-conn-new onclick={() => { picker = false; a.newConnection(); }}>+ New connection…</button>
          <button class="pi" data-conn-manage onclick={() => { picker = false; a.view = 'connections'; }}>⚙ Manage connections…</button>
        </div>
      {/if}
      {#if teamPop}
        <div class="pop tm" data-team-pop>
          <div class="ph"><span>TEAM · THE AGENT MAY DELEGATE TO</span><button class="lnk" aria-label="Close" onclick={() => (teamPop = false)}>✕</button></div>
          {#each a.connections as c (c.id)}
            {@const cv = a.capsOf(c)}
            {@const sound = cv.caps.tools !== 'yes' && (cv.caps.music === 'yes' || cv.caps.speaks === 'yes')}
            <label class="pi tr" data-team-row={c.name}>
              <input type="checkbox" checked={!!c.roles?.sub} onchange={(ev) => a.setRole(c.id, 'sub', ev.currentTarget.checked)} />
              <span class="dot" style:background={c.color}></span><span class="nm">{c.name}</span>
              <span class="sub">{sound ? 'sound' : [modelOf(c), ...(c.subModels ?? []).filter((m) => m !== modelOf(c))].join(', ')}</span>
              <span class="k"><AgentCaps caps={cv.caps} /></span>
            </label>
          {/each}
          {#if !a.connections.length}<p class="tnote">No connections yet.</p>{/if}
          <div class="sep"></div>
          <div class="trow" data-setting="agent.team_max"><span>AT ONCE</span><span class="seg">{#each TEAM_MAX as n (n)}<button class:on={a.team.max === n} data-team-max={n} onclick={() => a.setTeam({ max: n })}>{n}</button>{/each}</span></div>
          <div class="trow" data-setting="agent.team_mode"><span>SUB-AGENTS</span><span class="seg"><button class:on={a.team.mode === 'own'} data-team-mode="own" onclick={() => a.setTeam({ mode: 'own' })}>EDIT OWN TRACKS</button><button class:on={a.team.mode === 'read'} data-team-mode="read" onclick={() => a.setTeam({ mode: 'read' })}>READ ONLY</button></span></div>
          <p class="tnote">Sub-agents can't delegate further or approve paid sound. Off: the agent works alone, as today.</p>
        </div>
      {/if}
      {#if blocked === 'locked' && a.vaultOpening}
        <div class="warn unlock" data-opening><span>Opening your keys…</span></div>
      {:else if blocked === 'locked' && a.vaultMode === 'keystore'}
        <div class="warn unlock" data-keystore-unavailable>
          <span><b>🔒 Your keys can't be opened.</b> {cap(a.vaultUnavailable ?? 'this computer’s keystore gave no key')}. If your keyring is locked, unlock it and restart wubl.</span>
          <span class="row"><button class="btn" onclick={() => (a.view = 'keys')}>KEYS</button>{#if fallback}<button class="lnk" onclick={() => pick(fallback)}>or switch to {fallback.name}</button>{/if}</span>
        </div>
      {:else if blocked === 'locked'}
        <div class="warn unlock" data-unlock>
          {#if a.vaultMoving}<span data-moving><b>🔒 One last time.</b> Enter your passphrase to move your keys into this computer's keystore. After that wubl never asks for it again.</span>
          {:else}<span><b>🔒 Keys are locked.</b> Unlock to send with {active?.name}.</span>{/if}
          <span class="row"><input type="password" placeholder="passphrase" aria-label="Passphrase" bind:value={pass} autocomplete="current-password" onkeydown={(e) => { stop(e); if (e.key === 'Enter') void unlock(); }} onkeyup={stop} /><button class="btn wh" data-unlock-go disabled={!pass || a.vaultBusy} onclick={unlock}>{a.vaultBusy ? '…' : a.vaultMoving ? 'UNLOCK AND MOVE' : 'UNLOCK'}</button></span>
          <span class="row">
            {#if a.passkeys && a.passkeyAvailable}<button class="btn" data-unlock-passkey onclick={() => void a.unlockWithPasskey()}>🔑 USE PASSKEY</button>{/if}
            {#if fallback}<button class="lnk" onclick={() => pick(fallback)}>or switch to {fallback.name}</button>{/if}
          </span>
          {#if a.vaultError}<span class="err">{a.vaultError}</span>{/if}
        </div>
      {:else}
        <div class="ta">
          <textarea bind:this={box} aria-label="Message the agent" rows="3" placeholder={!ready ? (blocked ?? '') : busy ? 'The agent is working…  (STOP ends the turn)' : 'Ask the agent…  (⏎ send · ⇧⏎ new line)'} bind:value={draft} disabled={!ready}
            onkeydown={keys} onkeyup={stop}></textarea>
          {#if busy}<button class="go stop" onclick={() => a.current.stop()}>STOP</button>
          {:else}<button class="go" disabled={!ready || !draft.trim()} onclick={() => send()}>SEND</button>{/if}
        </div>
      {/if}
      {#if onPlan}
        <div class="planrow" class:paused={planPaused} data-plan-row>
          <span class="lg" aria-hidden="true"></span>{planPaused ? 'ChatGPT plan paused · limit reached' : 'Using ChatGPT plan'}
          <button class="lnk" data-plan-usage onclick={openUsage}>Manage usage ↗</button>
        </div>
      {/if}
      <div class="crow">
        <button class="chip" class:open={picker} data-conn-chip title="Connection for this conversation (⌥1–9)" onclick={() => { picker = !picker; teamPop = false; }}>
          {#if active}<span class="dot" style:background={active.color}></span>{active.name}<span class="m">{modelOf(active)}</span>{#if a.status(active) === 'locked'}<span class="tag locked">🔒</span>{/if}
          {:else}<span class="m">no connection</span>{/if}<span class="m">{picker ? '▴' : '▾'}</span>
        </button>
        <button class="chip team" class:open={teamPop} data-team-chip title="TEAM: who the agent may hand work to" onclick={() => { teamPop = !teamPop; picker = false; }}>⑂ {teamCount}</button>
        {#if usage.all.requests && usage.all.requests > usage.all.unknown}
          <span class="ctx use" data-usage>
            {#if usage.turn}<span data-usage-turn title={totalTitle(usage.turn, 'This turn')}>TURN {usageLine(usage.turn, false)}</span>{/if}
            <span data-usage-all title={totalTitle(usage.all, 'This conversation')}>ALL {usageLine(usage.all, false)} · ctx {tokens(usage.all.context)}</span>
          </span>
        {:else}<span class="ctx" title="Rough size of what the model sees">{ctx}</span>{/if}
      </div>
    </div>
  {/if}

  {#if a.welcome}
    <div class="modal-bg" data-plan-welcome>
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="plan-welcome">
        <span class="big" aria-hidden="true"></span>
        <b class="h2" id="plan-welcome">You're using your ChatGPT plan</b>
        <p class="note">Agent requests on <b>{active?.name ?? 'this connection'}</b> use your ChatGPT plan. You can review and limit wubl's usage in ChatGPT settings.</p>
        <button class="btn wh got" data-plan-gotit onclick={() => a.dismissWelcome()}>GOT IT</button>
      </div>
    </div>
  {/if}
  <button class="set" data-connections onclick={() => (a.view = a.view === 'connections' ? 'chat' : 'connections')}>
    {a.view === 'connections' || a.view === 'edit' ? '▾' : '▸'} CONNECTIONS <span class="state" class:on={!!active && ready}>{a.connections.length}{active ? ` · ${active.name}` : ''}</span>
  </button>
  <details class="set" data-musical-memory bind:open={memoryOpen}>
    <summary>MUSICAL MEMORY <span class="state" class:on={!!memorySaved}>{memorySaved ? 'shared' : 'off'}</span></summary>
    {#if memoryOpen}
      <div class="sec">
        <p class="note" id="memory-note">Save preferences, feedback or techniques you want the agent to carry across projects. These notes stay on this device and are sent with chat requests to the selected model.</p>
        <textarea class="memory" aria-label="Musical memory notes" aria-describedby="memory-note" maxlength={MEMORY_LIMIT}
          placeholder="Favor short rooms over long reverb tails." bind:value={memoryDraft}
          onkeydown={stop} onkeyup={stop}></textarea>
        <div class="row">
          <button class="btn wh" disabled={!memoryDraft.trim() || memoryDraft.trim() === memorySaved} onclick={() => saveMemory(memoryDraft)}>SAVE &amp; SHARE</button>
          <button class="btn" disabled={!memorySaved && !memoryDraft} onclick={() => saveMemory('')}>CLEAR</button>
        </div>
        {#if memoryError}<p class="err" role="alert">{memoryError}</p>{/if}
      </div>
    {/if}
  </details>
  <details class="set">
    <summary>CONNECT AN AGENT <span class="state" class:on={a.webMcp || !!a.mcp}>{a.webMcp ? 'WebMCP on' : a.mcp ? 'MCP on' : 'off'}</span></summary>
    <div class="sec">
      {#if a.desktop}
        <div class="kv" data-setting="connect.mcp"><span>MCP ENDPOINT</span><span class="seg"><button class:on={!a.mcp} onclick={() => void a.toggleMcp(false)}>OFF</button><button class:on={!!a.mcp} data-mcp-on onclick={() => void a.toggleMcp(true)}>ON</button></span></div>
        <p class="note">Lets an agent on this computer (Claude Code or any MCP client) use the same tools. It listens on this machine only and needs the token.</p>
        {#if a.mcp}
          <div class="kv"><span>URL</span><code>{a.mcp.url}</code></div>
          <div class="kv"><span>TOKEN</span><span class="row"><code data-token>{showToken ? a.mcp.token : `${a.mcp.token.slice(0, 6)}…`}</code><button class="mini" onclick={() => (showToken = !showToken)}>{showToken ? 'HIDE' : 'SHOW'}</button><button class="mini" onclick={() => copy(a.mcp!.token, 'token')}>{copied === 'token' ? 'COPIED' : 'COPY'}</button></span></div>
          {#if showToken}<code class="full">{claudeCmd}</code>{/if}
          {#if copied === 'failed'}<p class="err">Could not copy: select the text above instead.</p>{/if}
          <button class="wide" onclick={() => copy(claudeCmd, 'cmd')}>{copied === 'cmd' ? 'COPIED' : 'COPY claude mcp add …'}</button>
        {/if}
      {:else}
        <div class="kv" data-setting="connect.webmcp"><span>WEBMCP <i class="exp">EXPERIMENTAL</i></span>
          <span class="seg"><button class:on={!a.webMcp} onclick={() => void a.toggleWebMcp(false)}>OFF</button><button class:on={a.webMcp} data-webmcp-on disabled={!a.webMcpAvailable} onclick={() => void a.toggleWebMcp(true)}>ON</button></span></div>
        <p class="note">{a.webMcpAvailable
          ? 'Offers the studio’s tools to an agent built into this browser. Writing or loading a module asks for confirmation where the browser supports it.'
          : 'This browser has no WebMCP (document.modelContext). Chrome offers it behind its WebMCP flag or origin trial.'}</p>
      {/if}
      {#if a.connectError}<p class="err">{a.connectError}</p>{/if}
    </div>
  </details>
</div>

<style>
  .ag { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--panel); font-family: var(--mono); font-size: 11px; position: relative; }
  .cbar { height: 30px; flex-shrink: 0; display: flex; align-items: center; gap: 6px; padding: 0 6px 0 8px; border-bottom: 1px solid var(--line); }
  .cbar .list { width: 22px; height: 20px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--line2); border-radius: 2px; background: none; color: var(--soft); font-size: 11px; padding: 0; }
  .cbar .list.on { background: var(--text); color: var(--ground); border-color: var(--text); }
  .ti { flex: 1; min-width: 0; font: 700 11px var(--mono); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: default; }
  .ren { flex: 1; min-width: 0; height: 20px; background: var(--ground); border: 1px solid var(--orange); border-radius: 2px; color: var(--text); font: 700 11px var(--mono); padding: 0 4px; }
  .btn { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 7px; border: 1px solid var(--line2); border-radius: 2px; background: var(--cell); font: 700 9.5px var(--mono); letter-spacing: 0.05em; color: var(--soft); white-space: nowrap; }
  .btn.wh { background: var(--text); border-color: var(--text); color: var(--ground); }
  .btn:disabled { opacity: 0.45; cursor: default; }
  .lock { display: inline-flex; align-items: center; gap: 3px; height: 20px; padding: 0 6px; border-radius: 2px; font: 700 9px var(--mono); letter-spacing: 0.06em; background: none; border: 0; }
  .lock.open { color: var(--green); border: 1px solid color-mix(in srgb, var(--green) 45%, transparent); }
  .lock.shut { color: #000; background: var(--yellow); }
  .logwrap { flex: 1; min-height: 60px; position: relative; display: flex; flex-direction: column; }
  .log { flex: 1; min-height: 0; overflow: auto; padding: 8px; display: flex; flex-direction: column; gap: 6px; user-select: text; -webkit-user-select: text; }
  .empty { display: flex; flex-direction: column; gap: 5px; color: var(--muted); line-height: 1.45; }
  .empty p { margin: 0 0 4px; }
  .empty b { color: var(--text); }
  .idea { text-align: left; border: 1px solid var(--line2); border-radius: 3px; background: var(--card); padding: 5px 7px; font: 600 10.5px var(--mono); color: var(--soft); }
  .idea:disabled { opacity: 0.45; cursor: default; }
  .hint { color: var(--yellow); }
  .u { align-self: flex-end; max-width: 90%; background: #1C1C22; border-radius: 6px 6px 1px 6px; padding: 5px 8px; white-space: pre-wrap; color: var(--text); }
  .log:focus-visible { outline: 1px solid var(--line2); outline-offset: -1px; }
  .t { line-height: 1.5; color: #D6D6DE; font-family: var(--sans); font-size: 12px; min-width: 0; }
  .ra { display: flex; gap: 4px; margin-top: -2px; }
  .rb { border: 1px solid var(--line2); border-radius: 2px; background: none; color: var(--muted); font: 700 8.5px var(--mono); letter-spacing: 0.06em; padding: 2px 6px; }
  .rb:hover, .rb:focus-visible { color: var(--text); border-color: var(--soft); }
  .rb.done { color: var(--green); border-color: color-mix(in srgb, var(--green) 50%, transparent); }
  .pin { position: absolute; top: 0; left: 0; right: 0; z-index: 3; display: flex; align-items: center; gap: 6px; padding: 5px 10px; border: 0; border-bottom: 1px solid var(--line2); background: color-mix(in srgb, var(--panel) 94%, transparent); backdrop-filter: blur(3px); color: var(--soft); font: 600 10.5px var(--mono); text-align: left; cursor: pointer; }
  .pin:hover { color: var(--text); }
  .pin .ar { color: var(--orange); flex-shrink: 0; }
  .pin .pt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .nav { position: absolute; right: 10px; bottom: 8px; z-index: 3; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
  .nav button { width: 22px; height: 20px; border: 1px solid var(--line2); border-radius: 2px; background: var(--card); color: var(--soft); font: 700 8.5px var(--mono); padding: 0; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5); }
  .nav button:not(.lt) { opacity: 0.6; }
  .nav button:hover:not(:disabled), .nav button:focus-visible { opacity: 1; color: var(--text); border-color: var(--soft); }
  .nav button:disabled { opacity: 0.25; cursor: default; }
  .nav .lt { width: auto; padding: 0 7px; margin-top: 2px; background: var(--text); color: var(--ground); border-color: var(--text); letter-spacing: 0.06em; }
  .nav .lt:hover:not(:disabled) { color: var(--ground); }
  .err { color: var(--pink); font-size: 10.5px; margin: 0; }
  .div { display: flex; align-items: center; gap: 6px; color: var(--muted); font: 700 8.5px var(--mono); letter-spacing: 0.1em; margin: 4px 0; text-align: center; }
  .div::before, .div::after { content: ''; flex: 1; min-width: 10px; height: 1px; background: var(--line2); }
  .div.b { color: var(--blue); }
  .warn { border: 1px solid color-mix(in srgb, var(--yellow) 50%, transparent); background: color-mix(in srgb, var(--yellow) 8%, transparent); border-radius: 3px; padding: 7px 8px; font-size: 10px; line-height: 1.45; color: var(--text); }
  .unlock { display: flex; flex-direction: column; gap: 5px; }
  .unlock input { flex: 1; min-width: 0; height: 22px; background: var(--ground); border: 1px solid var(--line2); border-radius: 2px; color: var(--text); font: 600 10.5px var(--mono); padding: 0 6px; }
  .unlock input:focus-visible { outline: 2px solid var(--orange); }
  .lnk { margin-left: auto; background: none; border: 0; color: var(--muted); font: 9.5px var(--mono); text-decoration: underline; padding: 0; }
  .tool { border-left: 2px solid var(--green); background: #0B0B0E; border-radius: 0 3px 3px 0; }
  .tool.fail { border-left-color: var(--yellow); }
  .tool summary { display: flex; gap: 6px; padding: 3px 6px; cursor: pointer; list-style: none; color: var(--soft); font-size: 10.5px; }
  .tool summary::-webkit-details-marker { display: none; }
  .st { width: 18px; flex-shrink: 0; color: var(--green); font-weight: 800; }
  .fail .st { color: var(--yellow); }
  .tl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tool pre { margin: 0; padding: 4px 8px 6px; max-height: 180px; overflow: auto; font-size: 9.5px; color: var(--muted); white-space: pre-wrap; word-break: break-all; }
  .turn { border: 1px solid var(--line2); border-radius: 4px; background: var(--card); padding: 7px 8px; display: flex; flex-direction: column; gap: 3px; }
  .th { display: flex; justify-content: space-between; align-items: center; margin-bottom: 3px; font-size: 9px; font-weight: 700; letter-spacing: 0.12em; color: var(--muted); }
  .th .n { color: var(--green); border: 1px solid color-mix(in srgb, var(--green) 45%, transparent); border-radius: 2px; padding: 1px 4px; font-size: 8px; }
  .tc { display: flex; justify-content: space-between; gap: 6px; padding: 2px 0; color: var(--text); font-size: 10.5px; }
  .tc .ok { color: var(--muted); }
  .turn .ta { display: flex; gap: 3px; margin-top: 4px; padding-top: 6px; border-top: 1px solid var(--line); }
  .turn .ta button { border: 1px solid var(--line2); border-radius: 3px; background: var(--panel); padding: 4px 7px; font: 700 10px var(--mono); }
  .turn .ta button:disabled { opacity: 0.45; cursor: default; }
  .compose { flex-shrink: 0; display: flex; flex-direction: column; gap: 5px; padding: 6px 8px; border-top: 1px solid var(--line); position: relative; }
  .compose > .ta { display: flex; gap: 4px; }
  textarea { flex: 1; min-width: 0; resize: none; background: var(--ground); border: 1px solid var(--line2); border-radius: 3px; color: var(--text); font: 11px/1.4 var(--mono); padding: 5px 6px; }
  textarea:focus-visible { outline: 2px solid var(--orange); outline-offset: 0; }
  .go { align-self: stretch; border: 0; border-radius: 3px; background: var(--text); color: var(--ground); padding: 0 9px; font: 800 10px var(--mono); }
  .go:disabled { background: #4A4A55; cursor: default; }
  .go.stop { background: var(--pink); }
  .crow { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .chip { display: inline-flex; align-items: center; gap: 6px; height: 22px; padding: 0 8px; border: 1px solid var(--line2); border-radius: 11px; background: var(--card); color: var(--text); font: 700 10px var(--mono); max-width: 78%; min-width: 0; overflow: hidden; white-space: nowrap; }
  .chip.open { border-color: var(--text); }
  .chip.team { flex-shrink: 0; color: var(--soft); }
  .pop.tm { padding: 3px 4px 6px; }
  .pop.tm .tr { cursor: pointer; }
  .pop.tm .tr input { margin: 0; }
  .pop.tm .tr .nm { flex-shrink: 0; max-width: 45%; }
  .pop.tm .tr .sub { flex: 1 1 0; min-width: 0; }
  .pop.tm .ph .lnk { font-size: 9px; }
  .trow { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 7px; font: 700 9px var(--mono); letter-spacing: 0.08em; color: var(--muted); }
  .seg { display: inline-flex; gap: 2px; }
  .seg button { height: 18px; padding: 0 6px; border: 1px solid var(--line2); border-radius: 2px; background: none; color: var(--muted); font: 700 9px var(--mono); letter-spacing: 0.05em; cursor: pointer; }
  .seg button.on { background: var(--text); border-color: var(--text); color: var(--ground); }
  .tnote { margin: 4px 7px 0; font: 9.5px/1.4 var(--mono); color: var(--muted); white-space: normal; }
  .chip .m { color: var(--muted); font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
  .ctx { margin-left: auto; color: var(--muted); font-size: 9px; white-space: nowrap; }
  .ctx.use { display: flex; flex-direction: column; align-items: flex-end; min-width: 0; overflow: hidden; }
  .ctx.use span { overflow: hidden; text-overflow: ellipsis; max-width: 100%; cursor: default; }
  .tk { margin-left: auto; flex-shrink: 0; color: var(--muted); font-size: 9.5px; }
  .req { align-self: flex-end; color: #5C5C68; font-size: 9px; cursor: default; }
  .wait { color: var(--yellow); font-size: 10px; }
  .working { display: flex; align-items: center; gap: 7px; padding: 2px 0 2px 2px; color: var(--soft); font-size: 10px; min-width: 0; }
  .working .what { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .working .what::after { content: '…'; }
  .working .time { margin-left: auto; flex-shrink: 0; color: var(--muted); font-size: 9.5px; font-variant-numeric: tabular-nums; }
  /* Working: four bars bouncing like a level meter (transforms only, so it stays off the main thread). */
  .eq { display: inline-flex; align-items: flex-end; gap: 2px; height: 12px; flex-shrink: 0; }
  .eq i { width: 3px; height: 100%; background: var(--orange); transform-origin: bottom; animation: eq 0.9s ease-in-out infinite; }
  .eq i:nth-child(2) { animation-delay: -0.6s; }
  .eq i:nth-child(3) { animation-delay: -0.3s; }
  .eq i:nth-child(4) { animation-delay: -0.75s; }
  .eq.hold i { background: var(--yellow); animation-duration: 2.4s; }
  .eq.sm { height: 10px; gap: 1.5px; }
  .eq.sm i { width: 2px; }
  @keyframes eq { 0%, 100% { transform: scaleY(0.25); } 50% { transform: scaleY(1); } }
  .st.run { animation: blink 1s steps(2, start) infinite; }
  @keyframes blink { 50% { opacity: 0.35; } }
  @media (prefers-reduced-motion: reduce) {
    .eq i, .st.run { animation: none; }
    .eq i { transform: scaleY(0.6); }
  }
  .more { align-self: flex-start; border: 0; background: none; padding: 2px 0; color: var(--muted); font: 700 9.5px var(--mono); letter-spacing: 0.06em; }
  .more:hover { color: var(--text); }
  .dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; display: inline-block; }
  .pop { position: absolute; left: 8px; right: 8px; bottom: calc(100% + 4px); background: var(--card); border: 1px solid var(--line2); border-radius: 4px; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.7); padding: 3px; z-index: 5; display: flex; flex-direction: column; }
  .ph { display: flex; justify-content: space-between; padding: 6px 7px 4px; font: 700 8.5px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .pi { display: flex; align-items: center; gap: 7px; padding: 5px 7px; border: 0; border-radius: 2px; background: none; color: var(--text); font: 600 10.5px var(--mono); white-space: nowrap; text-align: left; min-width: 0; }
  .pi:hover, .pi.h { background: var(--line2); }
  .pi.dim { opacity: 0.55; }
  .pi .nm { overflow: hidden; text-overflow: ellipsis; flex-shrink: 1; }
  .pi .sub { color: var(--muted); font-weight: 500; overflow: hidden; text-overflow: ellipsis; flex-shrink: 2; }
  .pi .k { margin-left: auto; color: var(--muted); font-size: 9.5px; flex-shrink: 0; }
  .sep { height: 1px; background: var(--line2); margin: 3px 4px; }
  .tag { font: 700 8px var(--mono); letter-spacing: 0.08em; padding: 1px 4px; border-radius: 2px; flex-shrink: 0; }
  .tag.local { color: var(--blue); border: 1px solid color-mix(in srgb, var(--blue) 50%, transparent); }
  .tag.locked { color: #000; background: var(--yellow); }
  .tag.nokey, .tag.setup { color: var(--pink); border: 1px solid color-mix(in srgb, var(--pink) 50%, transparent); }
  .set { flex-shrink: 0; border-top: 1px solid var(--line); }
  button.set { height: 24px; display: flex; align-items: center; gap: 6px; padding: 0 8px; border-left: 0; border-right: 0; border-bottom: 0; background: none; font: 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-align: left; }
  details.set > summary { height: 24px; display: flex; align-items: center; gap: 6px; padding: 0 8px; font-size: 9px; letter-spacing: 0.12em; color: var(--muted); cursor: pointer; list-style: none; }
  details.set > summary::before { content: '▸'; }
  details.set[open] > summary::before { content: '▾'; }
  details.set > summary::-webkit-details-marker { display: none; }
  .state { margin-left: auto; letter-spacing: 0; text-transform: none; color: var(--yellow); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .state.on { color: var(--green); }
  .sec { padding: 4px 8px 8px; display: flex; flex-direction: column; gap: 4px; }
  .memory { min-height: 64px; max-height: 144px; resize: vertical; padding: 5px 6px; border: 1px solid var(--line2); border-radius: 2px; background: var(--ground); color: var(--text); font: 10px/1.45 var(--mono); }
  .kv { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 20px; }
  .kv > span:first-child { color: var(--muted); font-size: 10px; white-space: nowrap; }
  .row { display: flex; gap: 3px; align-items: center; }
  code { font-size: 10px; color: var(--soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 170px; user-select: text; -webkit-user-select: text; }
  code.full { max-width: none; white-space: pre-wrap; word-break: break-all; background: #050507; padding: 4px 6px; border-radius: 2px; }
  .seg { display: flex; gap: 1px; }
  .seg button, .mini { border: 0; border-radius: 2px; padding: 2px 5px; background: #1C1C22; color: var(--muted); font: 700 9px var(--mono); }
  .seg button.on { background: var(--text); color: var(--ground); }
  .seg button:disabled { opacity: 0.4; cursor: default; }
  .wide { border: 0; border-radius: 2px; padding: 4px; background: #1C1C22; font: 700 10px var(--mono); color: var(--soft); }
  .exp { font-style: normal; color: var(--orange); font-size: 8.5px; letter-spacing: 0.06em; }
  .note { margin: 0; color: var(--muted); font-size: 9.5px; line-height: 1.45; }
  .ccard { margin: 4px 0; border: 1px solid var(--line2); border-radius: 4px; background: var(--card); padding: 8px; display: flex; flex-direction: column; gap: 6px; }
  .ccard .hd { display: flex; align-items: center; gap: 6px; font: 700 10px var(--mono); color: var(--soft); }
  .ccard .lg, .planrow .lg { width: 10px; height: 10px; border-radius: 50%; border: 2px solid var(--text); display: inline-block; box-sizing: border-box; flex-shrink: 0; }
  .ccard .h2, .modal .h2 { font: 700 12.5px var(--sans); color: var(--text); }
  .ccard .note, .modal .note { margin: 0; color: var(--muted); font-size: 9.5px; line-height: 1.45; }
  .ccard select { height: 22px; max-width: 140px; background: var(--ground); border: 1px solid var(--line2); border-radius: 2px; color: var(--text); font: 600 10.5px var(--mono); }
  .planrow { display: flex; align-items: center; gap: 6px; font: 600 9.5px var(--mono); color: var(--blue); }
  .planrow .lg { border-color: var(--blue); width: 9px; height: 9px; border-width: 1.5px; }
  .planrow.paused { color: var(--yellow); }
  .planrow.paused .lg { border-color: var(--yellow); }
  .planrow .lnk { margin-left: auto; color: var(--text); text-decoration: underline; font-weight: 700; }
  .modal-bg { position: absolute; inset: 0; background: rgba(5, 5, 7, 0.7); display: flex; align-items: flex-start; justify-content: center; z-index: 20; }
  .modal { margin-top: 160px; width: calc(100% - 28px); background: var(--card); border: 1px solid var(--line2); border-radius: 6px; padding: 14px 12px 12px; box-shadow: 0 16px 40px rgba(0, 0, 0, 0.8); display: flex; flex-direction: column; gap: 8px; align-items: center; text-align: center; }
  .modal .big { width: 26px; height: 26px; border-radius: 50%; border: 3px solid var(--text); box-sizing: border-box; }
  .modal .got { height: 26px; padding: 0 22px; }
</style>
