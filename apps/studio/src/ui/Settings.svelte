<script lang="ts">
  /**
   * SETTINGS (⚙, ⌘,): every declared setting, by section, drawn from its declaration (settings/types.ts). The
   * controls that live in context stay where they are; this window shows the same values and changes them the
   * same way (settings.set), so both always agree.
   */
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { settings, settingsRev } from '../settings/live.svelte.ts';
  import { matches } from '../settings/registry.ts';
  import { accessOf, hasValue, type Setting, type SectionDef, type Value } from '../settings/types.ts';
  import { licenseOf } from '../licenses/catalogue.ts';
  import LicensePicker from './LicensePicker.svelte';

  let { store }: { store: Store } = $props();
  $effect(() => { untrack(() => store.overlay++); return () => untrack(() => store.overlay--); });

  const reg = settings.registry;
  const shown = (s: Setting) => settings.available(s.id);
  const listOf = (sec: SectionDef) => reg.settingsOf(sec).filter(shown);

  let query = $state('');
  let active = $state(untrack(() => {
    const f = settingsRev.focus;
    return (f && (reg.section(f) ?? reg.get(f)?.section)?.id) || reg.sections()[0]!.id;
  }));
  let lit = $state<string | null>(untrack(() => (settingsRev.focus && reg.get(settingsRev.focus) ? settingsRev.focus : null)));
  let error = $state<{ id: string; msg: string } | null>(null);
  let box: HTMLDivElement | undefined = $state();
  let fileInput: HTMLInputElement | undefined = $state();

  const hits = (sec: SectionDef) => listOf(sec).filter((s) => !query.trim() || matches(s, query));
  const section = $derived(reg.section(active)!);
  /** What the right side lists: the open section, or every match while filtering. */
  const groups = $derived.by(() => {
    void settingsRev.n;
    if (!query.trim()) return [{ sec: section, rows: listOf(section) }];
    return reg.sections().map((sec) => ({ sec, rows: hits(sec) })).filter((g) => g.rows.length);
  });
  const total = $derived(groups.reduce((n, g) => n + g.rows.length, 0));

  $effect(() => {
    // Bring a lit setting into view once the window has drawn it.
    if (!lit || !box) return;
    const el = box.querySelector(`[data-setting-row="${CSS.escape(lit)}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  });

  function close() { settingsRev.open = false; settingsRev.focus = null; }
  function onkey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); if (query) query = ''; else close(); }
  }
  // Keys go to the window while it is open, not to the studio behind it.
  $effect(() => { untrack(() => box?.focus()); });

  const value = (id: string): Value => { void settingsRev.n; return settings.get(id); };
  const byAgent = (id: string) => { void settingsRev.n; return settings.byAgent.get(id); };
  const label = (s: Setting, v: unknown): string => {
    const d = s.def;
    if (d.kind === 'choice') return d.labels?.[String(v)] ?? String(v).toUpperCase();
    if (d.kind === 'toggle') return (d.labels ?? ['OFF', 'ON'])[v ? 1 : 0]!;
    if (d.kind === 'license') return licenseOf(String(v)).short;
    return String(v);
  };
  function set(id: string, v: unknown) {
    try { settings.set(id, v, 'you'); error = null; } catch (e) { error = { id, msg: e instanceof Error ? e.message : String(e) }; }
  }
  function revert(id: string) { settings.revert(id); }
  function resetSection() {
    const n = settings.reset(section.id).length;
    store.flash(n ? `${section.title}: ${n} setting${n === 1 ? '' : 's'} back to default` : `${section.title} is already at its defaults`);
  }
  function run(s: Setting) {
    const b = settings.binding(s.id);
    if (!b?.run) return;
    if (s.def.kind === 'action' && s.def.danger && !confirm(`${s.def.label}: ${s.def.help}?`)) return;
    b.run();
    // A link goes somewhere else: get out of its way. An action stays, so its result shows.
    if (s.def.kind === 'link') close();
    settingsRev.n++;
  }
  const promptOf = (s: Setting) => { void settingsRev.n; return settings.binding(s.id)?.prompt?.() ?? null; };
  const status = (s: Setting): string => { void settingsRev.n; return settings.binding(s.id)?.status?.() ?? ''; };

  // Run-time choices (audio inputs, cost units): loaded when a row first needs them.
  // Never written while drawing (Svelte refuses that): async lists land in a plain cache and tick `loaded`.
  type Opt = { id: string; label: string };
  const cache = new Map<string, readonly Opt[]>();
  let loaded = $state(0);
  function loadOptions(id: string): readonly Opt[] {
    void loaded;
    const o = settings.binding(id)?.options?.();
    if (!o) return [];
    if (Array.isArray(o)) return o;
    if (!cache.has(id)) { cache.set(id, []); void Promise.resolve(o).then((list) => { cache.set(id, list); loaded++; }); }
    return cache.get(id)!;
  }
  // A device came or went while the window is open: ask again, and keep the old list on screen until the answer.
  function relist() { for (const id of cache.keys()) void Promise.resolve(settings.binding(id)?.options?.() ?? []).then((list) => { cache.set(id, list); loaded++; }); }
  $effect(() => { void store.audioOutput; untrack(relist); });
  $effect(() => {
    const m = navigator.mediaDevices;
    m?.addEventListener?.('devicechange', relist);
    return () => m?.removeEventListener?.('devicechange', relist);
  });

  function exportFile() {
    const blob = new Blob([JSON.stringify(settings.export(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'wubl-settings.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function importFile(f: File | undefined) {
    if (!f) return;
    try {
      const r = settings.import(JSON.parse(await f.text()));
      store.flash(`settings imported: ${r.applied.length} changed${r.skipped.length ? `, ${r.skipped.length} skipped (${r.skipped.map((s) => s.id).join(', ')})` : ''}`);
    } catch (e) { store.flash(`could not import: ${e instanceof Error ? e.message : String(e)}`); }
    if (fileInput) fileInput.value = '';
  }

  const ACCESS: Record<string, [string, string]> = { hidden: ['HIDDEN', 'Agents don\'t see this setting'], read: ['READ', 'Agents can read this; only you can change it'], write: ['WRITE', 'Agents may change this (you can put it back)'] };
</script>

<div class="scrim" role="presentation" onpointerdown={close}></div>
<div class="settings" role="dialog" aria-label="Settings" tabindex="-1" onkeydown={onkey} bind:this={box} data-settings>
  <nav>
    <label class="filter"><span aria-hidden="true">/</span><input placeholder="filter settings" bind:value={query} aria-label="Filter settings" data-settings-filter />{#if query}<button class="x" aria-label="Clear the filter" onclick={() => (query = '')}>✕</button>{/if}</label>
    {#each reg.sections() as sec (sec.id)}
      {@const n = query.trim() ? hits(sec).length : listOf(sec).length}
      <button class="sec" class:on={!query.trim() && active === sec.id} class:dim={!!query.trim() && !n} data-settings-section={sec.id} onclick={() => { active = sec.id; query = ''; lit = null; }}>
        <span>{sec.title.toUpperCase()}</span><span class="n">{n}</span>
      </button>
    {/each}
    <span class="grow"></span>
    <div class="scope">THIS BROWSER PROFILE</div>
    <div class="file">
      <button onclick={exportFile} title="Save every setting to a file (keys and connections are never in it)">EXPORT…</button>
      <button onclick={() => fileInput?.click()} title="Apply a settings file">IMPORT…</button>
      <input type="file" accept=".json,application/json" hidden bind:this={fileInput} onchange={(e) => void importFile((e.currentTarget as HTMLInputElement).files?.[0])} />
    </div>
  </nav>

  <div class="main">
    <div class="top">
      {#if query.trim()}
        <h2>{total} setting{total === 1 ? '' : 's'} match “{query.trim()}”</h2>
      {:else}
        <h2>{section.title}</h2><span class="help">{section.help} · ⌘, opens this anywhere</span>
      {/if}
      <span class="grow"></span>
      {#if !query.trim() && listOf(section).some((s) => hasValue(s.def))}<button class="link" onclick={resetSection} data-settings-reset>RESET SECTION</button>{/if}
      <button class="close" aria-label="Close settings" onclick={close}>✕</button>
    </div>
    <div class="head"><span>SETTING</span><span>VALUE</span><span>AGENT</span><span>ALSO IN</span></div>
    <div class="rows">
      {#each groups as g (g.sec.id)}
        {#if query.trim()}<div class="group">{g.sec.title.toUpperCase()} · {g.sec.help}</div>{/if}
        {#each g.rows as s (s.id)}
          {@const d = s.def}
          {@const v = hasValue(d) ? value(s.id) : null}
          {@const agent = byAgent(s.id)}
          <div class="row" class:lit={lit === s.id} data-setting-row={s.id}>
            <div class="what"><div class="lbl">{d.label}{#if hasValue(d) && !settings.isDefault(s.id)}<button class="dot" title="Changed from the default ({label(s, d.default)}): click to reset" aria-label={`Reset ${d.label}`} onclick={() => set(s.id, d.default)}>●</button>{/if}</div><div class="sub">{d.help}</div></div>
            <div class="val">
              {#if d.kind === 'toggle' || (d.kind === 'choice' && d.options.length <= 5)}
                {@const options = d.kind === 'toggle' ? [false, true] : d.options}
                <span class="seg" role="group" aria-label={d.label}>
                  {#each options as o (String(o))}<button class:on={v === o} aria-pressed={v === o} data-value={String(o)} onclick={() => set(s.id, o)}>{label(s, o)}</button>{/each}
                </span>
              {:else if d.kind === 'choice'}
                <select aria-label={d.label} value={String(v)} onchange={(e) => set(s.id, d.options.find((o) => String(o) === (e.currentTarget as HTMLSelectElement).value))}>
                  {#each d.options as o (String(o))}<option value={String(o)}>{label(s, o)}</option>{/each}
                </select>
              {:else if d.kind === 'number'}
                <input class="num" type="number" aria-label={d.label} min={d.min} max={d.max} step={d.step ?? (d.integer ? 1 : 'any')} value={v as number}
                  onchange={(e) => set(s.id, Number((e.currentTarget as HTMLInputElement).value))} onkeydown={(e) => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); }} />
                {#if d.unit}<span class="unit">{d.unit}</span>{/if}<span class="range">{d.min}–{d.max}</span>
              {:else if d.kind === 'license'}
                <LicensePicker value={v as string} label={d.label} onchange={(id) => set(s.id, id)} />
              {:else if d.kind === 'text'}
                <input class="txt" aria-label={d.label} value={v as string} maxlength={d.max ?? 200} onchange={(e) => set(s.id, (e.currentTarget as HTMLInputElement).value)} />
              {:else if d.kind === 'device'}
                {@const list = loadOptions(s.id)}
                <select aria-label={d.label} value={(v as string | null) ?? ''} onchange={(e) => set(s.id, (e.currentTarget as HTMLSelectElement).value || null)}>
                  <option value="">{d.none ?? 'DEFAULT'}</option>
                  {#each list as o (o.id)}<option value={o.id}>{o.label}</option>{/each}
                  {#if v && !list.some((o) => o.id === v)}<option value={v as string}>(not connected)</option>{/if}
                </select>
              {:else if d.kind === 'amounts'}
                {@const amt = v as Record<string, number>}
                <span class="amts">
                  {#each loadOptions(s.id) as u (u.id)}
                    <label>{u.label}<input class="num s" type="number" min={d.min} max={d.max} step="any" value={amt[u.id] ?? 0}
                      onchange={(e) => set(s.id, { ...amt, [u.id]: Math.max(0, Number((e.currentTarget as HTMLInputElement).value) || 0) })} /></label>
                  {/each}
                </span>
              {:else if d.kind === 'link'}
                <span class="status">{status(s)}</span><button class="go" onclick={() => run(s)}>{d.button} ↗</button>
              {:else if d.kind === 'action'}
                {#if status(s)}<span class="status">{status(s)}</span>{/if}<button class="go" class:danger={d.danger} onclick={() => run(s)}>{d.button}</button>
              {/if}
              {#if promptOf(s)}{@const p = promptOf(s)!}<span class="prompt" class:alert={p.alert} data-setting-prompt>{p.text}{#each p.buttons as b (b.label)} <button onclick={() => { b.run(); box?.focus(); /* the button goes away: keep Escape working */ }}>{b.label}</button>{/each}</span>{/if}
              {#if error?.id === s.id}<span class="err" role="alert">{error.msg}</span>{/if}
              {#if agent}<span class="byagent" data-settings-byagent>AGENT SET THIS ({label(s, agent.was)} → {label(s, agent.now)}) <button onclick={() => revert(s.id)}>REVERT</button></span>{/if}
            </div>
            <span>{#if hasValue(d)}{@const a = accessOf(d)}<span class="chip {a}" title={ACCESS[a]![1]}>{ACCESS[a]![0]}</span>{/if}</span>
            <span class="ctx">{d.context ?? ''}</span>
          </div>
        {:else}
          <div class="none">Nothing to set here in this browser.{#if g.sec.id === 'connect'} WebMCP needs a browser that offers it; the local MCP endpoint is in the desktop app.{/if}</div>
        {/each}
      {:else}
        <div class="none">No setting matches “{query.trim()}”.</div>
      {/each}
    </div>
    <div class="foot">Saved to this browser as you change them. The same values as the controls in place: change either and both follow.</div>
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 40; background: rgba(0, 0, 0, 0.45); }
  .settings { position: fixed; z-index: 41; left: 50%; top: 52px; transform: translateX(-50%); width: min(1060px, calc(100vw - 120px)); height: min(528px, calc(100vh - 72px));
    display: flex; background: var(--panel); border: 1px solid var(--line2); border-radius: 4px; outline: none; font-family: var(--mono); }
  nav { width: 210px; flex-shrink: 0; border-right: 1px solid var(--line); padding: 12px 10px; display: flex; flex-direction: column; gap: 2px; }
  .filter { display: flex; align-items: center; gap: 8px; padding: 0 8px; border: 1px solid var(--line2); border-radius: 2px; background: var(--cell); margin-bottom: 10px; color: var(--muted); font-size: 11px; }
  .filter:focus-within { border-color: var(--orange); }
  .filter input { flex: 1; min-width: 0; background: transparent; border: 0; outline: none; color: var(--text); font: 11px var(--mono); padding: 6px 0; }
  .x { background: none; border: 0; color: var(--muted); font-size: 10px; padding: 0; }
  .sec { display: flex; justify-content: space-between; align-items: center; padding: 7px 10px; border-radius: 2px; border: 0; background: none; color: var(--soft); font: 600 11px var(--mono); letter-spacing: 0.08em; text-align: left; }
  .sec:hover { background: var(--cell); }
  .sec.on { background: var(--card); color: var(--text); box-shadow: inset 2px 0 var(--orange); }
  .sec.dim { opacity: 0.4; }
  .sec .n { color: #6e6e7a; font-weight: 400; }
  .grow { flex: 1; }
  .scope { font-size: 9px; letter-spacing: 0.12em; color: #6e6e7a; padding: 0 8px 6px; }
  .file { display: flex; gap: 6px; padding: 0 8px; }
  .file button, .link, .go, .prompt button, .byagent button { background: transparent; border: 1px solid var(--line2); border-radius: 2px; color: var(--soft); font: 700 9px var(--mono); letter-spacing: 0.1em; padding: 4px 7px; }
  .file button:hover, .go:hover, .link:hover { color: var(--text); border-color: var(--muted); }
  .main { flex: 1; min-width: 0; padding: 14px 22px 10px; display: flex; flex-direction: column; }
  .top { display: flex; align-items: baseline; gap: 12px; }
  h2 { margin: 0; font: 700 20px var(--sans); }
  .help { font-size: 10px; color: var(--muted); }
  .close { background: none; border: 0; color: var(--muted); font-size: 14px; padding: 0 2px; }
  .close:hover { color: var(--text); }
  .head, .row { display: grid; grid-template-columns: 200px minmax(0, 1fr) 70px 130px; gap: 14px; }
  .head { font-size: 9px; letter-spacing: 0.12em; color: #6e6e7a; padding: 12px 0 6px; border-bottom: 1px solid var(--line2); }
  .rows { flex: 1; min-height: 0; overflow: auto; }
  .group { font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--orange); padding: 10px 0 2px; }
  .row { align-items: center; padding: 8px 0; border-bottom: 1px solid var(--line); }
  .row.lit { background: color-mix(in srgb, var(--orange) 9%, transparent); box-shadow: inset 2px 0 var(--orange); padding-left: 6px; }
  .lbl { font: 700 12px var(--sans); color: var(--text); display: flex; align-items: center; gap: 6px; }
  .dot { background: none; border: 0; color: var(--orange); font-size: 8px; padding: 0; line-height: 1; }
  .sub { font: 10px/1.45 var(--mono); color: var(--muted); margin-top: 2px; }
  .val { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
  .seg { display: inline-flex; border: 1px solid var(--line2); border-radius: 2px; }
  .seg button { font: 700 10px var(--mono); letter-spacing: 0.08em; padding: 5px 9px; background: var(--cell); color: var(--muted); border: 0; border-right: 1px solid var(--line2); }
  .seg button:last-child { border-right: 0; }
  .seg button:hover { color: var(--text); }
  .seg button.on { background: var(--orange); color: var(--ground); }
  select, .num, .txt { background: var(--cell); border: 1px solid var(--line2); border-radius: 2px; color: var(--text); font: 11px var(--mono); padding: 4px 6px; }
  select { max-width: 260px; }
  .num { width: 72px; }
  .num.s { width: 64px; margin-left: 4px; }
  .txt { width: 220px; }
  .unit, .range { font-size: 10px; color: var(--muted); }
  .range { color: #6e6e7a; }
  .amts { display: flex; gap: 10px; flex-wrap: wrap; font-size: 10px; color: var(--soft); }
  .status { font-size: 11px; color: var(--soft); }
  .go { color: var(--blue); border-color: color-mix(in srgb, var(--blue) 40%, var(--line2)); }
  .go.danger { color: var(--pink); border-color: color-mix(in srgb, var(--pink) 40%, var(--line2)); }
  .prompt { font-size: 10px; color: var(--soft); display: inline-flex; align-items: center; gap: 6px; }
  .prompt.alert { color: var(--yellow); font-weight: 700; letter-spacing: 0.08em; }
  .err { flex-basis: 100%; font-size: 10px; color: var(--pink); }
  .byagent { flex-basis: 100%; font-size: 10px; color: var(--green); display: flex; align-items: center; gap: 8px; }
  .byagent button { color: var(--green); }
  .chip { font: 700 9px var(--mono); letter-spacing: 0.1em; padding: 3px 6px; border-radius: 2px; }
  .chip.hidden { background: var(--line); color: var(--muted); }
  .chip.read { background: #1b2a4a; color: #8fb2ff; }
  .chip.write { background: #0f3326; color: var(--green); }
  .ctx { font-size: 10px; color: var(--muted); }
  .none { padding: 20px 0; font-size: 11px; color: var(--muted); }
  .foot { font-size: 10px; color: var(--muted); border-top: 1px solid var(--line); padding-top: 8px; }
</style>
