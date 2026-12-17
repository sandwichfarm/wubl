<script lang="ts">
  /**
   * Publish progress (Progress artboard): every item against every Blossom server and relay. Failures are cells with
   * a reason, not dead ends: RETRY n FAILED (same signatures), IGNORE AND FINISH, or HIDE while it keeps going.
   */
  import { untrack } from 'svelte';
  import { publishing } from '../nostr/publishing.svelte.ts';
  import { isFinished } from '../nostr/derive.ts';
  import StateGlyph from './StateGlyph.svelte';

  const job = $derived(publishing.progressJob);
  const m = $derived(job ? publishing.matrix(job.id) : null);
  const servers = $derived(m?.columns.filter(c => c.kind === 'server').length ?? 0);
  const done = $derived(!!job && isFinished(job.stage));
  const songWaits = $derived(!!m && m.rows.some(r => r.role === 'song' && r.cells.some(c => c.tone === 'wait' || c.tone === 'progress')));
  const subOf = (key: string) => {
    const e = job?.entries.find(x => x.assetKey === key);
    const kind = key.split(':')[0] ?? '';
    const f = job?.files.filter(x => x.assetKeys.includes(key)).reduce((n, x) => n + x.size, 0) ?? 0;
    return [kind, e?.label.split(' · ').slice(1).join(' · '), f ? `${(f / 1e6).toFixed(1)} MB` : 'inline'].filter(Boolean).join(' · ');
  };
  /** Refusals in plain words, by target. */
  const reasons = $derived.by(() => {
    if (!m) return [];
    const by = new Map<string, { url: string; host: string; n: number; detail: string; tone: string }>();
    m.rows.forEach(r => r.cells.forEach((c, i) => {
      if (c.tone !== 'reason' && c.tone !== 'timeout') return;
      const col = m.columns[i]!;
      const x = by.get(col.url) ?? { url: col.url, host: col.host, n: 0, detail: c.detail ?? c.text, tone: c.tone };
      x.n++; by.set(col.url, x);
    }));
    return [...by.values()];
  });

  let now = $state(Date.now());
  $effect(() => { if (done) return; const t = setInterval(() => (now = Date.now()), 1000); return () => clearInterval(t); });
  const elapsed = $derived(job ? Math.max(0, Math.round(now / 1000 - job.createdAt)) : 0);
  const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  let box = $state<HTMLDivElement>();
  // Keys go to the window (Escape hides it), unless the signer prompt is asking or the music plays: never steal focus then.
  $effect(() => { if (box) untrack(() => { if (!publishing.batch && !publishing.review && !publishing.busy) box!.focus(); }); });
  function onkey(e: KeyboardEvent) { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); publishing.closeProgress(); } }
  async function ignore() { if (!job) return; await publishing.ignore(job.id); publishing.closeProgress(); }
</script>

