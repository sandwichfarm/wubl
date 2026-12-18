<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import type { DeviceRef } from '@wubl/engine';
  import type { Store } from '../state.svelte.ts';
  import { DiscoverModel, closeDiscover } from '../nostr/discover.svelte.ts';
  import { account, openSignIn } from '../nostr/account.svelte.ts';
  import type { DiscoverRow, KindFilter, PresetLine, Source } from '../nostr/discover.ts';
  import { applyPreset, preview, savePreset } from '../presets.ts';
  import type { OpenDeps, Outcome } from '../nostr/open.ts';
  import type { ParsedEvent } from '@wubl/nostr';
  import Avatar from './Avatar.svelte';

  let { store }: { store: Store } = $props();

  const m = new DiscoverModel();
  let root: HTMLDivElement;
  let search: HTMLInputElement;
  let adding = $state<string | null>(null);
  let facetValue = $state('');
  let note = $state<{ text: string; ok: boolean } | null>(null);
  let busy = $state(false);

  const SOURCES: { id: Source; label: string }[] = [
    { id: 'following', label: 'FOLLOWS' }, { id: 'network', label: '+ THEIR FOLLOWS' }, { id: 'global', label: 'GLOBAL' },
  ];
  const KINDS: { id: KindFilter; label: string }[] = [
    { id: 'everything', label: 'EVERYTHING' }, { id: 'modules', label: 'MODULES' }, { id: 'presets', label: 'PRESETS' },
    { id: 'songs', label: 'SONGS' }, { id: 'samples', label: 'SAMPLES' }, { id: 'clips', label: 'CLIPS' }, { id: 'packs', label: 'PACKS' },
  ];
  const FACETS = ['role', 'key', 'bpm'];
  const GLYPH: Record<string, { g: string; c: string }> = {
    modules: { g: '', c: '#1FD18A' }, presets: { g: 'PR', c: '#F4F4F4' }, songs: { g: 'SO', c: '#FF6B1A' },
    samples: { g: 'SA', c: '#FFD21F' }, clips: { g: 'CL', c: '#B57BFF' }, packs: { g: 'PK', c: '#3D7BFF' },
  };
  const TRUST_COLOR: Record<string, string> = { you: '#1FD18A', followed: '#1FD18A', hops: '#EDEDF0', unknown: '#9A9AA6' };

  const initials = (t: string) => (t.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2) || t.slice(0, 2)).toUpperCase();
  function glyph(r: DiscoverRow) {
    const g = GLYPH[r.group] ?? { g: '?', c: '#9A9AA6' };
    if (r.group === 'modules') return { g: initials(r.title), c: /instrument/.test(r.subtitle) ? '#3D7BFF' : '#1FD18A' };
    return g;
  }

  const row = $derived(m.row);
  const view = $derived(m.view);
  const detail = $derived(m.detail);
  const trackName = $derived(store.selectedTrack?.name ?? 'track');
  // Hints: the author's write relays from the catalogue (a cache hit has no relay of its own).
  const target = $derived(row && m.core && m.feedDir && row.group === 'modules' ? m.core.loadTarget(row, m.feedDir.writeRelays(row.pubkey)) : null);
  const soon = $derived(row && m.core ? m.core.comingSoon(row.group) : null);

  // ---- studio modules this item maps to ---------------------------------------------------------

  function devices(): DeviceRef[] {
    const out: DeviceRef[] = [];
    const sel = store.selectedDevice;
    if (sel) out.push(sel);
    for (const t of store.project.tracks) for (const d of [t.instrument, ...t.effects]) if (d && d.id !== sel?.id) out.push(d);
    return out;
  }
  /** Instances in the song of the module behind a manifest coordinate set, or of a built-in id. */
  function instances(coords: string[], builtIn: string[] = []): DeviceRef[] {
    if (!m.core) return [];
    const core = m.core;
    return devices().filter((d) => builtIn.includes(d.kind) || coords.includes(core.coordinateOfKind(d.kind) ?? ''));
  }
  function moduleInstances(r: DiscoverRow): DeviceRef[] {
    if (!m.core || !m.client) return [];
    return instances(m.core.manifestCoordinates(m.client, m.core.moduleCoordinates(r.entry)));
  }
  function presetInstances(entry: PresetLine['entry']): DeviceRef[] {
    if (!m.core || !m.client) return [];
    const { builtIn, local, coordinates } = m.core.presetModules(entry);
    return instances(m.core.manifestCoordinates(m.client, coordinates), [...builtIn, ...local]);
  }
  const loadedHere = $derived(row && row.group === 'modules' ? moduleInstances(row) : []);

  // ---- actions ------------------------------------------------------------------------------------

  async function add() {
    if (!row || !target?.ok) return;
    await loadModule(target.address);
  }
  /** LOAD by address: it fetches, checks the signature and every file hash, then mounts it through the host. */
  async function loadModule(address: string) {
    if (busy) return;
    busy = true;
    note = { text: 'checking · fetching · verifying signature and file hashes', ok: true };
    try {
      const ok = await store.loadAddress(address);
      note = { text: ok ? `${store.load?.msg ?? 'added'} · ${store.load?.sub ?? ''}` : `${store.load?.msg ?? 'could not load it'} · ${store.load?.sub ?? ''}`, ok };
    } finally { busy = false; }
  }
  function previewIt() {
    const d = loadedHere[0];
    if (!d) return;
    const t = preview(store, d.kind);
    note = t === null ? { text: 'preview needs it on a track with an instrument', ok: false } : { text: `previewing on ${store.project.tracks[t]?.name ?? 'a track'}`, ok: true };
  }
  function usePreset(p: PresetLine, save: boolean) {
    const ref = presetInstances(p.entry)[0];
    if (!ref || !m.core) return;
    const specs = store.hello(ref)?.params ?? [];
    const params = m.core.presetParams(p.entry, specs);
    if (!Object.keys(params).length) { note = { text: `${p.name} sets nothing this module has`, ok: false }; return; }
    if (save) {
      const name = savePreset(ref.kind, p.name, params, store.hello(ref)?.presets);
      note = name ? { text: `saved ${name} to ${store.hello(ref)?.name ?? 'the module'}'s presets`, ok: true } : { text: 'that name is taken by a factory preset', ok: false };
    } else {
      applyPreset(store, ref, specs, { name: p.name, params, user: false });
      note = { text: `${p.name} on ${store.hello(ref)?.name ?? 'the module'}`, ok: true };
    }
  }
  // ---- songs, samples, clips, packs ------------------------------------------------------------------

  type OpenCore = typeof import('../nostr/open.ts');
  /** Closing the window stops a fetch: nothing is applied after it closes. */
  let stopOpen: AbortController | null = null;
  async function openDeps(signal: AbortSignal): Promise<{ core: OpenCore; deps: OpenDeps }> {
    const [core, lib, samples, clips] = await Promise.all([import('../nostr/open.ts'), import('../library.ts'), import('../samples.ts'), import('../audio-clips.ts')]);
    return { core, deps: {
      client: m.client!, store, placeAudioClip: clips.placeAudioClip, signal,
      openSong: async (zip) => lib.openedNote(await lib.openSongFile(store, zip)),
      putSample: samples.putSample, getSample: samples.getSample, decodeAudio: samples.decodeAudioFile,
      progress: (text) => { note = { text, ok: true }; },
    } };
  }
  const ACTION: Record<number, 'song' | 'sample' | 'clip' | 'pack'> = { 33572: 'song', 33575: 'sample', 33574: 'clip', 33576: 'pack' };
  const openLabel = (kind: number, track: string) => ({ song: 'OPEN AS A NEW PROJECT', sample: 'ADD TO SAMPLES', clip: `ADD TO ${track}`, pack: 'ADD ALL TO SAMPLES' })[ACTION[kind] ?? 'song'];
  /** Always an explicit click: fetch every file, check every hash, then apply it (or nothing). */
  async function openIt(entry: ParsedEvent) {
    if (busy || !m.client) return;
    busy = true;
    note = { text: 'checking · fetching · verifying file hashes', ok: true };
    try {
      stopOpen = new AbortController();
      const { core, deps } = await openDeps(stopOpen.signal);
      const act = ACTION[entry.event.kind];
      const r: Outcome = act === 'song' ? await core.openSong(entry, deps) : act === 'sample' ? await core.addSample(entry, deps)
        : act === 'clip' ? await core.addClip(entry, deps) : act === 'pack' ? await core.addPackSamples(entry, deps) : { ok: false, text: 'this kind does not open yet' };
      note = r;
    } catch (e) { note = { text: e instanceof Error ? e.message : String(e), ok: false }; }
    finally { busy = false; }
  }
  // Nested packs opened from the selected pack's members: a small back-stack, reset when another row is picked.
  let nested = $state.raw<{ root: string; stack: ParsedEvent[] }>({ root: '', stack: [] });
  const packStack = $derived(row && row.group === 'packs' && nested.root === row.key ? nested.stack : []);
  /** The pack whose members are listed: the last nested pack opened, else the selected one. */
  const pack = $derived(row && row.group === 'packs' ? (packStack.at(-1) ?? row.entry) : null);
  const trail = $derived(row ? [row.key, ...packStack.map((e) => e.key)] : []);
  function openNested(e: ParsedEvent) {
    if (!row || !m.core?.nestPack(trail, e.key).ok) return;
    nested = { root: row.key, stack: [...packStack, e] };
    note = null;
  }
  function backNested() { if (row) { nested = { root: row.key, stack: packStack.slice(0, -1) }; note = null; } }
  // A pack's members, looked up when it (or a nested pack) is shown.
  let members = $state.raw<{ key: string; entries: ParsedEvent[]; done: boolean } | null>(null);
  $effect(() => {
    const r = pack;
    if (!r || !m.client) { members = null; return; }
    if (untrack(() => members?.key) === r.key) return;
    const key = r.key, client = m.client;
    members = { key, entries: [], done: false };
    void import('../nostr/open.ts').then((core) => core.packMembers(r, client)).then(
      (entries) => { if (members?.key === key) members = { key, entries, done: true }; },
      () => { if (members?.key === key) members = { key, entries: [], done: true }; },
    );
  });
  const memberTitle = (e: ParsedEvent) => { const d = e.data as { title?: string; d?: string }; return (d.title || d.d || 'untitled').slice(0, 64); };
  const hasFiles = (e: ParsedEvent) => (e.data as { files?: { m: string; role?: string }[] }).files?.some((f) => (f.m.startsWith('audio/') && f.role !== 'preview') || f.role === 'index') ?? false;
  const packFiles = $derived(row && row.group === 'packs' ? hasFiles(row.entry) : false);
  // Module members load like a module row (hints: the member author's write relays, then the pack's relay).
  const memberTarget = (e: ParsedEvent) => m.core && m.feedDir ? m.core.loadTarget({ entry: e, source: row?.source ?? '' }, m.feedDir.writeRelays(e.event.pubkey)) : null;
  const memberPreset = (e: ParsedEvent): PresetLine => ({ key: e.key, name: memberTitle(e).toUpperCase(), by: '', entry: e });

  const selfPreset = $derived<PresetLine | null>(row && row.group === 'presets' ? { key: row.key, name: row.title.toUpperCase(), by: row.author, entry: row.entry } : null);
  const selfPresetHas = $derived(selfPreset ? presetInstances(selfPreset.entry).length > 0 : false);

  function commitFacet() {
    if (adding && facetValue.trim()) m.addFacet(`${adding}:${facetValue.trim()}`);
    adding = null;
    facetValue = '';
  }

  function onkey(e: KeyboardEvent) {
    const typing = e.target instanceof HTMLInputElement;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (adding) { adding = null; return; } closeDiscover(); return; }
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'd') { e.preventDefault(); e.stopPropagation(); closeDiscover(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); m.move(e.key === 'ArrowDown' ? 1 : -1); return; }
    // Enter adds only from the list (a row or the window itself), never from a focused button.
    const onRow = e.target === root || (e.target instanceof HTMLElement && e.target.hasAttribute('data-nostr-discover-row'));
    if (e.key === 'Enter' && onRow) { e.preventDefault(); e.stopPropagation(); void add(); return; }
    if (e.key === '/' && !typing) { e.preventDefault(); e.stopPropagation(); search?.focus(); return; }
    // Keep studio keys (SPACE, Q W E R, piano keys) out of the studio while this window has focus.
    e.stopPropagation();
  }

  onMount(() => { root?.focus(); void m.connect(); });
  // A sign-in (or sign-out) while the window is open reconnects with that account.
  $effect(() => { account.pubkey; untrack(() => { if (m.ready) void m.connect(); }); });
  onDestroy(() => { stopOpen?.abort(); m.close(); });

  const p = $derived(view.progress);
