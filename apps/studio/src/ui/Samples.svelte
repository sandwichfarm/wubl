<script lang="ts">
  // SAMPLES (issue #47): search the sample store by words, filters and similarity; see what each sample measured;
  // say what you know about it (tags, licence); make edited copies; and lay samples across the keys of the
  // selected track (multisampling: key ranges, velocity layers, round robin). Everything here the agent does
  // with the `sample` tool.
  import type { Store } from '../state.svelte.ts';
  import { searchSamples, categoryOf } from '../sample-search.ts';
  import type { SampleInfo } from '../samples.ts';
  import { licenseId, licenseOf, SHORTLIST } from '../licenses/catalogue.ts';
  import { noteName } from '../analysis/audio.ts';
  import { dragGesture, dropEl, openMenu, SEP } from './gesture.ts';
  import { pickSample, previewSample } from './audio-ui.ts';
  import type { MapMode } from '../audio-work.ts';
  import SoundGenerate from './SoundGenerate.svelte';
  import SoundCommissions from './SoundCommissions.svelte';

  let { store }: { store: Store } = $props();
  let query = $state('');
  let cats = $state<string[]>([]);
  let commercial = $state(false);
  let like = $state<string | null>(null);
  let sel = $state<string | null>(null);
  let picked = $state<string[]>([]);
  let busy = $state('');
  let tab = $state<'library' | 'generate' | 'commissions'>('library');
  // SHOW IN SAMPLES from the chat opens COMMISSIONS (the pane scrolls to the commission and clears the request).
  $effect(() => { if (store.sound.focus) tab = 'commissions'; });

  const CHIPS = ['kick', 'snare', 'hat', 'perc', 'bass', 'keys', 'pad', 'drum-loop', 'fx'] as const;
  const COLOR: Record<string, string> = {
    kick: '#FF6B1A', snare: '#FFD21F', clap: '#FFD21F', hat: '#19D3E6', cymbal: '#19D3E6', perc: '#FF3DA8', tom: '#FF6B1A',
    bass: '#3D7BFF', lead: '#9B5CFF', keys: '#9B5CFF', pad: '#1FD18A', vocal: '#F4F4F4', fx: '#8A8A96', 'drum-loop': '#FF3DA8', 'music-loop': '#1FD18A', texture: '#8A8A96',
  };
  // What a sample is under: unsaid, the musician's own (the song's licence covers it), a music licence, or royalty-free.
  const LICENSES = ['', 'own', ...SHORTLIST.filter((l) => l.group === 'music').map((l) => l.id), 'royalty-free'];
  const licenseLabel = (v: string) => (!v ? '—' : v === 'own' || v === 'royalty-free' ? v : licenseOf(v).short);

  const hits = $derived(searchSamples(store.samples, {
    query, limit: 100,
    ...(like ? { like } : {}),
    filters: { ...(cats.length ? { category: cats } : {}), ...(commercial ? { license: 'commercial-use' } : {}) },
  }));
  const info = $derived(sel ? store.samples.find((x) => x.id === sel) ?? null : null);
  const t = $derived(info?.traits);
  const likeName = $derived(like ? store.samples.find((x) => x.id === like)?.name ?? '' : '');
  const unmeasured = $derived(store.samples.filter((x) => !x.traits).length);

  const secs = (s: number) => (s < 1 ? `${Math.round(s * 1000)}ms` : s < 10 ? `${s.toFixed(1)}s` : `${Math.round(s)}s`);
  const pct = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}`);
  const n1 = (x: number | null | undefined, unit = '') => (x === null || x === undefined ? '—' : `${Math.round(x * 10) / 10}${unit}`);
  const toggle = (xs: string[], x: string) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);
  const glyph = (x: SampleInfo) => (categoryOf(x) ?? '∿').replace('drum-loop', 'lp').replace('music-loop', 'ml').slice(0, 2).toUpperCase();

  // ABOUT: what people say, edited in place, saved on SAVE.
  let tags = $state(''), license = $state(''), attribution = $state(''), source = $state(''), category = $state('');
  $effect(() => {
    const a = info?.about;
    tags = (a?.tags ?? []).join(', '); license = licenseId(a?.license) ?? a?.license ?? ''; attribution = a?.attribution ?? ''; source = a?.source ?? ''; category = a?.category ?? '';
  });
  async function saveAbout() {
    if (!info) return;
    const about = {
      ...(tags.trim() ? { tags: tags.split(',').map((x) => x.trim()).filter(Boolean) } : {}),
      ...(license ? { license } : {}), ...(attribution.trim() ? { attribution: attribution.trim() } : {}),
      ...(source.trim() ? { source: source.trim() } : {}), ...(category ? { category } : {}),
    };
    await store.describeSample(info.id, Object.keys(about).length ? about : null);
    store.flash(`saved ${info.name}`);
  }

  // EDIT: a copy with these changes.
  let fadeIn = $state(0), fadeOut = $state(0), semis = $state(0), trim = $state(true), snap = $state(true), norm = $state(false), rev = $state(false);
  async function makeCopy() {
    if (!info) return;
    busy = 'edit';
    const r = await store.editSample(info.id, {
      ...(trim ? { trim_silence: true } : {}), ...(snap ? { snap: true } : {}), ...(fadeIn ? { fade_in_ms: fadeIn } : {}), ...(fadeOut ? { fade_out_ms: fadeOut } : {}),
      ...(norm ? { normalize_db: -1 } : {}), ...(semis ? { pitch_semis: semis } : {}), ...(rev ? { reverse: true } : {}),
    });
    busy = '';
    if (r.ok) { sel = r.id; store.flash(`made ${r.info.name}`); }
  }

  // KEYMAP of the selected track.
  const track = $derived(store.selectedTrack);
  const km = $derived(track.instrument?.keymap);
  const LO = 24, HI = 108;
  const keys = Array.from({ length: HI - LO + 1 }, (_, i) => LO + i);
  const black = (k: number) => [1, 3, 6, 8, 10].includes(k % 12);
  async function map(mode: MapMode) {
    const ids = picked.length ? picked : sel ? [sel] : [];
    if (!ids.length) { store.flash('tick samples (or select one) to map'); return; }
    busy = 'map';
    const r = await store.mapSamples(store.track, ids, mode, { replace: true });
    busy = '';
    if (r.ok) { store.flash(`${track.name}: ${r.keymap.zones.length} zones`); picked = []; }
  }
  function removeZone(i: number) {
    if (!km) return;
    store.setKeymap(store.track, { ...km, zones: km.zones.filter((_, j) => j !== i) });
  }
  function setRr(rr: 'cycle' | 'random') { if (km) store.setKeymap(store.track, { ...km, ...(rr === 'random' ? { rr } : { rr: undefined }) }); }
  const zoneColor = (i: number) => ['#3D7BFF', '#1FD18A', '#9B5CFF', '#FF6B1A', '#19D3E6', '#FFD21F', '#FF3DA8'][i % 7]!;

  function rowDrag(e: PointerEvent, x: SampleInfo) {
    dragGesture(store, e, {
      copyable: false,
      ghost: { label: `∿ ${x.name}`, color: COLOR[categoryOf(x) ?? ''] ?? 'var(--text)' },
      resolve: (el) => {
        const c = dropEl(el, 'drop-cell');
        if (c) {
          const [ti, ri] = c.dataset.dropCell!.split(':').map(Number) as [number, number];
          const tr = store.project.tracks[ti]!;
          return { rect: c.getBoundingClientRect(), label: `${tr.name} · slot ${ri + 1}`, verb: () => (tr.slots[ri] ? 'REPLACE' : 'CLIP'), apply: () => void store.placeSample(x.id, ti, ri) };
        }
        const k = dropEl(el, 'drop-key');
        if (k) {
          const key = Number(k.dataset.dropKey);
          return {
            rect: k.getBoundingClientRect(), label: `${track.name} · ${noteName(key)}`, verb: () => 'ZONE',
            apply: () => { const z = { sample: x.id, frames: x.frames, root: x.traits?.root ?? key, lo: key, hi: key }; store.setKeymap(store.track, { ...(km ?? {}), zones: [...(km?.zones ?? []), z] }, { replace: true }); },
          };
        }
        return null;
      },
    });
  }
  function rowMenu(e: MouseEvent, x: SampleInfo) {
    openMenu(store, e, `sample · ${x.name}`, [
      { label: 'Preview', run: () => void previewSample(x.id) },
      { label: `Put in ${track.name} · slot ${store.scene + 1}`, run: () => void store.placeSample(x.id) },
      { label: 'Find similar', run: () => { like = x.id; sel = x.id; } },
      { label: `Play across ${track.name}'s keys`, run: () => void store.mapSamples(store.track, [x.id], 'single', { replace: true }) },
      SEP,
      { label: 'Import sample…', hint: '⌘I', run: () => pickSample() },
      { label: 'Delete', danger: true, run: () => void store.deleteSample(x.id) },
    ]);
  }
