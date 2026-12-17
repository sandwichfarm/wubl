<script lang="ts">
  /**
   * The publish queue drawer (⌘⇧U, or the PUBLISH chip in the status bar). Publishing runs behind the music:
   * nothing here touches the audio thread. Lanes count unsigned events, files in flight and events not yet sent.
   */
  import { publishing } from '../nostr/publishing.svelte.ts';
  import type { Job, JobStage } from '../nostr/queue.ts';
  import type { ItemState } from '../nostr/states.ts';
  import StateGlyph from './StateGlyph.svelte';

  type Action = 'sign' | 'pause' | 'resume' | 'cancel' | 'retry' | 'ignore' | 'open' | 'hide' | 'remove';

  const STAGE: Record<JobStage, { state: ItemState | null; label: string; colour: string }> = {
    queued: { state: 'queued', label: 'QUEUED', colour: '#7DA0FF' },
    'needs-signature': { state: 'needs-signature', label: 'NEEDS SIGNATURE', colour: 'var(--orange)' },
    signing: { state: 'needs-signature', label: 'SIGNING', colour: 'var(--orange)' },
    uploading: { state: 'sending', label: 'UPLOADING', colour: 'var(--blue)' },
    sending: { state: 'sending', label: 'SENDING', colour: 'var(--blue)' },
    published: { state: 'published', label: 'PUBLISHED', colour: 'var(--green)' },
    partial: { state: 'partial', label: 'PARTIAL · DONE', colour: 'var(--yellow)' },
    failed: { state: 'failed', label: 'FAILED', colour: 'var(--pink)' },
    cancelled: { state: null, label: 'CANCELLED', colour: 'var(--muted)' },
  };
  const LANE_COLOUR = { signing: 'var(--orange)', uploading: 'var(--blue)', sending: 'var(--text)' } as const;
  const RANK: Record<JobStage, number> = { 'needs-signature': 0, signing: 0, uploading: 1, sending: 2, queued: 3, partial: 4, failed: 4, published: 4, cancelled: 4 };
  const isDone = (s: JobStage) => s === 'published' || s === 'partial' || s === 'failed' || s === 'cancelled';
  const sentOk = (e: Job['entries'][number]) => Object.values(e.relays).some((r) => r.status === 'accepted');
  const fileOk = (f: Job['files'][number]) => Object.values(f.servers).some((s) => s.status === 'present' || s.status === 'uploaded');

  const L = $derived(publishing.lanes);
  const jobs = $derived([...publishing.queue.jobs].sort((a, b) => RANK[a.stage] - RANK[b.stage] || b.createdAt - a.createdAt));
  const live = $derived(jobs.filter((j) => !isDone(j.stage)).length);

  function progress(j: Job): number {
    if (isDone(j.stage)) return j.stage === 'cancelled' ? 0 : 1;
    if (j.stage === 'uploading') { const total = j.files.reduce((n, f) => n + f.size, 0); return total ? j.files.filter(fileOk).reduce((n, f) => n + f.size, 0) / total : 0; }
    if (j.stage === 'sending') return j.entries.length ? j.entries.filter(sentOk).length / j.entries.length : 0;
    return 0;
  }
  function ago(sec: number): string {
    const s = Math.max(0, Math.floor(Date.now() / 1000 - sec));
    if (s < 60) return `${s} s ago`;
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return `${Math.floor(s / 86400)} days ago`;
  }
  function when(j: Job): string {
    const t = ago(j.createdAt);
    if (j.stage === 'queued') return `queued ${t}`;
    if (j.stage === 'needs-signature') return `waiting ${t}`;
    return isDone(j.stage) ? t : `started ${t}`;
  }
  function detail(j: Job): string {
    const ev = `${j.entries.length} event${j.entries.length === 1 ? '' : 's'}`;
    const files = j.files.length ? ` · ${j.files.length} file${j.files.length === 1 ? '' : 's'}` : '';
    const out = `${j.entries.filter(sentOk).length} of ${j.entries.length} out`;
    if (j.stage === 'needs-signature' || j.stage === 'signing' || j.stage === 'queued') return `${ev}${files} · ${j.entries.filter((e) => !e.signed).length} to sign`;
    if (j.stage === 'uploading') return `${j.files.filter(fileOk).length} of ${j.files.length} files on a server`;
    if (j.stage === 'sending') return `${out} · ${j.relays.length} relay${j.relays.length === 1 ? '' : 's'}`;
    if (j.stage === 'partial' || j.stage === 'failed') {
      const m = publishing.matrix(j.id);
      return `${out}${m?.failed ? ` · ${m.failed} refused` : ''}${j.error ? ` · ${j.error}` : ''}`;
    }
    if (j.stage === 'published') return `${out} · ${j.relays.length} relay${j.relays.length === 1 ? '' : 's'} · ${j.servers.length} server${j.servers.length === 1 ? '' : 's'}`;
    return ev;
  }
  function actions(j: Job): Action[] {
    const open: Action = publishing.progressJobId === j.id ? 'hide' : 'open';
    switch (j.stage) {
      case 'needs-signature': return ['sign', open, 'cancel'];
      case 'queued': return ['cancel'];
      case 'signing': return [open, 'cancel'];
      case 'uploading': case 'sending': return [open, j.paused ? 'resume' : 'pause', 'cancel'];
      case 'partial': return ['retry', 'ignore', open];
      case 'failed': return ['retry', open, 'remove'];
      case 'published': return [open, 'remove'];
      case 'cancelled': return ['remove'];
    }
  }
  function run(a: Action, j: Job) {
    switch (a) {
      case 'sign': void publishing.sign(j.id); break;
      case 'pause': publishing.pause(j.id); break;
      case 'resume': publishing.resume(j.id); break;
      case 'cancel': publishing.cancel(j.id); break;
      case 'retry': void publishing.retry(j.id); break;
      case 'ignore': void publishing.ignore(j.id); break;
      case 'open': publishing.openProgress(j.id); break;
      case 'hide': publishing.closeProgress(); break;
      case 'remove': publishing.remove(j.id); break;
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside class="queue mono" data-nostr-queue aria-label="Publish queue"
  onkeydown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); publishing.closeQueue(); } }}>
  <div class="hd">
    <b class="ttl">Queue</b>
    <span class="sub" data-nostr-queue-summary>{live} JOB{live === 1 ? '' : 'S'}{L.waitingForYou ? ` · ${L.waitingForYou} WAITING FOR YOU` : ''}</span>
    {#if publishing.queue.paused}
      <button class="b" data-nostr-pause-all="paused" onclick={() => publishing.resumeAll()}>RESUME ALL</button>
    {:else}
      <button class="b" data-nostr-pause-all="running" disabled={!live} onclick={() => publishing.pauseAll()}>PAUSE ALL</button>
    {/if}
    <button class="x" aria-label="Close" title="Close (⌘⇧U)" onclick={() => publishing.closeQueue()}>×</button>
  </div>
  <div class="lanes">
    {#each L.lanes as l (l.name)}
      <div class="lane" data-nostr-lane={l.name} style:--c={LANE_COLOUR[l.name]}>
        <span class="lb">{l.label}</span>
        <b class="n">{l.count}</b>
        <span class="s">{l.summary}{#if l.name === 'uploading' && publishing.rateText} · <span data-nostr-upload-rate>{publishing.rateText}</span>{/if}</span>
      </div>
    {/each}
  </div>
  <div class="jobs">
    {#each jobs as j (j.id)}
      {@const st = STAGE[j.stage]}
      {@const p = progress(j)}
      <div class="job" class:hi={j.stage === 'needs-signature'} data-nostr-job={j.id} data-nostr-job-stage={j.stage} data-nostr-job-paused={j.paused || undefined}>
        <div class="r1">
          {#if st.state}<StateGlyph state={st.state} progress={st.state === 'sending' ? p : undefined} />{:else}<span class="none"></span>{/if}
          <b class="name">{j.title}</b>
          <span class="state" style:color={st.colour}>{st.label}{j.paused && !isDone(j.stage) ? ' · PAUSED' : ''}</span>
          <span class="when">{when(j)}</span>
        </div>
        <div class="bar"><i style:width={`${Math.round(p * 100)}%`} style:background={st.colour}></i></div>
        <div class="r3">
          <span class="dt">{detail(j)}</span>
          <span class="acts">
            {#each actions(j) as a (a)}
              <button class="b" data-nostr-job-action={a} onclick={() => run(a, j)}>{a.toUpperCase()}</button>
            {/each}
          </span>
        </div>
      </div>
    {:else}
      <div class="empty">Nothing in the queue. PUBLISH from the project name (⌘⇧P) to send the song and its parts.</div>
    {/each}
  </div>
  <div class="foot">The queue is kept in this browser. Close the studio mid-publish and it picks up on the next start: signed events are sent, unsigned ones wait for you again. Nothing is ever signed without a prompt you answered.</div>
</aside>

<style>
  .queue { position: fixed; z-index: 40; right: 0; top: 32px; bottom: 23px; width: min(560px, 100vw); display: flex; flex-direction: column;
    background: var(--panel); border-left: 1px solid var(--line2); box-shadow: -16px 0 40px rgba(0, 0, 0, 0.5); color: var(--text); font-family: var(--mono); }
  .hd { display: flex; align-items: center; gap: 10px; padding: 14px 16px; border-bottom: 1px solid var(--line); }
  .ttl { font: 700 17px var(--sans); }
  .sub { font-size: 10px; color: var(--muted); }
  .b { height: 24px; padding: 0 9px; border: 1px solid var(--line2); border-radius: 3px; background: none; color: var(--text); font: 800 9px var(--mono); letter-spacing: .04em; cursor: pointer; }
  .b:disabled { color: var(--muted); opacity: .5; cursor: default; }
  .hd .b { margin-left: auto; font-size: 10px; padding: 0 10px; }
  .x { border: 0; background: none; color: var(--muted); font-size: 16px; cursor: pointer; }
  .lanes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border-bottom: 1px solid var(--line); }
  .lane { padding: 12px 14px; display: flex; flex-direction: column; gap: 4px; border-right: 1px solid var(--line); min-width: 0; }
  .lane:last-child { border-right: 0; }
  .lb { font: 600 10px var(--mono); letter-spacing: .12em; color: var(--c); }
  .n { font: 700 22px var(--mono); color: var(--c); }
  .s { font-size: 10px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .jobs { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; }
  .job { display: flex; flex-direction: column; gap: 6px; padding: 12px 16px; border-bottom: 1px solid #1A1A20; }
  .job.hi { background: #1C1712; }
  .r1, .r3 { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .r3 { gap: 8px; }
  .none { width: 14px; height: 14px; flex-shrink: 0; }
  .name { font: 700 14px var(--sans); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .state { font-size: 10px; font-weight: 800; white-space: nowrap; }
  .when { margin-left: auto; font-size: 10px; color: var(--muted); white-space: nowrap; }
  .bar { height: 4px; background: var(--line); border-radius: 1px; overflow: hidden; }
  .bar i { display: block; height: 100%; }
  .dt { font-size: 10px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .acts { margin-left: auto; display: flex; gap: 6px; flex-shrink: 0; }
  .empty { padding: 18px 16px; font-size: 11px; color: var(--muted); line-height: 1.5; }
  .foot { padding: 12px 16px; font-size: 10px; line-height: 1.6; color: var(--muted); border-top: 1px solid var(--line); }
</style>