</script>

<div class="discover" role="dialog" aria-label="Discover" tabindex="-1" bind:this={root} onkeydown={onkey} onkeyup={(e) => e.stopPropagation()} data-nostr-discover data-source={m.source}>
  <div class="bar">
    <span class="title">DISCOVER</span><span class="kb">⌘⇧D</span>
    <div class="seg" role="tablist" aria-label="Whose">
      {#each SOURCES as s (s.id)}
        <button role="tab" aria-selected={m.source === s.id} class:on={m.source === s.id} onclick={() => m.setSource(s.id)} data-nostr-discover-source={s.id}>{s.label}</button>
      {/each}
    </div>
    <label class="search"><span class="sr">Search</span><input bind:this={search} value={m.text} oninput={(e) => m.setText(e.currentTarget.value)} placeholder="search modules, presets, songs, samples" data-nostr-discover-search /></label>
    <span class="prog" data-nostr-discover-progress data-people={p.people} data-reached={p.reached} data-relays={p.relays} data-answered={p.answered} data-slow={p.slow} data-done={p.done}>
      {#if p.people}<b>{p.reached}</b> OF {p.people} PEOPLE ·{' '}{/if}{p.relays} RELAYS · {p.answered} ANSWERED{#if p.slow}{' '}· {p.slow} SLOW{/if}
    </span>
    <span class="dot" class:busy={!p.done} title={p.done ? 'everyone within reach has been read' : 'still going through relays, a group at a time'}></span>
    <button class="x" aria-label="Close" onclick={closeDiscover}>✕</button>
  </div>

  <div class="grid">
    <aside class="side">
      <div class="col"><span class="lb">What</span>
        {#each KINDS as k (k.id)}
          <button class="kind" class:on={m.kind === k.id} onclick={() => m.setKind(k.id)} data-nostr-discover-kind={k.id} data-count={view.counts[k.id]}><span>{k.label}</span><span class="n">{view.counts[k.id]}</span></button>
        {/each}
      </div>
      <div class="col"><span class="lb">Facets</span>
        <div class="chips">
          {#each m.facets as f (f)}<button class="chip on" onclick={() => m.removeFacet(f)} title="remove" data-nostr-discover-facet={f}>{f} ×</button>{/each}
          {#each FACETS as f (f)}
            {#if adding === f}
              <!-- svelte-ignore a11y_autofocus -->
              <input class="chipin" autofocus placeholder={f === 'bpm' ? '90' : f === 'key' ? 'am' : 'effect'} bind:value={facetValue} onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commitFacet(); } }} onblur={commitFacet} data-nostr-discover-facet-input={f} />
            {:else}
              <button class="chip" onclick={() => { adding = f; facetValue = ''; }} data-nostr-discover-facet-add={f}>+ {f}</button>
            {/if}
          {/each}
        </div>
      </div>
      <div class="col how"><span class="lb">How {m.source === 'global' ? 'GLOBAL' : 'FOLLOWS'} works</span>
        {#if m.source === 'global'}Reads the wubl relay set. Signed in, also your own relays, your follows' and their follows'.
        {:else}Reads your follow list, then each person's own write relays (their outbox, kind 10002), a group at a time until everyone is read. +THEIR FOLLOWS widens to two hops, ranked by how many of your follows follow them.{/if}
      </div>
    </aside>

    <div class="list">
      <div class="head"><span></span><span>ITEM</span><span>BY</span><span>TRUST</span><span>WHEN</span></div>
      <div class="rows" role="listbox" aria-label="Results">
        {#if view.needsAccount}
          <div class="empty" data-nostr-discover-needs-account>
            <b>FOLLOWS needs to know who you are.</b>
            <span>Sign in, or paste an npub to just look: nothing is signed or published.</span>
            <span class="acts"><button class="pri" onclick={openSignIn} data-nostr-discover-signin>SIGN IN OR PASTE AN NPUB</button><button class="sec" onclick={() => m.setSource('global')}>SHOW GLOBAL</button></span>
          </div>
        {:else if view.error}
          <div class="empty" data-nostr-discover-error><b>Discovery failed.</b><span>{view.error}</span></div>
        {:else if !view.rows.length}
          <div class="empty" data-nostr-discover-empty>{p.done ? (m.source !== 'global' && !p.people ? 'You follow no one yet. Try GLOBAL.' : 'Nothing here yet.') : 'Asking relays…'}</div>
        {/if}
        {#each view.rows as r (r.key)}
          {@const g = glyph(r)}
          <button class="row" class:sel={r.key === m.selected} role="option" aria-selected={r.key === m.selected} onclick={() => m.select(r.key)} ondblclick={() => void add()}
            data-nostr-discover-row={r.key} data-kind={r.group} data-trust={r.trust.kind}>
            <span class="g" style:background={g.c}>{g.g}</span>
            <span class="it"><b>{r.title}</b><span class="sub">{r.subtitle}</span></span>
            <span class="by"><Avatar picture={r.picture} label={r.author} /><span class="byn">{r.author}</span></span>
            <span class="tr" style:color={TRUST_COLOR[r.trust.kind]}>{r.trust.text}</span>
            <span class="when">{m.core?.ago(r.createdAt) ?? ''}</span>
          </button>
        {/each}
      </div>
    </div>

    <section class="detail" data-nostr-discover-detail={row?.key ?? ''}>
      {#if row}
        {@const g = glyph(row)}
        <div class="dh"><span class="big" style:background={g.c}>{g.g}</span><span class="dt"><b>{row.title}</b><span class="meta">{row.subtitle.split(' · ')[0]?.toUpperCase()}{#if (row.entry.data as { license?: string }).license} · {(row.entry.data as { license?: string }).license}{/if}{#if (row.entry.data as { protocol?: string }).protocol} · protocol {(row.entry.data as { protocol?: string }).protocol}{/if}</span></span></div>
        {#if (row.entry.data as { description?: string }).description}<p class="desc">{(row.entry.data as { description?: string }).description?.slice(0, 400)}</p>{/if}
        <div class="facts">
          <div><span>BY</span><b class="byline"><Avatar picture={row.picture} label={row.author} size={20} />{row.author}{#if row.author !== 'you' && !row.author.startsWith('anon')} · {row.entry.event.pubkey.slice(0, 8)}…{/if}</b></div>
          <div data-nostr-discover-trust={row.trust.kind}><span>YOU</span><b style:color={TRUST_COLOR[row.trust.kind]}>{row.trust.kind === 'you' ? 'PUBLISHED THIS' : row.trust.kind === 'followed' ? 'FOLLOW THEM' : row.trust.kind === 'hops' ? row.trust.text : "DON'T KNOW THEM"}</b></div>
          {#if detail && detail.usedBy}<div><span>ALSO USED BY</span><b>{detail.usedBy} {detail.usedBy === 1 ? 'person' : 'people'} you follow</b></div>{/if}
          <div data-nostr-discover-found={detail?.foundOn ?? 0} data-of={detail?.ofRelays ?? 0}><span>FOUND ON</span><b>{!detail ? '…' : detail.ofRelays ? `${detail.foundOn} of their ${detail.ofRelays} relays` : `${detail.foundOn} relay${detail.foundOn === 1 ? '' : 's'}${detail.checked ? '' : '…'}`}</b></div>
          <div data-nostr-discover-reports={detail?.reports ?? 0}><span>REPORTS</span><b style:color={detail?.reports ? 'var(--pink)' : undefined}>{!detail ? '…' : detail.reports ? `${detail.reports} from people you trust` : 'none from people you trust'}</b></div>
        </div>

        <div class="acts">
          {#if row.group === 'modules'}
            <button class="pri" disabled={!target?.ok || busy} title={target && !target.ok ? target.reason : `Load it onto ${trackName}`} onclick={() => void add()} data-nostr-discover-add>{busy ? 'CHECKING…' : `ADD TO ${trackName}`}</button>
            <button class="sec" disabled={!loadedHere.length} title={loadedHere.length ? 'Play a short phrase through it' : 'Add it to a track first to preview it'} onclick={previewIt} data-nostr-discover-preview>▶ PREVIEW</button>
          {:else if row.group === 'presets' && selfPreset}
            <button class="pri" disabled={!selfPresetHas} title={selfPresetHas ? 'Set the module on this track to it' : 'Add its module to a track first'} onclick={() => usePreset(selfPreset, false)} data-nostr-discover-preset-apply={row.key}>APPLY</button>
            <button class="sec" disabled={!selfPresetHas} title={selfPresetHas ? 'Keep it in the module\'s presets' : 'Add its module to a track first'} onclick={() => usePreset(selfPreset, true)} data-nostr-discover-preset-save={row.key}>SAVE PRESET</button>
          {:else if ACTION[row.kind] && (row.group !== 'packs' || packFiles)}
            <button class="pri" disabled={busy} title="Fetch every file, check every hash, then add it" onclick={() => void openIt(row.entry)} data-nostr-discover-open={row.key}>{busy ? 'FETCHING…' : openLabel(row.kind, trackName)}</button>
          {:else if row.group !== 'packs'}
            <button class="pri" disabled title={soon ?? ''} data-nostr-discover-soon>OPEN · COMING SOON</button>
          {/if}
        </div>
        {#if target && !target.ok}<p class="why">{target.reason}</p>{:else if soon}<p class="why">{soon[0]?.toUpperCase()}{soon.slice(1)}.</p>{/if}
        {#if note}<p class="note" class:bad={!note.ok} data-nostr-discover-note>{note.text}</p>{/if}

        {#if row.group === 'packs' && pack}
          {#if packStack.length}
            {@const parent = packStack.length > 1 ? packStack[packStack.length - 2]! : row.entry}
            <div class="nest" data-nostr-discover-pack={pack.key} data-depth={packStack.length}>
              <button class="mini" onclick={backNested} title="Back to the pack that lists it" data-nostr-discover-pack-back>← BACK TO {memberTitle(parent).toUpperCase()}</button>
              <b>{memberTitle(pack).toUpperCase()}</b>
              {#if (pack.data as { description?: string }).description}<p class="desc">{(pack.data as { description?: string }).description?.slice(0, 400)}</p>{/if}
              {#if hasFiles(pack)}<button class="pri" disabled={busy} title="Fetch every file, check every hash, then add it" onclick={() => void openIt(pack)} data-nostr-discover-open={pack.key}>{busy ? 'FETCHING…' : 'ADD ALL TO SAMPLES'}</button>{/if}
            </div>
          {/if}
          <span class="lb" data-nostr-discover-members={members?.entries.length ?? 0}>In {packStack.length ? 'that' : 'this'} pack · {members ? (members.done ? members.entries.length : '…') : 0}</span>
          <div class="presets">
            {#each members?.entries ?? [] as e (e.key)}
              {@const act = m.core?.memberAction(e) ?? null}
              <div class="pr" data-nostr-discover-member={e.key} data-action={act ?? ''}>
                <b>{memberTitle(e).toUpperCase()}</b><span class="who">{act ?? 'item'}</span>
                {#if act === 'module'}
                  {@const t = memberTarget(e)}
                  <button class="mini" disabled={!t?.ok || busy} title={t && !t.ok ? t.reason : `Load it onto ${trackName}`} onclick={() => { if (t?.ok) void loadModule(t.address); }} data-nostr-discover-member-open={e.key} data-act="add">{`ADD TO ${trackName}`}</button><span></span>
                {:else if act === 'preset'}
                  {@const has = presetInstances(e).length > 0}
                  <button class="mini" disabled={!has} title={has ? 'Apply to the module in your song' : 'Add its module to a track first'} onclick={() => usePreset(memberPreset(e), false)} data-nostr-discover-member-open={e.key} data-act="apply">APPLY</button>
                  <button class="mini" disabled={!has} title={has ? 'Save to the module\'s presets' : 'Add its module to a track first'} onclick={() => usePreset(memberPreset(e), true)} data-nostr-discover-member-open={e.key} data-act="save">SAVE PRESET</button>
                {:else if act === 'pack'}
                  {@const can = m.core?.nestPack(trail, e.key) ?? { ok: false, reason: '' }}
                  <button class="mini" disabled={!can.ok} title={can.ok ? 'Show what is in it' : can.reason} onclick={() => openNested(e)} data-nostr-discover-member-open={e.key} data-act="open">OPEN</button><span></span>
                {:else if act}
                  <button class="mini" disabled={busy} title="Fetch, check every hash, then add it" onclick={() => void openIt(e)} data-nostr-discover-member-open={e.key} data-act={act}>{act === 'song' ? 'OPEN' : act === 'clip' ? `ADD TO ${trackName}` : 'ADD'}</button><span></span>
                {:else}<span class="who">this studio cannot open it</span><span></span>{/if}
              </div>
            {/each}
            {#if members?.done && !members.entries.length}<span class="who">none of its members were found on relays</span>{/if}
          </div>
        {/if}

        {#if row.group === 'modules'}
          <span class="lb">Presets for it · {detail?.presets.length ?? 0}</span>
          <div class="presets">
            {#each detail?.presets ?? [] as pr (pr.key)}
              {@const has = presetInstances(pr.entry).length > 0}
              <div class="pr" data-nostr-discover-preset={pr.key}>
                <b>{pr.name}</b><span class="who"><Avatar picture={pr.picture} label={pr.by} size={14} />{pr.by}</span>
                <button class="mini" disabled={!has} title={has ? 'Apply to the module in your song' : 'Add the module first'} onclick={() => usePreset(pr, false)} data-nostr-discover-preset-apply={pr.key}>APPLY</button>
                <button class="mini" disabled={!has} title={has ? 'Save to the module\'s presets' : 'Add the module first'} onclick={() => usePreset(pr, true)} data-nostr-discover-preset-save={pr.key}>SAVE</button>
              </div>
            {/each}
          </div>
        {/if}
        <p class="fine">Loading still verifies the author's signature and every file hash, as LOAD does today. Discovery only finds; it grants nothing.</p>
      {:else}
        <p class="fine">Pick an item to see who made it and who trusts it.</p>
      {/if}
    </section>
  </div>
</div>

<style>
  .discover { position: fixed; inset: 0; z-index: 38; background: var(--ground); color: var(--text); display: flex; flex-direction: column; outline: none; font-family: var(--sans); }
  .bar { height: 40px; flex-shrink: 0; display: flex; align-items: center; gap: 12px; padding: 0 14px; background: var(--panel); border-bottom: 1px solid var(--line); font-family: var(--mono); }
  .title { font: 800 13px var(--mono); }
  .kb { font-size: 10px; color: var(--muted); }
  .seg { display: flex; margin-left: 16px; border: 1px solid var(--line2); border-radius: 3px; overflow: hidden; }
  .seg button { height: 26px; padding: 0 12px; border: 0; background: none; color: #b4b4be; font: 800 10px var(--mono); cursor: pointer; }
  .seg button.on { background: var(--text); color: var(--ground); }
  .search { flex: 1; max-width: 420px; display: flex; }
  .sr { position: absolute; left: -9999px; }
  .search input { flex: 1; height: 26px; box-sizing: border-box; background: var(--ground); border: 1px solid var(--line2); border-radius: 3px; color: var(--text); font: 12px var(--mono); padding: 0 8px; }
  .prog { margin-left: auto; font-size: 10px; color: var(--muted); white-space: nowrap; }
  .prog b { color: var(--text); }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--green); flex-shrink: 0; }
  .dot.busy { background: var(--blue); }
  .x { background: none; border: 0; color: var(--muted); font-size: 14px; cursor: pointer; }
  .x:hover { color: var(--text); }
  .grid { flex: 1; min-height: 0; display: grid; grid-template-columns: 220px minmax(0, 1fr) 400px; }
  .side { background: var(--panel); border-right: 1px solid var(--line); padding: 14px; display: flex; flex-direction: column; gap: 16px; font-family: var(--mono); overflow: auto; }
  .col { display: flex; flex-direction: column; gap: 6px; }
  .lb { font: 600 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-transform: uppercase; }
  .kind { display: flex; justify-content: space-between; height: 26px; align-items: center; padding: 0 8px; border-radius: 3px; border: 1px solid var(--line); background: transparent; color: var(--text); font: 700 11px var(--mono); cursor: pointer; }
  .kind.on { border-color: var(--text); background: #1c1c22; }
  .kind .n { color: var(--muted); font-weight: 400; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; font-size: 10px; }
  .chip { padding: 3px 6px; border: 1px solid var(--line2); border-radius: 2px; color: var(--muted); background: none; font: 10px var(--mono); cursor: pointer; }
  .chip.on { border-color: var(--blue); color: #7da0ff; }
  .chipin { width: 70px; padding: 2px 5px; border: 1px solid var(--blue); border-radius: 2px; background: var(--ground); color: var(--text); font: 10px var(--mono); }
  .how { font-size: 10px; color: var(--muted); line-height: 1.5; }
  .list { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .head, .row { display: grid; grid-template-columns: 30px minmax(0, 1fr) 150px 130px 90px; gap: 10px; align-items: center; padding: 0 14px; }
  .head { padding-top: 8px; padding-bottom: 8px; border-bottom: 1px solid var(--line); font: 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .rows { flex: 1; overflow: auto; }
  .row { width: 100%; height: 50px; border: 0; border-bottom: 1px solid #17171c; background: transparent; color: var(--text); text-align: left; cursor: pointer; font-family: var(--sans); }
  .row:hover { background: #121216; }
  .row.sel { background: var(--card); box-shadow: inset 2px 0 0 var(--orange); }
  .g { width: 24px; height: 24px; border-radius: 3px; color: var(--ground); font: 800 9px var(--mono); display: flex; align-items: center; justify-content: center; }
  .it { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .it b { font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { font: 10px var(--mono); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .by { font-size: 12px; color: #c9c9d2; display: flex; align-items: center; gap: 6px; min-width: 0; }
  .byn { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .byline { display: inline-flex; align-items: center; gap: 6px; }
  .tr, .when { font: 10px var(--mono); }
  .when { color: var(--muted); }
  .empty { padding: 28px 18px; display: flex; flex-direction: column; gap: 8px; font: 12px/1.5 var(--sans); color: var(--soft); }
  .empty b { color: var(--text); font-size: 14px; }
  .detail { background: var(--panel); border-left: 1px solid var(--line); padding: 18px; display: flex; flex-direction: column; gap: 14px; overflow: auto; }
  .dh { display: flex; gap: 12px; align-items: center; }
  .big { width: 44px; height: 44px; flex-shrink: 0; border-radius: 4px; color: var(--ground); font: 800 14px var(--mono); display: flex; align-items: center; justify-content: center; }
  .dt { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .dt b { font-size: 22px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { font: 10px var(--mono); color: var(--muted); }
  .desc { margin: 0; font-size: 14px; line-height: 1.5; color: #c9c9d2; white-space: pre-line; overflow-wrap: anywhere; }
  .facts { background: var(--card); border-radius: 3px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; font-family: var(--mono); }
  .facts div { display: flex; justify-content: space-between; gap: 10px; font-size: 11px; }
  .facts span { color: var(--muted); white-space: nowrap; }
  .facts b { text-align: right; overflow-wrap: anywhere; }
  .acts { display: flex; gap: 6px; }
  .pri, .sec { height: 34px; padding: 0 12px; border-radius: 3px; font: 800 11px var(--mono); cursor: pointer; }
  .pri { flex: 1; border: 0; background: var(--text); color: var(--ground); text-transform: uppercase; }
  .sec { border: 1px solid var(--line2); background: none; color: var(--text); }
  .pri:disabled, .sec:disabled, .mini:disabled { opacity: 0.4; cursor: default; }
  .why, .note { margin: -6px 0 0; font: 10px/1.5 var(--mono); color: var(--muted); }
  .note { color: var(--green); }
  .note.bad { color: var(--pink); }
  .presets { display: flex; flex-direction: column; gap: 2px; font: 11px var(--mono); }
  .pr { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto; gap: 6px; height: 24px; align-items: center; }
  .pr b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .who { color: var(--muted); white-space: nowrap; display: inline-flex; align-items: center; gap: 4px; }
  .mini { border: 1px solid var(--line2); border-radius: 2px; background: none; color: var(--text); font: 700 9px var(--mono); padding: 2px 5px; cursor: pointer; }
  .nest { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 10px 12px; background: var(--card); border-radius: 3px; }
  .nest b { font-size: 16px; }
  .nest .pri { align-self: stretch; }
  .fine { margin: auto 0 0; font: 10px/1.5 var(--mono); color: var(--muted); }
  @media (max-width: 1299px) { .grid { grid-template-columns: 180px minmax(0, 1fr) 340px; } .head, .row { grid-template-columns: 30px minmax(0, 1fr) 110px 110px 70px; } }
</style>