{#if job && m}
  <div class="scrim" role="presentation" onpointerdown={() => publishing.closeProgress()}></div>
  <div class="progress" role="dialog" aria-label="Publishing" tabindex="-1" bind:this={box} onkeydown={onkey} data-nostr-progress={job.id} data-nostr-stage={job.stage}>
    <div class="hd">
      <b class="title">Publishing {job.title}</b>
      <span class="c ok">{m.counts.out} OUT</span>
      {#if m.counts.partial}<span class="c part">{m.counts.partial} PARTIAL</span>{/if}
      <span class="c dim">{m.counts.failed} FAILED · {clock(elapsed)}</span>
      <span class="aside">{job.stage === 'needs-signature' ? 'WAITS FOR YOUR SIGNATURE' : songWaits ? 'SONG WAITS FOR ITS PARTS' : done ? job.stage.toUpperCase() : ''}</span>
    </div>
    <div class="meter"><i style:flex={m.counts.out - m.counts.partial} class="ok"></i><i style:flex={m.counts.partial} class="part"></i><i style:flex={m.counts.failed} class="bad"></i><i style:flex={Math.max(0, m.rows.length - m.counts.out - m.counts.failed)}></i></div>
    <div class="grid" style:--cols={m.columns.length} style:--servers={servers}>
      <div class="line head">
        <span></span><span>ITEM</span>
        {#each m.columns as c (c.url)}<span class:srv={c.kind === 'server'} title={c.url}>{c.kind === 'server' ? 'BLOSSOM' : 'RELAY'}<br />{c.host}</span>{/each}
      </div>
      {#each m.rows as r (r.key)}
        <div class="line" data-nostr-progress-row={r.key} data-nostr-state={r.state}>
          <StateGlyph state={r.state} />
          <span class="name"><b>{r.title}</b><span class="dim">{subOf(r.key)}{r.role === 'song' ? ' · last' : ''}</span></span>
          {#each r.cells as c, i (i)}
            <span class="cell {c.tone}" title={c.detail ?? ''} data-nostr-progress-cell={m.columns[i]!.url} data-nostr-tone={c.tone}>{c.text}</span>
          {/each}
        </div>
      {/each}
    </div>
    {#if reasons.length}
      <div class="why" data-nostr-progress-reasons>
        {#each reasons as x (x.url)}<span><b>{x.host}</b> {x.tone === 'timeout' ? 'did not answer' : 'refused'} {x.n}: <span class="mono">“{x.detail}”</span>.</span>{/each}
        <span class="dim">A refusal with a reason (POW, blocked) won't change on retry; ignore it or take that target off your list.</span>
      </div>
    {/if}
    {#if job.fallback}
      <div class="why" data-nostr-progress-fallback={[job.fallback.relays ? 'relays' : '', job.fallback.servers ? 'servers' : ''].filter(Boolean).join(' ')}>
        <span>Your {job.fallback.relays && job.fallback.servers ? 'relay and Blossom lists' : job.fallback.relays ? 'relay list' : 'Blossom list'} did not load in time, so this goes to the {job.fallback.relays && job.fallback.servers ? 'bootstrap relays and default servers' : job.fallback.relays ? 'bootstrap relays' : 'default servers'}.</span>
      </div>
    {/if}
    {#if job.error}<div class="why err" role="alert">{job.error}</div>{/if}
    <div class="acts">
      <button class="light" disabled={!m.failed || !done} onclick={() => publishing.retry(job.id)} data-nostr-retry>RETRY {m.failed} FAILED</button>
      <button class="btn" disabled={!m.failed || !done} onclick={ignore} data-nostr-ignore>IGNORE AND FINISH</button>
      <button class="btn" onclick={() => publishing.closeProgress()} data-nostr-hide>{done ? 'CLOSE' : 'HIDE · KEEPS GOING'}</button>
      {#if job.stage === 'needs-signature' && !publishing.batch}<button class="btn" onclick={() => publishing.sign(job.id)} data-nostr-sign-job>SIGN</button>{/if}
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 42; background: rgba(0, 0, 0, 0.45); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); }
  .progress { position: fixed; z-index: 43; left: 24px; right: 24px; top: 44px; max-height: calc(100vh - 80px); max-width: 1200px; margin: 0 auto; display: flex; flex-direction: column;
    background: var(--panel); border: 1px solid var(--line2); border-radius: 4px; outline: none; font-family: var(--mono); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6); }
  .hd { display: flex; align-items: center; gap: 14px; padding: 14px 16px; border-bottom: 1px solid var(--line); }
  .title { font: 700 18px var(--sans); color: var(--text); }
  .c { font-size: 11px; font-weight: 800; }
  .c.ok { color: var(--green); }
  .c.part { color: var(--yellow); }
  .c.dim { color: var(--muted); font-weight: 400; }
  .aside { margin-left: auto; font-size: 10px; color: var(--muted); }
  .meter { height: 4px; background: var(--line); display: flex; }
  .meter .ok { background: var(--green); }
  .meter .part { background: var(--yellow); }
  .meter .bad { background: var(--pink); }
  .grid { overflow: auto; min-height: 0; padding-bottom: 6px; }
  .line { display: grid; grid-template-columns: 16px minmax(140px, 1fr) repeat(var(--cols), 88px); gap: 6px; align-items: center; padding: 4px 16px; border-top: 1px solid #17171c; }
  .head { border: 0; padding-top: 10px; font-size: 9px; color: var(--muted); letter-spacing: 0.06em; align-items: end; }
  .head .srv { color: #7da0ff; }
  .head span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name { display: flex; flex-direction: column; min-width: 0; }
  .name b { font: 700 13px var(--sans); color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dim { font-size: 9px; color: var(--muted); }
  .cell { height: 24px; border-radius: 2px; display: flex; align-items: center; justify-content: center; font: 800 10px var(--mono); box-sizing: border-box; overflow: hidden; }
  .cell.ok { background: #0f2318; color: var(--green); }
  .cell.progress { background: #101826; color: #7da0ff; }
  .cell.wait { background: #101826; color: #7da0ff; border: 1px dashed var(--blue); }
  .cell.reason { background: #2a2408; color: var(--yellow); }
  .cell.timeout { background: #2a0f1e; color: var(--pink); }
  .cell.none { background: var(--cell); color: #4a4a55; }
  .why { margin: 10px 16px 0; padding: 10px 12px; background: #2a2408; border-radius: 3px; display: flex; flex-direction: column; gap: 4px; font: 12px/1.45 var(--sans); color: #c9c9d2; }
  .why b { color: var(--yellow); }
  .why.err { background: #2a0f1e; color: var(--pink); }
  .mono { font: 11px var(--mono); }
  .acts { display: flex; gap: 8px; padding: 14px 16px; border-top: 1px solid var(--line); margin-top: 10px; }
  .light, .btn { height: 36px; padding: 0 16px; border-radius: 3px; font: 800 11px var(--mono); cursor: pointer; }
  .light { border: 0; background: var(--text); color: var(--ground); }
  .btn { border: 1px solid var(--line2); background: none; color: var(--text); }
  .light:disabled, .btn:disabled { opacity: 0.4; cursor: default; }
</style>
