<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import type { DeviceRef, SongOrigin } from '@wubl/engine';
  import type { WaveformSource } from '@wubl/nostr';
  import type { Store } from '../state.svelte.ts';
  import { DiscoverModel, closeDiscover } from '../nostr/discover.svelte.ts';
  import { account, openSignIn, setWaveformSource, waveformSource } from '../nostr/account.svelte.ts';
  import { Audition } from '../nostr/audition.svelte.ts';
  import { hasAudio, hasPreview, playable, PreviewWindow, ROW, visibleRows } from '../nostr/preview-window.ts';
  import { drawable, songFiles, summary } from './discover-preview.ts';
  import { liveControl } from './live-control.ts';
  import DiscoverChart from './DiscoverChart.svelte';
  import DiscoverPreview from './DiscoverPreview.svelte';
  import type { KindFilter, Source } from '../nostr/discover.ts';
  import { ago, clampParams, comingSoon, coordinateOfKind, nestPack } from '../nostr/discover-ui.ts';
  import type { MemberView, PresetUse, RowView } from '../nostr/social.ts';
  import { applyPreset, preview, savePreset } from '../presets.ts';
  import type { Outcome } from '../nostr/open.ts';
  import Avatar from './Avatar.svelte';

  let { store }: { store: Store } = $props();

  const m = new DiscoverModel();
  const previews = new PreviewWindow();
  const audition = untrack(() => new Audition(store, m, previews));
  const waveforms = $derived(waveformSource());
  let settingsError = $state(false);
  function changeSource(select: HTMLSelectElement) {
    settingsError = !setWaveformSource(select.value as WaveformSource);
    if (settingsError) select.value = waveforms;
  }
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
  function glyph(r: RowView) {
    const g = GLYPH[r.group] ?? { g: '?', c: '#9A9AA6' };
    if (r.group === 'modules') return { g: initials(r.title), c: /instrument/.test(r.subtitle) ? '#3D7BFF' : '#1FD18A' };
    return g;
  }

  const row = $derived(m.row);
  const view = $derived(m.view);
  const detail = $derived(m.detail);
  const trackName = $derived(store.selectedTrack?.name ?? 'track');
  const target = $derived(row?.group === 'modules' ? detail?.target ?? null : null);
  const soon = $derived(row ? comingSoon(row.group) : null);

  // ---- studio modules this item maps to ---------------------------------------------------------

  function devices(): DeviceRef[] {
    const out: DeviceRef[] = [];
    const sel = store.selectedDevice;
    if (sel) out.push(sel);
    for (const t of store.project.tracks) for (const d of [t.instrument, ...t.effects]) if (d && d.id !== sel?.id) out.push(d);
    return out;
  }
  /** Instances in the song of the module behind a manifest coordinate set, or of a built-in id. */
  const instances = (coords: string[], builtIn: string[] = []): DeviceRef[] => devices().filter((d) => builtIn.includes(d.kind) || coords.includes(coordinateOfKind(d.kind) ?? ''));
  const presetInstances = (use: PresetUse | null | undefined): DeviceRef[] => use ? instances(use.manifests, use.builtIn) : [];
  const loadedHere = $derived(row?.group === 'modules' && detail ? instances(detail.manifests) : []);

  // ---- actions ------------------------------------------------------------------------------------

  async function add() {
    if (!row || !target?.ok) return;
    await loadModule(target.address);
  }
  /** LOAD by address: it fetches, checks the signature and every file hash, then mounts it through the host. */
  async function loadModule(address: string) {
    if (busy) return;
    audition.stop();
    busy = true;
    note = { text: 'checking · fetching · verifying signature and file hashes', ok: true };
    try {
      const ok = await store.loadAddress(address);
      note = { text: ok ? `${store.load?.msg ?? 'added'} · ${store.load?.sub ?? ''}` : `${store.load?.msg ?? 'could not load it'} · ${store.load?.sub ?? ''}`, ok };
    } finally { busy = false; }
  }
  function previewIt() {
    audition.stop();
    const d = loadedHere[0];
    if (!d) return;
    const t = preview(store, d.kind);
    note = t === null ? { text: 'preview needs it on a track with an instrument', ok: false } : { text: `previewing on ${store.project.tracks[t]?.name ?? 'a track'}`, ok: true };
  }
  function usePreset(p: { name: string; use: PresetUse }, save: boolean) {
    const ref = presetInstances(p.use)[0];
    if (!ref) return;
    const specs = store.hello(ref)?.params ?? [];
    const params = clampParams(p.use.params, specs);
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

  /** Closing the window stops a fetch: nothing is applied after it closes. */
  let stopOpen: AbortController | null = null;
  const ACTION: Record<number, 'song' | 'sample' | 'clip' | 'pack'> = { 33572: 'song', 33575: 'sample', 33574: 'clip', 33576: 'pack' };
  const openLabel = (kind: number, track: string) => ({ song: 'OPEN AS A NEW PROJECT', sample: 'ADD TO SAMPLES', clip: `ADD TO ${track}`, pack: 'ADD ALL TO SAMPLES' })[ACTION[kind] ?? 'song'];
  /** Always an explicit click: fetch every file, check every hash, then apply it (or nothing). */
  async function openIt(key: string, kind: number) {
    const session = m.session;
    if (busy || !session) return;
    audition.stop();
    busy = true;
    note = { text: 'checking · fetching · verifying file hashes', ok: true };
    try {
      const { signal } = stopOpen = new AbortController();
      const [lib, samples] = await Promise.all([import('../library.ts'), import('../samples.ts')]);
      // Fetched, checked and decoded in the session's worker; only the result is handed to the studio.
      const deps = {
        signal, openSong: async (zip: Uint8Array, origin?: SongOrigin) => lib.openedNote(await lib.openSongFile(store, zip, { origin })),
        putSample: async (pcm: Float32Array, name: string) => { const r = await samples.putSample(pcm, name); return r.ok ? { ok: true as const, id: r.id } : r; },
        getSample: samples.getSample, decodeAudio: samples.decodeAudioFile, progress: (text: string) => { note = { text, ok: true }; },
      };
      let r: Outcome;
      if (ACTION[kind] === 'clip') {
        const [core, clips, entry] = await Promise.all([import('../nostr/open.ts'), import('../audio-clips.ts'), session.entry(key)]);
        r = await core.addClip(entry, { signal, store, placeAudioClip: clips.placeAudioClip, putSample: samples.putSample,
          files: (e, xs) => session.files(e, xs, deps), audio: (e, x) => session.audio(e, x, deps) });
      } else r = await session.open(key, deps);
      note = r;
    } catch (e) { note = { text: e instanceof Error ? e.message : String(e), ok: false }; }
    finally { busy = false; }
  }
  // Nested packs opened from the selected pack's members: a small back-stack, reset when another row is picked.
  type Pack = Pick<MemberView, 'key' | 'title' | 'kind' | 'description' | 'hasFiles'>;
  let nested = $state.raw<{ root: string; stack: Pack[] }>({ root: '', stack: [] });
  const packStack = $derived(row && row.group === 'packs' && nested.root === row.key ? nested.stack : []);
  const top = $derived<Pack | null>(row ? { key: row.key, title: row.title, kind: row.kind, description: detail?.description, hasFiles: detail?.hasFiles ?? false } : null);
  /** The pack whose members are listed: the last nested pack opened, else the selected one. */
  const pack = $derived(row && row.group === 'packs' ? (packStack.at(-1) ?? top) : null);
  const trail = $derived(row ? [row.key, ...packStack.map((e) => e.key)] : []);
  function openNested(e: MemberView) {
    if (!row || !nestPack(trail, e.key).ok) return;
    nested = { root: row.key, stack: [...packStack, e] };
    note = null;
  }
  function backNested() { if (row) { nested = { root: row.key, stack: packStack.slice(0, -1) }; note = null; } }
  // A pack's members, looked up when it (or a nested pack) is shown.
  let members = $state.raw<{ key: string; entries: MemberView[]; done: boolean } | null>(null);
  $effect(() => {
    const key = pack?.key, session = m.session;
    if (!key || !session) { members = null; return; }
    if (untrack(() => members?.key) === key) return;
    members = { key, entries: [], done: false };
    void session.members(key).then(
      (entries) => { if (members?.key === key) members = { key, entries, done: true }; },
      () => { if (members?.key === key) members = { key, entries: [], done: true }; },
    );
  });
  const selfPreset = $derived(row?.group === 'presets' && detail?.use ? { name: row.title.toUpperCase(), use: detail.use } : null);
  const selfPresetHas = $derived(presetInstances(selfPreset?.use).length > 0);

  // ---- the list: only the rows in view (and a few around them) are in the page ------------------------
  const AROUND = 8;
  let list = $state<HTMLDivElement>();
  let inspector = $state<HTMLElement>();
  let scrolled = $state(0), height = $state(0), hidden = $state(document.hidden);
  const from = $derived(Math.max(0, Math.min(Math.floor(scrolled / ROW), view.rows.length) - AROUND));
  const inView = $derived(view.rows.slice(from, from + Math.ceil(height / ROW) + 2 * AROUND));
  const visible = $derived(hidden ? [] : visibleRows(view.rows, scrolled, height));
  const onScreen = $derived(new Set(visible.map(r => r.revision)));
  $effect(() => {
    // The inspector remains visible when its row scrolls away. Never request the virtual list's overscan.
    const session = m.session, source = waveforms;
    const rows = row && !hidden && height > 0 && !onScreen.has(row.revision) ? [row, ...visible] : visible;
    untrack(() => previews.update(session, source, rows));
  });
  const revision = $derived(row?.revision);
  $effect(() => {
    const id = revision;
    untrack(() => {
      if (audition.revision !== id) audition.stop();
      inspector?.scrollTo(0, 0);
      if (!busy) note = null;
    });
  });
  function reveal() {
    const y = m.index * ROW;
    if (!list || y < 0) return;
    if (y < list.scrollTop) list.scrollTop = y; else if (y + ROW > list.scrollTop + list.clientHeight) list.scrollTop = y + ROW - list.clientHeight;
  }

  function commitFacet() {
    if (adding && facetValue.trim()) m.addFacet(`${adding}:${facetValue.trim()}`);
    adding = null;
    facetValue = '';
  }

  function onkey(e: KeyboardEvent) {
    const typing = e.target instanceof HTMLInputElement;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (adding) { adding = null; return; } closeDiscover(); return; }
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'd') { e.preventDefault(); e.stopPropagation(); closeDiscover(); return; }
    if (e.target instanceof HTMLSelectElement || (e.target instanceof HTMLInputElement && e.target.type === 'range')) { e.stopPropagation(); return; }
    // Enter adds only from the list (a row or the window itself), never from a focused button.
    const onRow = e.target === root || (e.target instanceof HTMLElement && e.target.hasAttribute('data-nostr-discover-row'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      m.move(e.key === 'ArrowDown' ? 1 : -1);
      reveal();
      if (!typing) void tick().then(() => list?.querySelector<HTMLButtonElement>('.row.sel')?.focus({ preventScroll: true }));
      return;
    }
    if (e.code === 'Space' && onRow && row && playable(row)) {
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) void audition.toggle(row);
      return;
    }
    if (e.key === 'Enter' && onRow) { e.preventDefault(); e.stopPropagation(); void add(); return; }
    if (e.key === '/' && !typing) { e.preventDefault(); e.stopPropagation(); search?.focus(); return; }
    // Keep studio keys (SPACE, Q W E R, piano keys) out of the studio while this window has focus.
    e.stopPropagation();
  }

  onMount(() => { root?.focus(); });
  // A sign-in (or sign-out) while the window is open reconnects with that account.
  $effect(() => { account.pubkey; untrack(() => { void m.connect(); }); });
  onDestroy(() => { stopOpen?.abort(); audition.close(); previews.clear(); m.close(); });

  const p = $derived(view.progress);