</script>

<div class="smp" data-samples-pane>
  <div class="tabs" role="tablist">
    {#each [['library', 'LIBRARY'], ['generate', 'GENERATE'], ['commissions', 'COMMISSIONS']] as [k, l] (k)}<button role="tab" aria-selected={tab === k} class:on={tab === k} onclick={() => (tab = k as typeof tab)} data-sound-tab={k}>{l}</button>{/each}
  </div>
  {#if tab === 'generate'}<SoundGenerate {store} ondone={() => (tab = 'commissions')} />
  {:else if tab === 'commissions'}<SoundCommissions {store} />
  {:else}
  <div class="q">
    <input type="search" placeholder="short warm dusty kick" aria-label="Search samples" bind:value={query} data-sample-search onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Escape') query = ''; }} />
    <button class="imp" title="Import audio files (⌘I)" onclick={() => pickSample()}>IMPORT</button>
  </div>
  <div class="chips">
    {#each CHIPS as c (c)}<button class:on={cats.includes(c)} style:--c={COLOR[c]} onclick={() => (cats = toggle(cats, c))}>{c}</button>{/each}
    <button class:on={commercial} title="Only samples whose licence allows commercial use (own, royalty-free, or a licence whose terms allow it: CC0, CC BY, CC BY-SA, public domain…)" onclick={() => (commercial = !commercial)}>commercial-use</button>
    {#if like}<button class="on like" title="Ranked by sound similarity: click to stop" onclick={() => (like = null)}>like {likeName} ×</button>{/if}
  </div>
  <div class="meta">{hits.length} of {store.samples.length}{unmeasured ? ` · measuring ${unmeasured}…` : ''}{picked.length ? ` · ${picked.length} ticked` : ''}</div>

  <div class="list" data-sample-results>
    {#each hits as h (h.info.id)}
      {@const x = h.info}
      <div class="row" class:sel={sel === x.id} data-sample-row={x.id}>
        <input type="checkbox" aria-label={`Tick ${x.name} for mapping`} checked={picked.includes(x.id)} onchange={() => (picked = toggle(picked, x.id))} />
        <button class="pv" aria-label={`Preview ${x.name}`} title="Preview" onclick={() => void previewSample(x.id)}>▶</button>
        <button class="nm" data-menu title={`${x.name} · ${h.why.join(', ') || 'drag onto a cell or a key'}`} onpointerdown={(e) => rowDrag(e, x)} oncontextmenu={(e) => rowMenu(e, x)} onclick={() => (sel = x.id)}>
          <span class="g" style:background={COLOR[categoryOf(x) ?? ''] ?? '#4A4A55'}>{glyph(x)}</span>
          <span class="n">{x.name.replace(/\.[a-z0-9]{1,5}$/i, '')}</span>
          <span class="k">{x.traits?.root_note ?? (x.traits?.bpm ? `${x.traits.bpm}bpm` : '')}</span>
          <span class="s">{secs(x.traits ? x.traits.sound_ms / 1000 : x.seconds)}</span>
        </button>
      </div>
    {:else}
      <div class="none">{store.samples.length ? 'nothing matches: fewer words or filters' : 'no samples yet: drop audio anywhere, or IMPORT'}</div>
    {/each}
  </div>

  {#if info}
    <div class="detail" data-sample-detail>
      <h4>{info.name}{#if info.editOf}<em> · edit of {store.samples.find((y) => y.id === info.editOf?.from)?.name ?? 'a sample'} ({info.editOf.how})</em>{/if}</h4>
      {#if t}
        <div class="grid">
          <div><b>{t.root_note ?? '—'}{t.cents ? `${t.cents > 0 ? '+' : ''}${t.cents}¢` : ''}</b><i>PITCH {t.pitch_source === 'low-partial' ? '(body)' : ''}</i></div>
          <div><b>{n1(t.fundamental_hz, ' Hz')}</b><i>FUNDAMENTAL</i></div>
          <div><b>{categoryOf(info) ?? '—'}</b><i>{info.about?.category ? 'CATEGORY' : `GUESS ${pct(t.category_confidence)}%`}</i></div>
          <div><b>{t.kind}</b><i>KIND</i></div>
          <div><b>{secs(t.sound_ms / 1000)}</b><i>SOUNDS</i></div>
          <div title="rise time of the first sound, −20 dB to its peak; time to the loudest point: {t.peak_ms ?? '—'} ms"><b>{t.attack_ms} ms</b><i>{t.kind === 'loop' ? 'FIRST ATTACK' : 'ATTACK'}</i></div>
          <div><b>{pct(t.transient)}</b><i>TRANSIENT</i></div>
          <div><b>{pct(t.brightness)}</b><i>BRIGHTNESS</i></div>
          <div><b>{pct(t.noise_floor)}</b><i>NOISE FLOOR</i></div>
          <div><b>{n1(t.lufs)}</b><i>LUFS</i></div>
          <div><b>{t.bpm ?? '—'}</b><i>{t.bpm && t.bpm_confidence !== null && t.bpm_confidence !== undefined ? `BPM ${pct(t.bpm_confidence)}%` : 'BPM'}</i></div>
          <div><b>{t.key ?? '—'}</b><i>KEY</i></div>
        </div>
        <div class="tags">{#each t.character as c (c)}<span>{c}</span>{/each}</div>
      {:else}<p class="muted">measuring…</p>{/if}
      <div class="acts">
        <button onclick={() => { like = info.id; }}>FIND SIMILAR</button>
        <button onclick={() => void store.placeSample(info.id)}>PUT IN SLOT</button>
        <button onclick={() => void store.mapSamples(store.track, [info.id], 'single', { replace: true })}>PLAY ACROSS KEYS</button>
      </div>

      <h5>ABOUT <small>what you know: never guessed</small></h5>
      <div class="about">
        <label>TAGS<input bind:value={tags} placeholder="808, dusty, own recording" onkeydown={(e) => e.stopPropagation()} /></label>
        <label>LICENCE<select bind:value={license}>{#each LICENSES as l (l)}<option value={l}>{licenseLabel(l)}</option>{/each}{#if license && !LICENSES.includes(license)}<option value={license}>{licenseLabel(license)}</option>{/if}</select></label>
        <label>CATEGORY<select bind:value={category}><option value="">guess</option>{#each Object.keys(COLOR) as c (c)}<option value={c}>{c}</option>{/each}</select></label>
        <label>BY<input bind:value={attribution} placeholder="attribution" onkeydown={(e) => e.stopPropagation()} /></label>
        <label>FROM<input bind:value={source} placeholder="source / url" onkeydown={(e) => e.stopPropagation()} /></label>
        <button class="save" onclick={saveAbout}>SAVE</button>
      </div>

      <h5>EDIT <small>makes a copy; the original stays</small></h5>
      <div class="edit">
        <label><input type="checkbox" bind:checked={trim} />TRIM SILENCE</label>
        <label><input type="checkbox" bind:checked={snap} />ZERO-CROSS</label>
        <label><input type="checkbox" bind:checked={norm} />NORMALISE −1</label>
        <label><input type="checkbox" bind:checked={rev} />REVERSE</label>
        <label>FADE IN<input type="number" min="0" max="5000" bind:value={fadeIn} onkeydown={(e) => e.stopPropagation()} />ms</label>
        <label>FADE OUT<input type="number" min="0" max="5000" bind:value={fadeOut} onkeydown={(e) => e.stopPropagation()} />ms</label>
        <label>PITCH<input type="number" min="-24" max="24" step="1" bind:value={semis} onkeydown={(e) => e.stopPropagation()} />st</label>
        <button class="save" disabled={busy === 'edit'} onclick={makeCopy}>{busy === 'edit' ? 'WORKING…' : 'MAKE COPY'}</button>
      </div>
    </div>
  {/if}

  <div class="keymap" data-keymap>
    <h4>KEYMAP · {track.name}<em>{track.instrument ? ` · ${track.instrument.kind}` : ' · no instrument'}</em></h4>
    <div class="kb" aria-label="Keyboard: drop a sample on a key">
      {#each keys as k (k)}
        <span class="key" class:b={black(k)} data-drop-key={k} title={noteName(k)}>
          {#each km?.zones ?? [] as z, i (i)}
            {#if k >= z.lo && k <= z.hi}<i style:background={zoneColor(i)} style:bottom="{(z.vlo ?? 0) * 100}%" style:top="{(1 - (z.vhi ?? 1)) * 100}%" class:root={k === z.root}></i>{/if}
          {/each}
        </span>
      {/each}
    </div>
    <div class="kl"><span>{noteName(LO)}</span><span>C4</span><span>{noteName(HI)}</span></div>
    <div class="acts">
      <span class="muted">MAP {picked.length || (sel ? 1 : 0)} AS</span>
      <button disabled={busy === 'map'} title="By detected pitch: key ranges split between roots; same root → velocity layers by loudness, or round robin" onclick={() => void map('pitched')}>PITCHED</button>
      <button disabled={busy === 'map'} title="One key each from C2" onclick={() => void map('kit')}>KIT</button>
      <button disabled={busy === 'map'} title="One sample across every key" onclick={() => void map('single')}>SINGLE</button>
      {#if km}
        <button class:on={km.rr === 'random'} title="Round robin: alternatives at the same key and velocity take turns, or shuffle (seeded)" onclick={() => setRr(km.rr === 'random' ? 'cycle' : 'random')}>RR {km.rr === 'random' ? 'RANDOM' : 'CYCLE'}</button>
        <button class="danger" onclick={() => store.setKeymap(store.track, null)}>CLEAR</button>
      {/if}
    </div>
    {#if km}
      <ul class="zones">
        {#each km.zones as z, i (i)}
          <li><span class="sw" style:background={zoneColor(i)}></span><span class="zn">{store.samples.find((x) => x.id === z.sample)?.name ?? z.sample.slice(7, 15)}</span><span>{noteName(z.lo)}–{noteName(z.hi)}</span><span>@{noteName(z.root)}</span><span>{z.vlo !== undefined || z.vhi !== undefined ? `v ${Math.round((z.vlo ?? 0) * 127)}–${Math.round((z.vhi ?? 1) * 127)}` : ''}</span><button aria-label="Remove zone" onclick={() => removeZone(i)}>×</button></li>
        {/each}
      </ul>
      <p class="muted">Note clips, timeline regions and the keyboard on {track.name} play these. MODE GRAIN on the sampler plays them as grains.</p>
    {:else}
      <p class="muted">Tick samples and MAP, or drag one onto a key. {track.name}'s note clips will play them.</p>
    {/if}
  </div>
  {/if}
</div>

<style>
  .tabs { display: flex; gap: 2px; border-bottom: 1px solid var(--line2); padding-bottom: 4px; }
  .tabs button { border-color: transparent; background: none; color: var(--soft); }
  .tabs button.on { color: var(--text); border-color: var(--line2); background: var(--card); }
  .smp { padding: 8px 10px; overflow: auto; height: 100%; box-sizing: border-box; font: 11px var(--mono); color: var(--text); display: flex; flex-direction: column; gap: 6px; }
  .q { display: flex; gap: 4px; }
  .q input { flex: 1; min-width: 0; height: 24px; box-sizing: border-box; border: 1px solid var(--line2); border-radius: 3px; background: var(--ground); color: var(--text); font: 11px var(--mono); padding: 0 7px; }
  button { font: 600 10px var(--mono); background: var(--card); color: var(--text); border: 1px solid var(--line2); border-radius: 3px; padding: 3px 7px; cursor: pointer; }
  button:disabled { opacity: 0.5; }
  .imp, .save { background: var(--text); color: var(--ground); border-color: var(--text); }
  .chips { display: flex; flex-wrap: wrap; gap: 3px; }
  .chips button { padding: 2px 6px; font-weight: 500; color: var(--soft); }
  .chips button.on { color: var(--ground); background: var(--c, var(--green)); border-color: var(--c, var(--green)); }
  .chips .like { --c: var(--blue); }
  .meta, .muted { color: var(--muted); font-size: 10px; }
  .list { display: flex; flex-direction: column; max-height: 220px; min-height: 60px; overflow: auto; border: 1px solid var(--line); border-radius: 3px; background: var(--ground); }
  .row { display: flex; align-items: center; gap: 4px; height: 22px; padding: 0 4px; flex-shrink: 0; }
  .row.sel { background: var(--card); box-shadow: inset 2px 0 0 var(--orange); }
  .row input { margin: 0; }
  .pv { border: 0; background: none; padding: 0 2px; font-size: 9px; }
  .pv:hover { color: var(--green); }
  .nm { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; border: 0; background: none; padding: 0; text-align: left; cursor: grab; font-weight: 600; }
  .g { width: 18px; height: 14px; border-radius: 2px; color: var(--ground); font-size: 8px; font-weight: 800; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .n { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .k, .s { font-size: 9px; color: var(--muted); font-weight: 500; }
  .s { width: 34px; text-align: right; }
  .none { padding: 8px; color: var(--muted); font-size: 10px; }
  h4 { margin: 6px 0 4px; font-size: 10px; letter-spacing: 0.08em; }
  h4 em, h5 small { font-style: normal; color: var(--muted); font-weight: 400; letter-spacing: 0; }
  h5 { margin: 8px 0 4px; font-size: 9px; letter-spacing: 0.14em; color: var(--muted); font-weight: 600; }
  .detail { border-top: 1px solid var(--line); padding-top: 4px; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
  .grid div { background: var(--card); border: 1px solid var(--line); border-radius: 3px; padding: 4px 5px; min-width: 0; }
  .grid b { display: block; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .grid i { font-style: normal; color: var(--muted); font-size: 8px; letter-spacing: 0.08em; }
  .tags { display: flex; flex-wrap: wrap; gap: 3px; margin: 5px 0; }
  .tags span { font-size: 9px; padding: 1px 5px; border-radius: 8px; background: var(--cell); color: var(--soft); }
  .acts { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin: 4px 0; }
  .acts .on { background: var(--blue); color: var(--ground); }
  .danger { color: var(--orange); }
  .about, .edit { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 8px; align-items: center; }
  .about label, .edit label { display: flex; align-items: center; gap: 4px; font-size: 9px; color: var(--muted); letter-spacing: 0.06em; min-width: 0; }
  .about input, .about select, .edit input[type='number'] { flex: 1; min-width: 0; height: 20px; box-sizing: border-box; background: var(--ground); border: 1px solid var(--line2); border-radius: 2px; color: var(--text); font: 10px var(--mono); padding: 0 4px; }
  .edit input[type='number'] { width: 46px; flex: none; }
  .about .save, .edit .save { grid-column: 2; justify-self: end; }
  .keymap { border-top: 1px solid var(--line); padding-top: 4px; }
  .kb { display: flex; height: 54px; background: var(--cell); border-radius: 3px; overflow: hidden; }
  .key { position: relative; flex: 1; border-right: 1px solid var(--ground); background: #2A2A31; }
  .key.b { background: #17171B; }
  .key i { position: absolute; left: 0; right: 0; opacity: 0.75; }
  .key i.root { opacity: 1; box-shadow: inset 0 2px 0 var(--text); }
  .kl { display: flex; justify-content: space-between; font-size: 8px; color: var(--muted); }
  .zones { list-style: none; margin: 4px 0; padding: 0; }
  .zones li { display: grid; grid-template-columns: 8px 1fr auto auto auto 16px; gap: 6px; align-items: center; padding: 1px 0; font-size: 10px; color: var(--soft); }
  .zones .sw { width: 8px; height: 8px; border-radius: 2px; }
  .zones .zn { color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .zones button { border: 0; background: none; padding: 0; color: var(--muted); }
</style>
