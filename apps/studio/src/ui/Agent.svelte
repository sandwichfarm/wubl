<script lang="ts">
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { agentPanel } from '../agent/state.svelte.ts';
  import { isReady, keyOf, modelOf, type AgentEntry, type Effort } from '../agent/claude.ts';
  import { listModels, provider, PROVIDERS, type ProviderId } from '../agent/providers.ts';
  import { TOOLS } from '../agent/tools.ts';
  import { turnState } from '../history-view.ts';
  import { historyUi } from './history-ui.svelte.ts';
  import { line as usageLine, tokens, total, usd, type Totals } from '../agent/usage.ts';

  let { store }: { store: Store } = $props();
  const a = $derived(agentPanel(store));
  let draft = $state('');
  let log: HTMLDivElement | undefined = $state();
  let showKey = $state(false);
  let showToken = $state(false);
  let copied = $state('');

  const entries = $derived.by(() => { void a.version; return [...a.session.entries]; });
  const busy = $derived.by(() => { void a.version; return a.session.busy; });
  /** Token use: each request's meter (shown before the entries its reply wrote), the current turn, the whole conversation. */
  const usage = $derived.by(() => {
    void a.version;
    const reqs = [...a.session.requests];
    const at = new Map<number, typeof reqs>();
    for (const r of reqs) at.set(r.at, [...(at.get(r.at) ?? []), r]);
    const start = a.session.turn?.start;
    return { at, tail: reqs.filter((r) => r.at >= entries.length), turn: start === undefined ? null : total(reqs.filter((r) => r.at >= start)), all: total(reqs), waiting: a.session.waiting };
  });
  const secs = (ms: number) => `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`;
  const reqTitle = (r: { model: string; ms: number; retries: number; usage: { input: number; output: number; cacheRead: number; cacheWrite: number; reasoning: number; cost?: number } | null }) => r.usage
    ? `${r.model} · prompt ${r.usage.input} tokens (${r.usage.cacheRead} read from cache, ${r.usage.cacheWrite} written to cache) · reply ${r.usage.output} tokens${r.usage.reasoning ? ` (${r.usage.reasoning} thinking)` : ''}${r.usage.cost !== undefined ? ` · ${usd(r.usage.cost)}` : ''} · ${secs(r.ms)}${r.retries ? ` · ${r.retries} retr${r.retries === 1 ? 'y' : 'ies'}` : ''}`
    : `${r.model} · the provider reported no token counts · ${secs(r.ms)}`;
  const totalTitle = (t: Totals, what: string) => `${what}: ${t.requests} request${t.requests === 1 ? '' : 's'} · ${t.input} prompt tokens (${t.cacheRead} from cache) · ${t.output} reply tokens${t.cost !== undefined ? ` · ${usd(t.cost)}` : ''}${t.unknown ? ` · ${t.unknown} without counts` : ''}${t.retries ? ` · ${t.retries} retries` : ''} · latest prompt ${t.context} tokens`;
  const ready = $derived(isReady(a.settings));
  // Open on first use only: it must not snap shut as soon as the key is typed in.
  let modelOpen = $state(untrack(() => !isReady(agentPanel(store).settings)));
  const prov = $derived(provider(a.settings.provider));
  const model = $derived(modelOf(a.settings));
  let models = $state<string[]>([]);
  let modelError = $state('');
  async function fetchModels() {
    modelError = '';
    try { models = await listModels(prov, keyOf(a.settings), a.settings.baseURL); if (!models.length) modelError = 'no models listed'; }
    catch (e) { models = []; modelError = `could not list models: ${e instanceof Error ? e.message : String(e)}`; }
  }
  const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
  const IDEAS = [
    'Write a soft bell instrument and put it on track 6',
    'Make a four-bar bassline in A minor on track 2, slot 1',
    'Write a tape-stop style effect for track 1',
  ];

  $effect(() => { void entries.length; if (log) queueMicrotask(() => log && (log.scrollTop = log.scrollHeight)); });

  function send(text = draft) {
    if (!text.trim() || busy) return;
    draft = '';
    void a.session.send(text, a.settings);
  }

  /** One line per tool call: what it did, in the musician's words. */
  function line(e: Extract<AgentEntry, { kind: 'tool' }>): string {
    const i = (e.input ?? {}) as Record<string, unknown>;
    const r = (e.result ?? {}) as Record<string, unknown>;
    switch (e.name) {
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

  /** The last finished turn, when it changed the song: its tool calls, its steps, and what the card can do. */
  const turn = $derived.by(() => {
    void a.version;
    const t = a.session.turn;
    if (busy || !t || t.after === null) return null;
    const span = { before: t.before, after: t.after };
    const state = turnState(span, store.undoCount, store.undoCount + store.redoCount);
    if (state === 'none') return null;
    const calls = entries.slice(t.start).filter((e): e is Extract<AgentEntry, { kind: 'tool' }> => e.kind === 'tool' && e.done && !failed(e) && !TOOLS.find((x) => x.name === e.name)?.readOnly);
    // Each changing call is one step, in order: label it the way the history does when the two line up.
    const steps = store.history.slice(span.before, span.after);
    const labels = calls.map((c, i) => (steps.length === calls.length ? steps[i]!.label : line(c)));
    return { ...span, state, calls, labels };
  });

  async function copy(text: string, what: string) {
    try {
      if (window.wublAgent?.copy) await window.wublAgent.copy(text);
      else await navigator.clipboard.writeText(text);
      copied = what; setTimeout(() => (copied = ''), 1500);
    } catch { copied = 'failed'; }
  }
  const claudeCmd = $derived(a.mcp ? `claude mcp add --transport http wubl ${a.mcp.url} --header "Authorization: Bearer ${a.mcp.token}"` : '');
  const stop = (e: KeyboardEvent) => e.stopPropagation();
</script>

<div class="ag" data-agent>
  <div class="log" bind:this={log} aria-live="polite">
    {#if !entries.length}
      <div class="empty">
        <p>Ask for changes in plain words. The agent reads the session, places modules, turns parameters and writes clips, and can <b>write new modules</b>. Each new module is checked in quarantine before it plays.</p>
        {#each IDEAS as idea (idea)}
          <button class="idea" disabled={!ready || busy} onclick={() => send(idea)}>{idea}</button>
        {/each}
        {#if !ready}<p class="hint">Pick a provider and add its API key under MODEL below.</p>{/if}
      </div>
    {/if}
    {#snippet meter(rs: typeof usage.tail)}
      {#each rs as r, j (j)}<div class="req" data-req title={reqTitle(r)}>{r.usage ? usageLine(r.usage) : '↑? ↓?'} · {secs(r.ms)}{r.retries ? ` · ↻${r.retries}` : ''}</div>{/each}
    {/snippet}
    {#each entries as e, i (i)}
      {#if usage.at.has(i)}{@render meter(usage.at.get(i)!)}{/if}
      {#if e.kind === 'user'}<div class="u">{e.text}</div>
      {:else if e.kind === 'text'}<div class="t">{e.text}</div>
      {:else if e.kind === 'error'}<div class="err">{e.text}</div>
      {:else}
        <details class="tool" class:fail={failed(e)}>
          <summary><span class="st">{!e.done ? '···' : failed(e) ? '!' : '✓'}</span><span class="tl">{line(e)}</span>{#if e.tokens !== undefined}<span class="tk" data-tool-tokens title="About {e.tokens} tokens: this call's arguments and result, carried in every later request of this conversation">~{tokens(e.tokens)}</span>{/if}</summary>
          <pre>{JSON.stringify(e.error ? { error: e.error } : e.result, null, 1)}</pre>
        </details>
      {/if}
    {/each}
    {@render meter(usage.tail)}
    {#if usage.waiting}<div class="wait" data-waiting>waiting {secs(usage.waiting.ms)} · {usage.waiting.why} · try {usage.waiting.attempt} of {usage.waiting.of}</div>{/if}
    {#if turn}
      <div class="turn" data-turn>
        <div class="th"><span>AGENT · {turn.calls.length} TOOL CALL{turn.calls.length === 1 ? '' : 'S'}</span><span class="n">{turn.after - turn.before} STEP{turn.after - turn.before === 1 ? '' : 'S'}</span></div>
        {#each turn.calls as c, i (i)}<div class="tc"><span class="tl">{c.name} · {turn.labels[i]}</span><span class="ok">✓</span></div>{/each}
        <div class="ta">
          {#if turn.state === 'undone'}<button data-redo-turn onclick={() => store.goto(turn.after)}>REDO THIS TURN</button>
          {:else}<button data-undo-turn disabled={turn.state !== 'ready'} title={turn.state === 'stale' ? 'The history has moved on since this turn: use HISTORY to jump' : 'Back to before this turn, in one jump'} onclick={() => store.goto(turn.before)}>UNDO THIS TURN</button>{/if}
          <button data-history-open onclick={() => (historyUi.open = true)}>HISTORY</button>
        </div>
      </div>
    {/if}
  </div>

  {#if usage.all.requests}
    <div class="meter" data-usage>
      {#if usage.turn}<span data-usage-turn title={totalTitle(usage.turn, 'This turn')}>TURN {usageLine(usage.turn, false)}</span>{/if}
      <span data-usage-all title={totalTitle(usage.all, 'This conversation')}>ALL {usageLine(usage.all, false)} · ctx {tokens(usage.all.context)}</span>
    </div>
  {/if}
  <div class="compose">
    <textarea aria-label="Message the agent" rows="3" placeholder={ready ? 'Ask the agent…  (⏎ send · ⇧⏎ new line)' : 'Add an API key below first'} bind:value={draft} disabled={!ready}
      onkeydown={(e) => { stop(e); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } if (e.key === 'Escape') (e.currentTarget as HTMLTextAreaElement).blur(); }}
      onkeyup={stop}></textarea>
    {#if busy}<button class="go stop" onclick={() => a.session.stop()}>STOP</button>
    {:else}<button class="go" disabled={!ready || !draft.trim()} onclick={() => send()}>SEND</button>{/if}
  </div>

  <details class="set" bind:open={modelOpen}>
    <summary>MODEL <span class="state" class:on={ready}>{ready ? `${prov.label} · ${model}` : 'not set up'}</span></summary>
    <div class="sec">
      <label class="kv"><span>PROVIDER</span><select data-provider value={a.settings.provider} onkeydown={stop}
        onchange={(e) => { a.save({ provider: (e.currentTarget as HTMLSelectElement).value as ProviderId, baseURL: '' }); models = []; modelError = ''; }}>
        {#each PROVIDERS as p (p.id)}<option value={p.id}>{p.label}</option>{/each}</select></label>
      <label class="kv"><span>API KEY</span><span class="row">
        <input data-key type={showKey ? 'text' : 'password'} autocomplete="off" spellcheck="false" placeholder={prov.keyHint} value={a.settings.keys[a.settings.provider] ?? ''}
          onkeydown={stop} onchange={(e) => a.save({ keys: { ...a.settings.keys, [a.settings.provider]: (e.currentTarget as HTMLInputElement).value.trim() } })} />
        <button class="mini" onclick={() => (showKey = !showKey)}>{showKey ? 'HIDE' : 'SHOW'}</button></span></label>
      <label class="kv"><span>MODEL</span><span class="row">
        <input data-model list="wubl-models" value={model} spellcheck="false" onkeydown={stop}
          onchange={(e) => a.save({ models: { ...a.settings.models, [a.settings.provider]: (e.currentTarget as HTMLInputElement).value.trim() } })} />
        <button class="mini" title="Fetch this provider's models" onclick={fetchModels}>{models.length ? models.length : '↻'}</button></span></label>
      <datalist id="wubl-models">{#each models as m (m)}<option value={m}></option>{/each}</datalist>
      {#if modelError}<p class="err">{modelError}</p>{/if}
      {#if a.settings.provider === 'anthropic'}
        <div class="kv"><span>EFFORT</span><span class="seg">{#each EFFORTS as ef (ef)}<button class:on={a.settings.effort === ef} onclick={() => a.save({ effort: ef })}>{ef.toUpperCase()}</button>{/each}</span></div>
      {/if}
      <label class="kv"><span>ENDPOINT</span><input data-endpoint placeholder={prov.baseURL.replace(/^https?:\/\//, '') || 'https://your-server/v1'} value={a.settings.baseURL} spellcheck="false" onkeydown={stop} onchange={(e) => a.save({ baseURL: (e.currentTarget as HTMLInputElement).value.trim() })} /></label>
      <p class="note">{#if prov.keyUrl}Get a key at {prov.keyUrl.replace(/^https:\/\//, '')}.{' '}{/if}The key stays in this {a.desktop ? 'app' : 'browser'}'s storage and is sent only to {a.settings.baseURL || prov.baseURL || 'your endpoint'}. Requests are billed to the key.{#if a.settings.provider === 'ollama'} Ollama must allow this origin (OLLAMA_ORIGINS).{/if}</p>
    </div>
  </details>

  <details class="set">
    <summary>CONNECT AN AGENT <span class="state" class:on={a.webMcp || !!a.mcp}>{a.webMcp ? 'WebMCP on' : a.mcp ? 'MCP on' : 'off'}</span></summary>
    <div class="sec">
      {#if a.desktop}
        <div class="kv"><span>MCP ENDPOINT</span><span class="seg"><button class:on={!a.mcp} onclick={() => void a.toggleMcp(false)}>OFF</button><button class:on={!!a.mcp} data-mcp-on onclick={() => void a.toggleMcp(true)}>ON</button></span></div>
        <p class="note">Lets an agent on this computer (Claude Code or any MCP client) use the same tools. It listens on this machine only and needs the token.</p>
        {#if a.mcp}
          <div class="kv"><span>URL</span><code>{a.mcp.url}</code></div>
          <div class="kv"><span>TOKEN</span><span class="row"><code data-token>{showToken ? a.mcp.token : `${a.mcp.token.slice(0, 6)}…`}</code><button class="mini" onclick={() => (showToken = !showToken)}>{showToken ? 'HIDE' : 'SHOW'}</button><button class="mini" onclick={() => copy(a.mcp!.token, 'token')}>{copied === 'token' ? 'COPIED' : 'COPY'}</button></span></div>
          {#if showToken}<code class="full">{claudeCmd}</code>{/if}
          {#if copied === 'failed'}<p class="err">Could not copy: select the text above instead.</p>{/if}
          <button class="wide" onclick={() => copy(claudeCmd, 'cmd')}>{copied === 'cmd' ? 'COPIED' : 'COPY claude mcp add …'}</button>
        {/if}
      {:else}
        <div class="kv"><span>WEBMCP <i class="exp">EXPERIMENTAL</i></span>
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
  .ag { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--panel); font-family: var(--mono); font-size: 11px; }
  .log { flex: 1; min-height: 60px; overflow: auto; padding: 8px; display: flex; flex-direction: column; gap: 6px; user-select: text; -webkit-user-select: text; }
  .empty { display: flex; flex-direction: column; gap: 5px; color: var(--muted); line-height: 1.45; }
  .empty p { margin: 0 0 4px; }
  .empty b { color: var(--text); }
  .idea { text-align: left; border: 1px solid var(--line2); border-radius: 3px; background: var(--card); padding: 5px 7px; font: 600 10.5px var(--mono); color: var(--soft); }
  .idea:disabled { opacity: 0.45; cursor: default; }
  .hint { color: var(--yellow); }
  .u { align-self: flex-end; max-width: 90%; background: #1C1C22; border-radius: 6px 6px 1px 6px; padding: 5px 8px; white-space: pre-wrap; color: var(--text); }
  .t { white-space: pre-wrap; line-height: 1.5; color: #D6D6DE; font-family: var(--sans); font-size: 12px; }
  .err { color: var(--pink); font-size: 10.5px; margin: 0; }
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
  .ta { display: flex; gap: 3px; margin-top: 4px; padding-top: 6px; border-top: 1px solid var(--line); }
  .ta button { border: 1px solid var(--line2); border-radius: 3px; background: var(--panel); padding: 4px 7px; font: 700 10px var(--mono); }
  .ta button:disabled { opacity: 0.45; cursor: default; }
  .tk { margin-left: auto; flex-shrink: 0; color: var(--muted); font-size: 9.5px; }
  .req { align-self: flex-end; color: #5C5C68; font-size: 9px; cursor: default; }
  .wait { color: var(--yellow); font-size: 10px; }
  .meter { flex-shrink: 0; display: flex; flex-wrap: wrap; justify-content: space-between; column-gap: 8px; padding: 3px 8px; border-top: 1px solid var(--line); color: var(--muted); font-size: 9.5px; white-space: nowrap; overflow: hidden; }
  .meter span { overflow: hidden; text-overflow: ellipsis; cursor: default; }
  .compose { flex-shrink: 0; display: flex; gap: 4px; padding: 6px 8px; border-top: 1px solid var(--line); }
  textarea { flex: 1; min-width: 0; resize: none; background: var(--ground); border: 1px solid var(--line2); border-radius: 3px; color: var(--text); font: 11px/1.4 var(--mono); padding: 5px 6px; }
  textarea:focus-visible { outline: 2px solid var(--orange); outline-offset: 0; }
  .go { align-self: stretch; border: 0; border-radius: 3px; background: var(--text); color: var(--ground); padding: 0 9px; font: 800 10px var(--mono); }
  .go:disabled { background: #4A4A55; cursor: default; }
  .go.stop { background: var(--pink); }
  .set { flex-shrink: 0; border-top: 1px solid var(--line); }
  .set > summary { height: 24px; display: flex; align-items: center; gap: 6px; padding: 0 8px; font-size: 9px; letter-spacing: 0.12em; color: var(--muted); cursor: pointer; list-style: none; }
  .set > summary::before { content: '▸'; }
  .set[open] > summary::before { content: '▾'; }
  .set > summary::-webkit-details-marker { display: none; }
  .state { margin-left: auto; letter-spacing: 0; text-transform: none; color: var(--yellow); }
  .state.on { color: var(--green); }
  .sec { padding: 4px 8px 8px; display: flex; flex-direction: column; gap: 4px; }
  .kv { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 20px; }
  .kv > span:first-child { color: var(--muted); font-size: 10px; white-space: nowrap; }
  .kv input { width: 150px; min-width: 0; height: 20px; background: var(--ground); border: 1px solid var(--line2); border-radius: 2px; color: var(--text); font: 600 10.5px var(--mono); padding: 0 5px; }
  .row { display: flex; gap: 3px; align-items: center; }
  .row input { width: 112px; }
  select { width: 150px; height: 20px; background: var(--ground); border: 1px solid var(--line2); border-radius: 2px; color: var(--text); font: 600 10.5px var(--mono); }
  code { font-size: 10px; color: var(--soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 170px; user-select: text; -webkit-user-select: text; }
  code.full { max-width: none; white-space: pre-wrap; word-break: break-all; background: #050507; padding: 4px 6px; border-radius: 2px; }
  .seg { display: flex; gap: 1px; }
  .seg button, .mini { border: 0; border-radius: 2px; padding: 2px 5px; background: #1C1C22; color: var(--muted); font: 700 9px var(--mono); }
  .seg button.on { background: var(--text); color: var(--ground); }
  .seg button:disabled { opacity: 0.4; cursor: default; }
  .wide { border: 0; border-radius: 2px; padding: 4px; background: #1C1C22; font: 700 10px var(--mono); color: var(--soft); }
  .exp { font-style: normal; color: var(--orange); font-size: 8.5px; letter-spacing: 0.06em; }
  .note { margin: 0; color: var(--muted); font-size: 9.5px; line-height: 1.45; }
</style>