</script>

<svelte:document onvisibilitychange={() => { hidden = document.hidden; if (hidden) audition.stop(); }} />

<div class="discover" role="dialog" aria-label="Discover" tabindex="-1" bind:this={root} onkeydown={onkey} onkeyup={(e) => e.stopPropagation()} data-nostr-discover data-source={m.source}>
  <div class="bar">
    <span class="title">DISCOVER</span><span class="kb">⌘⇧D</span>
    <div class="seg" role="tablist" aria-label="Whose">
      {#each SOURCES as s (s.id)}
        <button role="tab" aria-selected={m.source === s.id} class:on={m.source === s.id} onclick={() => m.setSource(s.id)} data-nostr-discover-source={s.id}>{s.label}</button>
      {/each}
    </div>
    <label class="search"><span class="sr">Search</span><input bind:this={search} value={m.text} oninput={(e) => m.setText(e.currentTarget.value)} placeholder="Search Discover" data-nostr-discover-search /></label>
    <span class="prog" data-nostr-discover-progress data-people={p.people} data-reached={p.reached} data-relays={p.relays} data-answered={p.answered} data-slow={p.slow} data-done={p.done}>
      {#if p.people}<b>{p.reached}</b> OF {p.people} {p.people === 1 ? 'PERSON' : 'PEOPLE'} ·{' '}{/if}{p.relays} {p.relays === 1 ? 'RELAY' : 'RELAYS'} · {p.answered} ANSWERED{#if p.slow}{' '}· {p.slow} SLOW{/if}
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
      <div class="col how">
        <label class="lb" for="waveforms">Waveforms</label>
        <select id="waveforms" data-discover-waveforms value={waveforms} onchange={e => changeSource(e.currentTarget)} aria-describedby="waveform-mode">
          <option value="auto">Auto</option>
          <option value="publisher">Publisher only</option>
          <option value="local">Local only</option>
        </select>
        <span id="waveform-mode">
          {#if waveforms === 'auto'}Use the publisher’s waveform when available. Otherwise, fetch the audio to draw it locally.
          {:else if waveforms === 'local'}Fetch audio for visible results and draw waveforms from the verified files.
          {:else}Only show waveforms supplied by publishers. Audio loads when you press Play.{/if}
        </span>
        {#if settingsError}<span role="alert">Couldn’t save this setting. Try again.</span>{/if}
      </div>
      <div class="col how"><span class="lb">How {m.source === 'global' ? 'GLOBAL' : 'FOLLOWS'} works</span>
        {#if m.source === 'global'}Reads the wubl relay set. Signed in, also your own relays, your follows' and their follows'.
        {:else}Reads your follow list, then each person's own write relays (their outbox, kind 10002), a group at a time until everyone is read. +THEIR FOLLOWS widens to two hops, ranked by how many of your follows follow them.{/if}
      </div>
    </aside>

    <div class="list">
      <div class="head"><span></span><span>ITEM</span><span>PREVIEW</span><span>BY</span><span>TRUST</span><span>WHEN</span></div>
      <div class="rows" role="list" aria-label="Results" bind:this={list} bind:clientHeight={height} onscroll={() => { scrolled = list?.scrollTop ?? 0; }} data-count={view.rows.length}>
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
        <div class="all" style:--row={ROW + 'px'} style:height={`${view.rows.length * ROW}px`} style:padding-top={`${from * ROW}px`}>
        {#each inView as r, i (r.key)}
          {@const g = glyph(r)}
          {@const active = audition.revision === r.revision}
          {@const selected = r.key === m.selected}
          {@const thumb = onScreen.has(r.revision) ? previews.values.get(r.revision) : undefined}
          <div class="result" role="listitem" aria-setsize={view.rows.length} aria-posinset={from + i + 1} style:--accent={g.c}>
            <button class="row" class:sel={selected} tabindex={selected ? 0 : -1} aria-current={selected} aria-keyshortcuts={playable(r) ? 'Space' : undefined}
              onclick={() => m.select(r.key)} ondblclick={() => void add()}
              data-nostr-discover-row={r.key} data-kind={r.group} data-trust={r.trust.kind}>
              {#if playable(r)}<span></span>{:else}<span class="g">{g.g}</span>{/if}
              <span class="it"><b>{r.title}</b><span class="sub">
                {#each summary(r, thumb) as field, index}<span>{index ? ' · ' : ''}{field}</span>{/each}
              </span></span>
              <span class="thumb" data-discover-visual={thumb ? r.key : undefined} data-source={thumb?.kind === 'audio' ? thumb.source : undefined}>
                {#if thumb && thumb.kind !== 'error' && drawable(thumb)}
                  <DiscoverChart data={thumb} color={g.c} position={active && audition.playing ? audition.progress : undefined} />
                {:else if thumb?.kind === 'song'}
                  <span>{songFiles(thumb)}</span>
                {:else if thumb?.kind === 'notes'}No notes
                {:else if thumb?.kind === 'audio'}<span title={thumb.reason}>{waveforms === 'publisher' ? 'No waveform' : 'Play to load'}</span>
                {:else if thumb?.kind === 'error'}<span title={thumb.message}>Unavailable</span>
                {:else if hasPreview(r)}…{/if}
              </span>
              <span class="by"><Avatar picture={r.picture} label={r.author} /><span class="byn">{r.author}</span></span>
              <span class="tr" style:color={TRUST_COLOR[r.trust.kind]}>{r.trust.text}</span>
              <span class="when">{ago(r.createdAt)}</span>
            </button>
            {#if playable(r)}
              {@const action = active ? (audition.playing ? 'Stop' : 'Cancel') : 'Play'}
              <button class="g listen" class:active tabindex={selected ? 0 : -1} aria-label={action + ' ' + r.title}
                {...liveControl(store, action + ' ' + r.title + ' · Space', !active && !hasAudio(r))} onclick={() => void audition.toggle(r)}
                data-discover-play={r.key} data-playing={active && audition.playing}>
                {#if active && !audition.playing}…{:else}
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
                    {#if active}<rect x="2" y="2" width="10" height="10" rx="1" />{:else}<path d="M3 1 13 7 3 13Z"/>{/if}
                  </svg>
                {/if}
              </button>
            {/if}
          </div>
        {/each}
        </div>
      </div>
    </div>

    <section class="detail" bind:this={inspector} data-nostr-discover-detail={row?.key ?? ''}>
      {#if row}
        {@const g = glyph(row)}
        <div class="dh">
          <span class="big" style:background={g.c}>{g.g}</span>
          <span class="dt"><b>{row.title}</b><span class="meta">{[row.subtitle.split(' · ')[0]?.toUpperCase(), playable(row) && row.subtype?.toUpperCase(),
            detail?.license, detail?.protocol && 'protocol ' + detail.protocol].filter(Boolean).join(' · ')}</span></span>
        </div>
        {#if hasPreview(row)}
          {#key row.revision}
            <DiscoverPreview {row} {audition} data={previews.values.get(row.revision)} color={g.c} {store} />
          {/key}
        {/if}
        {#if detail?.description}<p class="desc">{detail?.description}</p>{/if}
        <div class="facts">
          <div><span>BY</span><b class="byline"><Avatar picture={row.picture} label={row.author} size={20} />{row.author}{row.author !== 'you' && !row.author.startsWith('anon') ? ' · ' + row.pubkey.slice(0, 8) + '…' : ''}</b></div>
          <div data-nostr-discover-trust={row.trust.kind}><span>YOU</span><b style:color={TRUST_COLOR[row.trust.kind]}>{row.trust.kind === 'you' ? 'PUBLISHED THIS' : row.trust.kind === 'followed' ? 'FOLLOW THEM' : row.trust.kind === 'hops' ? row.trust.text : "DON'T KNOW THEM"}</b></div>
          {#if detail && detail.usedBy}<div><span>ALSO USED BY</span><b>{detail.usedBy} {detail.usedBy === 1 ? 'person' : 'people'} you follow</b></div>{/if}
          <div data-nostr-discover-found={detail?.foundOn ?? 0} data-of={detail?.ofRelays ?? 0}><span>FOUND ON</span><b>{!detail ? '…' : detail.ofRelays === 1 && detail.foundOn === 1 ? 'their only relay' : detail.ofRelays ? `${detail.foundOn} of their ${detail.ofRelays} relay${detail.ofRelays === 1 ? '' : 's'}` : `${detail.foundOn} relay${detail.foundOn === 1 ? '' : 's'}${detail.checked ? '' : '…'}`}</b></div>
          <div data-nostr-discover-reports={detail?.reports ?? 0}><span>REPORTS</span><b style:color={detail?.reports ? 'var(--pink)' : undefined}>{!detail ? '…' : detail.reports ? `${detail.reports} from people you trust` : 'none from people you trust'}</b></div>
        </div>

        <div class="acts">
          {#if row.group === 'modules'}
            <button class="pri" disabled={!target?.ok || busy} title={target && !target.ok ? target.reason : `Load it onto ${trackName}`} onclick={() => void add()} data-nostr-discover-add>{busy ? 'CHECKING…' : `ADD TO ${trackName}`}</button>
            <button class="sec" disabled={!loadedHere.length && !store.liveRender}
              {...liveControl(store, loadedHere.length ? 'Play a short phrase through it' : 'Add it to a track first to preview it')} onclick={previewIt} data-nostr-discover-preview>▶ PREVIEW</button>
          {:else if row.group === 'presets'}
            <button class="pri" disabled={!selfPresetHas} title={selfPresetHas ? 'Set the module on this track to it' : 'Add its module to a track first'} onclick={() => { if (selfPreset) usePreset(selfPreset, false); }} data-nostr-discover-preset-apply={row.key}>APPLY</button>
            <button class="sec" disabled={!selfPresetHas} title={selfPresetHas ? 'Keep it in the module\'s presets' : 'Add its module to a track first'} onclick={() => { if (selfPreset) usePreset(selfPreset, true); }} data-nostr-discover-preset-save={row.key}>SAVE PRESET</button>
          {:else if ACTION[row.kind] && (row.group !== 'packs' || detail?.hasFiles)}
            <button class="pri" disabled={busy} title="Fetch every file, check every hash, then add it" onclick={() => void openIt(row.key, row.kind)} data-nostr-discover-open={row.key}>{busy ? 'FETCHING…' : openLabel(row.kind, trackName)}</button>
          {:else if row.group !== 'packs'}
            <button class="pri" disabled title={soon ?? ''} data-nostr-discover-soon>OPEN · COMING SOON</button>
          {/if}
        </div>
        {#if target && !target.ok}<p class="why">{target.reason}</p>{:else if soon}<p class="why">{soon[0]?.toUpperCase()}{soon.slice(1)}.</p>{/if}
        {#if note}<p class="note" class:bad={!note.ok} data-nostr-discover-note>{note.text}</p>{/if}

        {#if row.group === 'packs' && pack}
          {#if packStack.length}
            {@const parent = packStack.length > 1 ? packStack[packStack.length - 2]! : row}
            <div class="nest" data-nostr-discover-pack={pack.key} data-depth={packStack.length}>
              <button class="mini" onclick={backNested} title="Back to the pack that lists it" data-nostr-discover-pack-back>← BACK TO {parent.title.toUpperCase()}</button>
              <b>{pack.title.toUpperCase()}</b>
              {#if pack.description}<p class="desc">{pack.description}</p>{/if}
              {#if pack.hasFiles}<button class="pri" disabled={busy} title="Fetch every file, check every hash, then add it" onclick={() => void openIt(pack.key, pack.kind)} data-nostr-discover-open={pack.key}>{busy ? 'FETCHING…' : 'ADD ALL TO SAMPLES'}</button>{/if}
            </div>
          {/if}
          <span class="lb" data-nostr-discover-members={members?.entries.length ?? 0}>In {packStack.length ? 'that' : 'this'} pack · {members ? (members.done ? members.entries.length : '…') : 0}</span>
          <div class="presets">
            {#each members?.entries ?? [] as e (e.key)}
              {@const act = e.act}
              <div class="pr" data-nostr-discover-member={e.key} data-action={act ?? ''}>
                <b>{e.title.toUpperCase()}</b><span class="who">{act ?? 'item'}</span>
                {#if act === 'module'}
                  {@const t = e.target}
                  <button class="mini" disabled={!t?.ok || busy} title={t && !t.ok ? t.reason : `Load it onto ${trackName}`} onclick={() => { if (t?.ok) void loadModule(t.address); }} data-nostr-discover-member-open={e.key} data-act="add">{`ADD TO ${trackName}`}</button><span></span>
                {:else if act === 'preset'}
                  {@const has = presetInstances(e.use).length > 0}
                  <button class="mini" disabled={!has} title={has ? 'Apply to the module in your song' : 'Add its module to a track first'} onclick={() => { if (e.use) usePreset({ name: e.title.toUpperCase(), use: e.use }, false); }} data-nostr-discover-member-open={e.key} data-act="apply">APPLY</button>
                  <button class="mini" disabled={!has} title={has ? 'Save to the module\'s presets' : 'Add its module to a track first'} onclick={() => { if (e.use) usePreset({ name: e.title.toUpperCase(), use: e.use }, true); }} data-nostr-discover-member-open={e.key} data-act="save">SAVE PRESET</button>
                {:else if act === 'pack'}
                  {@const can = nestPack(trail, e.key)}
                  <button class="mini" disabled={!can.ok} title={can.ok ? 'Show what is in it' : can.reason} onclick={() => openNested(e)} data-nostr-discover-member-open={e.key} data-act="open">OPEN</button><span></span>
                {:else if act}
                  <button class="mini" disabled={busy} title="Fetch, check every hash, then add it" onclick={() => void openIt(e.key, e.kind)} data-nostr-discover-member-open={e.key} data-act={act}>{act === 'song' ? 'OPEN' : act === 'clip' ? `ADD TO ${trackName}` : 'ADD'}</button><span></span>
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
              {@const has = presetInstances(pr.use).length > 0}
              <div class="pr" data-nostr-discover-preset={pr.key}>
                <b>{pr.name}</b><span class="who"><Avatar picture={pr.picture} label={pr.by} size={14} />{pr.by}</span>
                <button class="mini" disabled={!has} title={has ? 'Apply to the module in your song' : 'Add the module first'} onclick={() => usePreset(pr, false)} data-nostr-discover-preset-apply={pr.key}>APPLY</button>
                <button class="mini" disabled={!has} title={has ? 'Save to the module\'s presets' : 'Add the module first'} onclick={() => usePreset(pr, true)} data-nostr-discover-preset-save={pr.key}>SAVE</button>
              </div>
            {/each}
          </div>
        {/if}
        <p class="fine">{#if playable(row)}↑ ↓ Select · Space Play / Stop · Esc Close<br />Previews leave your song and library unchanged.{:else}Loading verifies the author's signature and every file hash. Discovery grants no permissions.{/if}</p>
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
  .search { flex: 1; min-width: 0; max-width: 420px; display: flex; }
  .sr { position: absolute; left: -9999px; }
  .search input { flex: 1; height: 26px; box-sizing: border-box; background: var(--ground); border: 1px solid var(--line2); border-radius: 3px; color: var(--text); font: 12px var(--mono); padding: 0 8px; }
  .prog { margin-left: auto; font-size: 10px; color: var(--muted); white-space: nowrap; }
  .prog b { color: var(--text); }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--green); flex-shrink: 0; }
  .dot.busy { background: var(--blue); }
  .x { background: none; border: 0; color: var(--muted); font-size: 14px; cursor: pointer; }
  .x:hover { color: var(--text); }
  .grid { flex: 1; min-height: 0; display: grid; grid-template-columns: clamp(180px, 14.5vw, 220px) minmax(0, 1fr) clamp(340px, 27vw, 400px); }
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
  .how select { height: 28px; padding: 0 6px; background: var(--card); color: var(--text); border: 1px solid var(--line2); border-radius: 3px; font: 700 11px var(--mono); cursor: pointer; }
  .how select:focus-visible { outline: 2px solid var(--orange); }
  .how [role="alert"] { color: var(--pink); }
  .list { display: flex; flex-direction: column; min-width: 0; min-height: 0; --pad: 14px; container-type: inline-size; }
  .head, .row { display: grid; grid-template-columns: 30px minmax(0, 1fr) clamp(130px, 24cqw, 360px) clamp(104px, 15cqw, 170px) clamp(90px, 12cqw, 130px) clamp(66px, 8cqw, 90px); gap: 12px; align-items: center; padding: 0 var(--pad); }
  .head { padding-top: 8px; padding-bottom: 8px; border-bottom: 1px solid var(--line); font: 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .rows { flex: 1; overflow: auto; overflow-anchor: none; }
  .all { box-sizing: border-box; overflow: hidden; }
  .result { position: relative; }
  .row { width: 100%; height: var(--row); border: 0; border-bottom: 1px solid #1b1b20; background: transparent; color: var(--text); text-align: left; cursor: pointer; font-family: var(--sans); }
  .row:focus-visible { outline-offset: -2px; }
  .result:hover .row:not(.sel) { background: #121216; }
  .row.sel { background: var(--card); box-shadow: inset 2px 0 0 var(--orange); }
  .thumb { height: 32px; min-width: 0; display: flex; align-items: center; font: 10px var(--mono); color: var(--muted); margin-right: 14px; }
  .g { width: 28px; height: 28px; border-radius: 3px; background: var(--accent); color: var(--ground); font: 800 10px var(--mono); display: flex; align-items: center; justify-content: center; }
  .listen { position: absolute; left: var(--pad); top: calc(50% - 14px); border: 0; padding: 0; }
  .listen:hover, .listen.active { background: var(--text); }
  .it { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .it b { font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { display: flex; flex-wrap: wrap; height: 14px; font: 10px/14px var(--mono); color: var(--muted); overflow: hidden; }
  .sub span { flex: none; max-width: 100%; white-space: pre; overflow: hidden; text-overflow: ellipsis; }
  .by { font-size: 12px; color: #c9c9d2; display: flex; align-items: center; gap: 6px; min-width: 0; }
  .byn { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .byline { display: inline-flex; align-items: center; gap: 6px; }
  .tr, .when { font: 10px var(--mono); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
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
  @container (max-width: 780px) {
    .head, .row { grid-template-columns: 28px minmax(0, 1fr) 22cqw 14cqw 86px 62px; gap: 8px; }
    .thumb { margin-right: 6px; }
    .tr, .when { font-size: 9px; }
  }
  @media (max-width: 1299px) {
    .list { --pad: 10px; }
    .side, .detail { padding: 12px; gap: 12px; }
    .bar { gap: 8px; }
    .seg { margin-left: 4px; }
    .search input { min-width: 0; }
  }
</style>
