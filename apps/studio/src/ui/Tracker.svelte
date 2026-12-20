<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { meterBar, meterBeat, meterGroups, TICKS_PER_STEP, type Clip, type Note, type NoteFx } from '@wubl/engine';
  import { paramFromUnit, unitFromParam, type ParamSpec } from '@wubl/protocol';
  import type { PaneId, Store } from '../state.svelte.ts';
  import { cellAt, hex2, laneNotes, noteName, writeNote, writeOff } from './tracker.ts';

  /** `tracks`: which tracks to show (one for the clip editor, all for the scene tracker). */
  let { store, pane, tracks }: { store: Store; pane: PaneId; tracks: readonly number[] } = $props();

  let cur = $state({ col: 0, row: 0, field: 0 }); // field: 0 note · 1 vel · 2 fx
  let picker = $state<{ i: number } | null>(null);
  let lastPitch = 60;
  let body: HTMLDivElement | undefined = $state();

  const slot = $derived(store.scene);
  const ownClip = $derived(pane === 'bottom' ? store.selectedRegion?.clip : undefined);
  const clipAt = (t: number): Clip | null => (ownClip && t === store.track ? ownClip : store.project.tracks[t]?.slots[slot]) ?? null;
  const setNotesAt = (t: number, fn: (notes: readonly Note[]) => Note[], label?: string) => {
    if (ownClip && t === store.track) store.setNotes(fn, label);
    else store.setClipNotes(t, slot, fn, label);
  };
  function pulseAt(clip: Clip | null, row: number): boolean {
    const meter = clip?.meter;
    if (!meter) return row % 4 === 0;
    const pos = row * TICKS_PER_STEP % meterBar(meter);
    let at = 0;
    for (const size of meterGroups(meter)) {
      if (at === pos) return true;
      at += size * meterBeat(meter);
    }
    return false;
  }
  type FxChoice = { id: string; code: string; name: string; kind: 'FX' | 'LOCK'; spec: ParamSpec };
  // Columns: one per lane; the cursor's track gets one spare lane to write chords into.
  const cols = $derived.by(() => {
    const out: { t: number; lane: number; notes: Note[]; first: boolean; span: number }[] = [];
    for (const t of tracks) {
      const clip = clipAt(t);
      const lanes = laneNotes(clip);
      const spare = store.track === t && clip && lanes[lanes.length - 1]!.length > 0 ? 1 : 0;
      const n = lanes.length + spare;
      for (let l = 0; l < n; l++) out.push({ t, lane: l, notes: lanes[l] ?? [], first: l === 0, span: n });
    }
    return out;
  });
  const rows = $derived(Math.max(16, ...tracks.map((t) => Math.round((clipAt(t)?.lengthTicks ?? 0) / TICKS_PER_STEP))));
  // A long scene can contain tens of thousands of buttons. Mounting them all at once holds up
  // audio replies. CSS keeps the full grid geometry, even when only a few rows and lanes are drawn.
  const ROW_H = 19, MIN_COL_W = 108;
  let width = $state(0), height = $state(0), left = $state(0), top = $state(0);
  // Each cell has three controls. While playing, build a dense viewport in batches so
  // audio replies can get through when switching from MIX. The cursor is always present.
  let rowLimit = $state(Infinity);
  onMount(() => {
    if (!store.playing || !body) return;
    const across = Math.min(cols.length, Math.ceil(body.clientWidth / MIN_COL_W) + 2);
    const batch = Math.max(1, Math.floor(72 / Math.max(1, across)));
    const visible = Math.min(rows, Math.ceil(body.clientHeight / ROW_H) + 2);
    if (batch >= visible) return;
    rowLimit = batch;
    let timer: ReturnType<typeof setTimeout>;
    function draw() {
      rowLimit += batch;
      if (rowLimit < visible) timer = setTimeout(draw, 12);
      else rowLimit = Infinity;
    }
    timer = setTimeout(draw, 12);
    return () => clearTimeout(timer);
  });
  function visibleIndices(count: number, offset: number, size: number, step: number, cursor: number, limit = Infinity) {
    // Include a cell on either side for scrolling and the row/column headers. Keep the cursor
    // mounted even after a jump so scrollIntoView can find it before the scroll event arrives.
    const start = Math.max(0, Math.floor(offset / step) - 1);
    const end = Math.min(count, start + limit, Math.ceil((offset + size) / step) + 1);
    const indices = Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
    if (cursor < count && (cursor < start || cursor >= end)) indices.push(cursor);
    return indices;
  }
  const visibleRows = $derived(visibleIndices(rows, top, height, ROW_H, cur.row, rowLimit));
  // All columns fit unless the grid has reached its minimum column width.
  const visibleCols = $derived(visibleIndices(cols.length, left, width, MIN_COL_W, cur.col).map((ci) => ({ ci, c: cols[ci]! })));
  // Bound playback state to mounted rows. A three-note chord shares one row
  // marker across its lanes. Scrolling drops the previous window's markers.
  const playhead = $derived.by(() => {
    const markers = new Map<number, boolean[]>();
    for (const row of visibleRows) {
      const active = $state<boolean[]>([]);
      markers.set(row, active);
    }
    const clips = new Map<number, { steps: number; current?: boolean[] }>();
    for (const { c } of visibleCols) {
      if (!clips.has(c.t)) clips.set(c.t, { steps: (clipAt(c.t)?.lengthTicks ?? 0) / TICKS_PER_STEP });
    }
    return { markers, clips };
  });

  $effect.pre(() => {
    const { markers, clips } = playhead;
    const views = store.playing && !ownClip ? store.tracks : undefined;
    for (const [track, clip] of clips) {
      const view = views?.[track];
      const row = view?.slot === slot && clip.steps > 0 ? markers.get(Math.floor(view.progress * clip.steps)) : undefined;
      if (row === clip.current) continue;
      if (clip.current) clip.current[track] = false;
      if (row) row[track] = true;
      clip.current = row;
    }
  });

  $effect(() => {
    const col = Math.min(cur.col, Math.max(0, cols.length - 1)), row = Math.min(cur.row, rows - 1);
    if (col !== cur.col || row !== cur.row) cur = { ...cur, col, row };
  });
  // Keep the selected track in step with the cursor column, and the cursor on the selected track.
  $effect(() => {
    const c = cols[cur.col];
    if (c && c.t !== store.track) {
      const first = cols.findIndex((x) => x.t === store.track);
      if (first >= 0) cur = { ...cur, col: first };
    }
  });
  $effect(() => {
    void picker; // the picker narrows the grid: keep the cursor in view
    const grid = body, cursor = cur;
    if (!grid) return;
    // On entry the selected track can move the cursor outside the first window.
    // Wait for that cell to mount, and skip any selection superseded in the same update.
    void tick().then(() => {
      if (cursor !== cur || grid !== body) return;
      const el = grid.querySelector<HTMLElement>(`[data-cell="${cursor.col}:${cursor.row}"]`);
      el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  });

  function fxChoices(t: number): FxChoice[] {
    const hello = store.hello(store.project.tracks[t]?.instrument ?? null);
    if (!hello) return [];
    const declared = (hello.noteFx ?? []).map((f) => ({ id: f.id, code: f.name.toUpperCase().slice(0, 3), name: f.id, kind: 'FX' as const, spec: f as unknown as ParamSpec }));
    const locks = hello.params.map((p) => ({ id: `p:${p.id}`, code: p.name.replace(/\s/g, '').slice(0, 3).toUpperCase(), name: p.name, kind: 'LOCK' as const, spec: p }));
    return [...declared, ...locks];
  }
  function fxLabel(t: number, fx: readonly NoteFx[] | undefined): string {
    const f = fx?.[0];
    if (!f) return '--- --';
    const c = fxChoices(t).find((x) => x.id === f.id);
    if (!c) return `${f.id.replace('p:', '').slice(0, 3).toUpperCase()} ??`;
    return `${c.code} ${hex2(unitFromParam(c.spec, f.value) * 255)}${fx!.length > 1 ? '+' : ''}`;
  }

  function at() {
    const c = cols[cur.col];
    if (!c) return null;
    const clip = clipAt(c.t);
    return { c, clip, cell: cellAt(c.notes, cur.row) };
  }

  function ensureClip(t: number) {
    if (!clipAt(t)) store.createClip(t, slot);
    return clipAt(t)!;
  }

  function write(pitch: number) {
    const c = cols[cur.col];
    if (!c) return;
    const clip = ensureClip(c.t);
    const lane = laneNotes(clip)[c.lane] ?? [];
    setNotesAt(c.t, () => writeNote(clip, lane, cur.row, pitch, store.velocity));
    lastPitch = pitch;
    cur = { ...cur, row: (cur.row + 1) % rows };
  }

  function edit(fn: (n: Note) => Note | null) {
    const a = at();
    if (!a || !a.clip || a.cell.kind !== 'note' || !a.cell.note) return;
    const target = a.cell.note;
    setNotesAt(a.c.t, (ns) => ns.flatMap((n) => (n === target ? (fn(n) ? [fn(n)!] : []) : [n])), `trk:${cur.field}`);
  }

  function choose(choice: FxChoice) {
    const a = at();
    picker = null;
    if (!a?.cell.note) return;
    const base = choice.kind === 'LOCK' ? store.paramValue(store.project.tracks[a.c.t]!.instrument!, choice.spec) : choice.spec.default;
    edit((n) => ({ ...n, fx: [{ id: choice.id, value: base }] }));
  }

  $effect(() => {
    store.keyHandlers[pane] = (e, note) => {
      const k = e.key;
      if (picker) {
        const list = fxChoices(cols[cur.col]?.t ?? 0);
        if (k === 'ArrowDown') { picker = { i: (picker.i + 1) % Math.max(1, list.length) }; return true; }
        if (k === 'ArrowUp') { picker = { i: (picker.i - 1 + list.length) % Math.max(1, list.length) }; return true; }
        if (k === 'Enter') { const ch = list[picker.i]; if (ch) choose(ch); return true; }
        if (k === 'Escape') { picker = null; return true; }
        return true;
      }
      if (note !== null) { if (!store.rec) return false; write(note); return true; }
      if (k === '0' && store.rec) { const a = at(); if (a?.clip) setNotesAt(a.c.t, () => writeOff(a.clip!, a.c.notes, cur.row)); cur = { ...cur, row: (cur.row + 1) % rows }; return true; }
      if (k === 'ArrowUp' && e.shiftKey) { stepValue(e.altKey ? 16 : 1); return true; }
      if (k === 'ArrowDown' && e.shiftKey) { stepValue(e.altKey ? -16 : -1); return true; }
      if (k === 'ArrowUp') { cur = { ...cur, row: (cur.row - 1 + rows) % rows }; return true; }
      if (k === 'ArrowDown') { cur = { ...cur, row: (cur.row + 1) % rows }; return true; }
      if (k === 'ArrowRight') { move(1); return true; }
      if (k === 'ArrowLeft') { move(-1); return true; }
      if (k === 'Tab') { jumpTrack(e.shiftKey ? -1 : 1); return true; }
      if (k === 'Enter') {
        const a = at();
        if (cur.field === 2 && a?.cell.kind === 'note') { picker = { i: 0 }; return true; }
        if (a && a.cell.kind !== 'note') { if (store.rec) write(lastPitch); return true; }
        if (a?.cell.note) store.noteOn(a.cell.note.pitch), setTimeout(() => store.noteOff(a.cell.note!.pitch), 150);
        return true;
      }
      if (k === 'Backspace' || k === 'Delete') {
        if (cur.field === 0) edit(() => null);
        else if (cur.field === 1) edit((n) => ({ ...n, vel: store.velocity }));
        else edit((n) => { const { fx: _, ...rest } = n; return rest; });
        return true;
      }
      return false;
    };
    return () => { delete store.keyHandlers[pane]; };
  });

  function move(d: number) {
    let f = cur.field + d;
    let c = cur.col;
    if (f > 2) { f = 0; c++; }
    if (f < 0) { f = 2; c--; }
    if (c < 0 || c >= cols.length) return;
    cur = { ...cur, col: c, field: f };
    selectTrack(cols[c]!.t);
  }
  function jumpTrack(d: number) {
    const t = cols[cur.col]?.t ?? tracks[0]!;
    const idx = tracks.indexOf(t);
    const nt = tracks[(idx + d + tracks.length) % tracks.length]!;
    const c = cols.findIndex((x) => x.t === nt);
    if (c >= 0) { cur = { ...cur, col: c, field: 0 }; selectTrack(nt); }
  }
  function selectTrack(t: number) { if (store.track !== t) { store.track = t; store.deviceSlot = 0; store.page = 0; } }

  function stepValue(d: number) {
    if (cur.field === 0) edit((n) => ({ ...n, pitch: Math.min(127, Math.max(0, n.pitch + (Math.abs(d) === 16 ? Math.sign(d) * 12 : d))) }));
    else if (cur.field === 1) edit((n) => ({ ...n, vel: Math.min(1, Math.max(1 / 127, Math.round(n.vel * 127 + d) / 127)) }));
    else {
      const t = cols[cur.col]?.t ?? 0;
      edit((n) => {
        const f = n.fx?.[0];
        const c = f && fxChoices(t).find((x) => x.id === f.id);
        if (!f || !c) return n;
        const u = Math.min(1, Math.max(0, unitFromParam(c.spec, f.value) + d / 255));
        return { ...n, fx: [{ id: f.id, value: paramFromUnit(c.spec, u) }, ...(n.fx!.slice(1))] };
      });
    }
  }

  function clickCell(col: number, row: number, field: number) {
    cur = { col, row, field };
    selectTrack(cols[col]!.t);
    store.focus = pane;
  }
</script>

<div class="tk" class:edit={store.rec && store.focus === pane} style:--cols={cols.length} style:--rows={rows + 1}
  style:--index-w={rows > 256 ? '35px' : '26px'} style:--row-h={`${ROW_H}px`} style:--col-w={`${MIN_COL_W}px`}>
  <div class="grid" bind:this={body} bind:clientWidth={width} bind:clientHeight={height}
    onscroll={(e) => { left = e.currentTarget.scrollLeft; top = e.currentTarget.scrollTop; }}>
    <span class="corner"></span>
    {#each cols as c (`${c.t}:${c.lane}`)}
      {@const tr = store.project.tracks[c.t]!}
      <span class="th" style:color={tr.color} class:first={c.first}>{c.first ? tr.name : ''}{#if c.first && tr.frozen}<b class="frz" title="Frozen: unfreeze it to change it">❄</b>{/if}{#if c.first && tr.instrument?.kind === 'torus' && pane === 'centre'}
          <button class="shape-link" title="Edit Torus events in the clip tracker" onclick={() => {
            store.track = c.t;
            store.setLayout(l => ({ ...l, bottom: { ...l.bottom, open: true, view: 'tracker' } }));
            store.focus = 'bottom';
          }}>◉ {tr.slots[slot]?.torus?.events.length ?? 0}</button>
        {:else}<i>{c.first ? (store.hello(tr.instrument)?.name ?? '').slice(0, 6) : `+${c.lane}`}</i>{/if}</span>
    {/each}
    {#each visibleRows as r (r)}
      <span class="rn" style:grid-row={r + 2} class:beat={pulseAt(pane === 'bottom' ? clipAt(store.track) : null, r)} data-row={r}>{r.toString(16).toUpperCase().padStart(2, '0')}</span>
      {#each visibleCols as { c, ci } (`${c.t}:${c.lane}`)}
        {@const clip = clipAt(c.t)}
        {@const past = !clip || r * TICKS_PER_STEP >= clip.lengthTicks}
        {@const raw = past ? { kind: 'empty' as const } : cellAt(c.notes, r)}
        {@const cell = raw.kind === 'off' && store.isDrumTrack(c.t) ? { kind: 'empty' as const } : raw}
        {@const isCur = cur.col === ci && cur.row === r}
        {@const now = playhead.markers.get(r)?.[c.t]}
        <span class="cell" style:grid-row={r + 2} style:grid-column={ci + 2} data-cell={`${ci}:${r}`} class:first={c.first} class:beat={pulseAt(clip, r)} class:now class:past class:hold={cell.kind === 'hold'}>
          <button class="f n" class:cur={isCur && cur.field === 0} class:has={cell.kind === 'note'} class:off={cell.kind === 'off'} onclick={() => clickCell(ci, r, 0)}>{cell.kind === 'note' ? `${noteName(cell.note!.pitch)}${cell.offGrid ? '~' : ''}` : cell.kind === 'off' ? 'OFF' : '---'}</button>
          <button class="f v" class:cur={isCur && cur.field === 1} class:has={cell.kind === 'note'} onclick={() => clickCell(ci, r, 1)}>{cell.kind === 'note' ? hex2(cell.note!.vel * 127) : '--'}</button>
          <button class="f x" class:cur={isCur && cur.field === 2} class:has={cell.kind === 'note' && !!cell.note!.fx?.length} onclick={() => clickCell(ci, r, 2)}>{cell.kind === 'note' ? fxLabel(c.t, cell.note!.fx) : '--- --'}</button>
        </span>
      {/each}
    {/each}
  </div>
  {#if picker}
    {@const t = cols[cur.col]?.t ?? 0}
    <div class="picker" role="listbox" aria-label="Note FX">
      <span class="label">FX · {store.project.tracks[t]?.name} ({store.hello(store.project.tracks[t]?.instrument ?? null)?.name ?? '—'}) DECLARES</span>
      {#each fxChoices(t) as ch, i (ch.id)}
        <button role="option" aria-selected={picker.i === i} class:on={picker.i === i} onclick={() => choose(ch)}><b>{ch.code}</b><span>{ch.kind === 'LOCK' ? `${ch.name} for this note` : ch.name}</span><i>{ch.kind}</i></button>
      {:else}
        <span class="none">This module declares nothing.</span>
      {/each}
    </div>
  {/if}
</div>

<style>
  .tk { flex: 1; min-height: 0; position: relative; display: flex; background: #050507; font-family: var(--mono); font-size: 11px; }
  .grid { flex: 1; min-width: 0; overflow: auto; display: grid; grid-template-columns: var(--index-w) repeat(var(--cols), minmax(var(--col-w), 150px)); grid-template-rows: repeat(var(--rows), var(--row-h)); align-content: start; padding: 0 4px 8px; }
  .corner, .th { position: sticky; top: 0; z-index: 2; background: #050507; border-bottom: 1px solid #1C1C22; }
  .frz { color: var(--cyan, #3DD6F5); font-size: 10px; }
  .th { padding-left: 6px; font-weight: 800; white-space: nowrap; overflow: hidden; display: flex; gap: 6px; align-items: center; }
  .shape-link { border:0; background:#15302d; color:#42e4da; font:700 10px var(--mono); }
  .th i { font-style: normal; font-weight: 400; color: #5A5A66; }
  .th.first, .cell.first { border-left: 1px solid #22222A; }
  .rn { grid-column: 1; color: #5A5A66; display: flex; align-items: center; }
  .rn.beat { color: var(--text); }
  .cell { display: flex; align-items: stretch; padding-left: 4px; border-left: 1px solid #111115; white-space: pre; scroll-margin-top: var(--row-h); }
  .cell.beat { background: #0C0C10; }
  .cell.now { background: #2A1608; }
  .cell.past { opacity: 0.25; }
  .f { border: 0; background: transparent; padding: 0 3px; font: 11px var(--mono); color: #2E2E36; }
  .f.has { color: var(--text); }
  .n.off { color: var(--muted); }
  .hold .n { color: #3A3A44; }
  .x.has { color: #7FA6FF; }
  .f.cur { background: var(--text); color: var(--ground); }
  .edit .f.cur { background: var(--pink); }
  .picker { width: 240px; flex-shrink: 0; border-left: 1px solid var(--line2); background: var(--card); padding: 6px; display: flex; flex-direction: column; gap: 1px; overflow: auto; }
  .picker .label { padding: 2px 4px 4px; font-size: 8.5px; }
  .picker button { display: grid; grid-template-columns: 34px 1fr 36px; gap: 6px; align-items: center; height: 19px; padding: 0 4px; border: 0; border-radius: 2px; background: transparent; text-align: left; font: 10.5px var(--mono); }
  .picker button.on { background: var(--line2); }
  .picker b { color: var(--blue); }
  .picker i { font-style: normal; color: var(--muted); font-size: 9px; text-align: right; }
  .none { padding: 4px; color: var(--muted); }
</style>
