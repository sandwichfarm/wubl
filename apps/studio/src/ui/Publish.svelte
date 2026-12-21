<script lang="ts">
  /**
   * PUBLISH (⌘⇧P, FILE › Publish…, the N TO PUBLISH chip): the open project's assets and where each stands, what
   * PUBLISH will do in order (files, parts, the song last), the targets, and DRY RUN: the exact unsigned events.
   */
  import { untrack } from 'svelte';
  import { account, nostrSettings, openSignIn } from '../nostr/account.svelte.ts';
  import { publishing } from '../nostr/publishing.svelte.ts';
  import type { PlanItem } from '../nostr/derive.ts';
  import { GLYPH } from '../nostr/states.ts';
  import { estimateOf, roughDuration, selectionOf, treeEstimate } from '../nostr/selection.ts';
  import StateGlyph from './StateGlyph.svelte';
  import type { Store } from '../state.svelte.ts';
  import { setInfo } from '../library.ts';
  import { settings, settingsRev } from '../settings/live.svelte.ts';
  import { originRule, restrictive } from '../licenses/rules.ts';
  import PublishLicense from './PublishLicense.svelte';
  import LicenseConfirm from './LicenseConfirm.svelte';
  import PublishAudio from './PublishAudio.svelte';
  import { releaseAudio } from '../nostr/release-audio.svelte.ts';

  let { store }: { store: Store } = $props();
  let box = $state<HTMLDivElement>();
  $effect(() => { if (box) untrack(() => box!.focus()); });

  const mine = $derived(publishing.scope === 'mine');
  const plan = $derived(mine ? publishing.minePlan : publishing.plan);
  const items = $derived(plan ? [...(plan.song ? [plan.song] : []), ...plan.items.filter(i => i !== plan.song && i.kind !== 'mix' && i.kind !== 'stems')] : []);
  const audioRows = $derived(!mine && plan?.song && publishing.visibility !== 'unlisted' && releaseAudio.renderer ? plan.items.filter(i => i.kind === 'mix' || i.kind === 'stems') : null);
  const rendering = $derived(releaseAudio.progress);
  const toRender = $derived((audioRows ?? []).filter(i => i.send && !i.files.length && sel.ticked.has(i.key)).map(i => i.kind === 'mix' ? 'the mix' : `${releaseAudio.stemTracks.length} stems`));
  const song = $derived(plan?.song);

  let targets = $state<{ relays: string[]; servers: string[] } | null>(null);
  $effect(() => {
    void account.writeRelays; void account.servers;
    void Promise.all([import('../nostr/project-assets.ts'), nostrSettings()])
      .then(([pa, s]) => { targets = pa.resolveTargets(account, s?.current); }, () => {});
  });
  const shown = $derived(publishing.dry?.targets ?? targets);

  /** Rows the person unticked; locked rows (named by a ticked row) stay ticked regardless. */
  let unticked = $state<ReadonlySet<string>>(new Set());
  const selectable = $derived(plan ? publishing.selectable : []);
  const sel = $derived(selectionOf(selectable, unticked));
  const est = $derived(estimateOf(selectable, sel.ticked, shown?.servers.length ?? 2));
  const unlisted = $derived(!mine && publishing.visibility === 'unlisted');
  const tree = $derived(treeEstimate(song?.send ? song.files : [], unlisted));
  const permits = $derived(Math.ceil((est.files + (unlisted || tree.tree ? Math.max(0, tree.parts - (song?.files.length ?? 0)) : 0)) / 100));
  function toggle(key: string) {
    if (sel.locked.has(key)) return;
    const next = new Set(unticked);
    if (sel.ticked.has(key)) next.add(key); else next.delete(key);
    unticked = next;
  }

  let dryView = $state(false);
  let open = $state<number | null>(null);
  let busy = $state(false);
  async function dry() { busy = true; try { if (await publishing.dryRun(sel.ticked)) { dryView = true; open = null; } } finally { busy = false; } }
  // The licence: the song's own (PROJECT INFO), else the default; EVERYTHING OF MINE always the default.
  const fallback = $derived.by(() => { void settingsRev.n; return String(settings.get('sharing.default_license')); });
  const meta = $derived(store.project.meta);
  const license = $derived(mine ? fallback : meta?.license ?? fallback);
  const rule = $derived(mine ? null : originRule(meta?.origin, account.pubkey ?? undefined));
  const refused = $derived(rule?.blocked ?? (rule && !rule.allowed(license) ? `${rule.note}: choose another licence` : undefined));
  let asking = $state(false);
  function setLicense(id: string) { try { setInfo(store, { license: id }); } catch (e) { store.flash(e instanceof Error ? e.message : String(e)); } }
  async function go() {
    if (refused) return;
    if (restrictive(license) && !asking) { asking = true; return; }
    asking = false;
    busy = true; try { if (await publishing.publish(sel.ticked)) publishing.closePublish(); } finally { busy = false; }
  }

  const size = (b: number) => !b ? '' : b < 1e6 ? `${Math.max(0.1, b / 1e3).toFixed(b < 1e4 ? 1 : 0)} KB` : `${(b / 1e6).toFixed(1)} MB`;
  const host = (u: string) => { try { return new URL(u).host; } catch { return u; } };
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  function why(i: PlanItem): string {
    if (i.kind === 'song') { const r = publishing.ledger[i.key]; return r ? `published ${new Date(r.publishedAt * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : 'never published'; }
    if (i.state === 'built-in') return 'built-in';
    if (i.state === 'from-others') return 'someone else’s';
    return i.kind === 'clip' || i.kind === 'preset' ? 'inline in the event' : 'needed by the song';
  }
  const CHANGE: Partial<Record<PlanItem['state'], string>> = { draft: 'new', modified: 'changed since you published', published: 'nothing to send', partial: 'retry the missing targets',
    failed: 'send again', queued: 'in the queue', sending: 'sending now', 'needs-signature': 'waiting for your signature', 'built-in': 'named by id', 'from-others': 'named by its address' };
  const tone = (i: PlanItem) => i.state === 'modified' ? 'var(--orange)' : i.state === 'partial' ? 'var(--yellow)' : i.state === 'failed' ? 'var(--pink)' : i.state === 'draft' ? 'var(--text)' : 'var(--muted)';
  const KIND: Record<number, string> = { 35129: 'MODULE', 33570: 'LISTING', 33571: 'PRESET', 33572: 'SONG', 33573: 'STEMS', 33574: 'CLIP', 33575: 'SAMPLE', 36787: 'MIX', 34139: 'SINGLE' };
  const changeOf = (i: PlanItem) => CHANGE[i.state] ?? GLYPH[i.state].label;

  function onkey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); if (asking) asking = false; else if (dryView) dryView = false; else publishing.closePublish(); }
  }
</script>

<div class="scrim" role="presentation" onpointerdown={() => publishing.closePublish()}></div>
<div class="publish" role="dialog" aria-label="Publish" tabindex="-1" bind:this={box} onkeydown={onkey} data-nostr-publish-window>
  <div class="left">
    <div class="bar"><b class="title">Publish · {song?.title ?? (mine ? 'everything of mine' : 'this song')}</b>
      {#if plan}<span class="glyph" data-nostr-publish-rollup={plan.rollup.state}><StateGlyph state={plan.rollup.state} label /></span>{/if}
      <span class="scope" role="group" aria-label="What to publish" data-nostr-publish-scope={publishing.scope}>
        <button class:on={!mine} aria-pressed={!mine} onclick={() => publishing.setScope('song')} data-nostr-scope-song>THIS SONG</button>
        <button class:on={mine} aria-pressed={mine} onclick={() => publishing.setScope('mine')} data-nostr-scope-mine>EVERYTHING OF MINE{publishing.minePlan ? ` · ${publishing.minePlan.items.length}` : ''}</button>
      </span>
      {#if !mine}<span class="scope" role="group" aria-label="Who can open it" data-nostr-visibility={publishing.visibility}>
        <button class:on={!unlisted} aria-pressed={!unlisted} onclick={() => publishing.setVisibility('public')} data-nostr-public>PUBLIC</button>
        <button class:on={unlisted} aria-pressed={unlisted} onclick={() => publishing.setVisibility('unlisted')} data-nostr-unlisted>UNLISTED</button>
      </span>{/if}
      {#if dryView}<button class="btn" onclick={() => (dryView = false)} data-nostr-dry-back>← ITEMS</button>{/if}
    </div>
    {#if publishing.status === 'off'}
      <div class="empty" data-nostr-publish-signin>
        <p>Sign in to publish. Browsing needs no account; publishing signs with yours.</p>
        <button class="go" onclick={() => { publishing.closePublish(); openSignIn(); }} data-nostr-signin-open>SIGN IN</button>
      </div>
    {:else if publishing.status === 'starting' || (!plan && (publishing.planning || (mine && publishing.loadingMine)))}
      <div class="empty">Looking at this project…</div>
    {:else if publishing.status === 'error' || !plan}
      <div class="empty err" role="alert">{publishing.error ?? 'Nothing to publish here yet: keep the song as a project first (⌘O).'}</div>
    {:else if dryView && publishing.dry}
      <div class="head dry"><span>DRY RUN · {plural(publishing.dry.events.length, 'unsigned event')} in send order · nothing was signed or sent</span></div>
      <div class="list" data-nostr-dry-events>
        {#each publishing.dry.events as ev, i (i)}
          <button class="ev" class:sel={open === i} aria-expanded={open === i} onclick={() => (open = open === i ? null : i)} data-nostr-dry-event={ev.key}>
            <span class="k">{KIND[ev.template.kind] ?? 'EVENT'} {ev.template.kind}</span><b>{ev.title}</b><span class="dim">{ev.template.tags.length} tags</span>
          </button>
          {#if open === i}<pre class="raw">{JSON.stringify(ev.template, null, 1)}</pre>{/if}
        {:else}<div class="empty">Nothing would be sent: everything here is out already.</div>{/each}
      </div>
    {:else}
      <div class="head row"><span></span><span></span><span>KIND</span><span>ITEM</span><span>CHANGE</span><span>SIZE</span></div>
      <div class="list" class:short={unlisted} data-nostr-publish-rows>
        {#each items as i (i.key)}
          {@const by = sel.locked.get(i.key)}
          {@const on = sel.ticked.has(i.key)}
          <div class="row item" class:dimmed={!i.send || !on} data-nostr-publish-row={i.key} data-nostr-state={i.state} data-nostr-ticked={on} data-nostr-locked={by !== undefined}>
            <button class="ck" class:on={on && by === undefined} class:lock={by !== undefined} role="checkbox" aria-checked={on} aria-label="Send {i.title}"
              disabled={!i.send || by !== undefined} onclick={() => toggle(i.key)} data-nostr-publish-tick={i.key}
              title={!i.send ? 'nothing to send' : by !== undefined ? `goes with ${by}, which names it` : on ? 'will be sent; click to leave it out' : 'left out; click to send it'}>{on ? '✓' : ''}</button>
            <StateGlyph state={i.state} progress={i.progress} />
            <span class="k">{i.kind.toUpperCase()}</span>
            <span class="name" class:sub={i !== song}><b>{i.title}</b><span class="dim" data-nostr-locked-hint={by !== undefined ? by : undefined}>{by !== undefined ? `goes with ${by} · untick it to choose` : why(i)}</span></span>
            <span class="chg" style:color={tone(i)}>{CHANGE[i.state] ?? GLYPH[i.state].label}</span>
            <span class="dim">{i.files.length ? size(i.bytes) : i.send ? 'inline' : ''}</span>
          </div>
        {/each}
        {#if audioRows}<PublishAudio items={audioRows} change={changeOf} {tone} />{/if}
      </div>
      {#if publishing.missing.length}<div class="note warn" data-nostr-publish-missing>Not in this browser any more, so not sent: {publishing.missing.join(', ')}</div>{/if}
      {#if unlisted}
        <div class="says" data-nostr-unlisted-note>
          <div><b>Only people with the link can open it.</b> It is not in DISCOVER or on your profile. Its samples, modules and clips travel inside it and are not published on their own.</div>
          <div class="warn"><b>A link can’t be revoked.</b> Anyone who has it can open the song, pass it on and keep a copy, even if you delete the song later.</div>
          <div><b>What servers can still see:</b> your public key and IP address, when you uploaded, and roughly how big the song is. Not its title, file names or contents.</div>
        </div>
      {:else}<div class="note" data-nostr-publish-locked-note>LOCKED ROWS go with the song because it names them; untick the song to publish parts alone. Agent conversations never go.</div>{/if}
      {#if publishing.error}<div class="note warn" role="alert">{publishing.error}</div>{/if}
    {/if}
  </div>
  <div class="right">
    <span class="lb">What will happen</span>
    {#if unlisted && est.song}
    <div class="plan" data-nostr-publish-plan>
      <div class="step"><span class="n">1</span><span><b>Encrypt {plural(song?.files.length ?? 0, 'file')} here</b><span class="dim">with a new key, made in this browser</span></span></div>
      <div class="step" data-nostr-plan-step="upload"><span class="n">2</span><span><b>Upload about {plural(tree.parts, 'part')}</b><span class="dim">{size(est.bytes)} · {shown ? plural(shown.servers.length, 'server') : 'your servers'} each</span></span><span class="v">{roughDuration(est.uploadSeconds)}</span></div>
      <div class="step" data-nostr-plan-step="song"><span class="n">3</span><span><b>Publish one event</b><span class="dim">with nothing readable in it</span></span></div>
      <div class="step"><span class="n">4</span><span><b>Show you the link</b></span></div>
    </div>
    {:else}
    <div class="plan" data-nostr-publish-plan>
      {#if toRender.length}<div class="step" data-nostr-plan-step="render"><span class="n">▸</span><span><b>Render {toRender.join(' and ')}</b><span class="dim">one pass, like EXPORT · no playback meanwhile</span></span></div>{/if}
      {#if est.files}<div class="step" data-nostr-plan-step="upload"><span class="n">1</span><span><b>Upload {plural(est.files, 'file')}</b><span class="dim">{size(est.bytes)} · {shown ? plural(shown.servers.length, 'server') : 'your servers'} each</span></span><span class="v" title="at an assumed {size(2e6)}/s">{roughDuration(est.uploadSeconds)}</span></div>{/if}
      {#if est.partEvents}<div class="step" data-nostr-plan-step="parts"><span class="n">{est.files ? 2 : 1}</span><span><b>Publish the parts</b><span class="dim">{plural(est.items - (est.song ? 1 : 0) - est.releases, 'item')}</span></span><span class="v">{plural(est.partEvents, 'event')}</span></div>{/if}
      {#if est.song}<div class="step" data-nostr-plan-step="song"><span class="n">{1 + (est.files ? 1 : 0) + (est.partEvents ? 1 : 0)}</span><span><b>{est.releaseEvents ? 'Publish the song' : 'Publish the song last'}</b><span class="dim">so it never names a part that isn’t out</span></span><span class="v">{plural(est.songEvents, 'event')}</span></div>{/if}
      {#if est.releaseEvents}<div class="step" data-nostr-plan-step="release"><span class="n">{1 + (est.files ? 1 : 0) + (est.partEvents ? 1 : 0) + (est.song ? 1 : 0)}</span><span><b>Then the mix and stems</b><span class="dim">they link to the song</span></span><span class="v">{plural(est.releaseEvents, 'event')}</span></div>{/if}
      {#if !est.items}<div class="step"><span class="n">·</span><span class="dim">{plan?.totals.items ? 'Nothing ticked.' : 'Nothing to send: everything here is out.'}</span></div>{/if}
    </div>
    {#if tree.twice.files && est.song}<p class="txt" data-nostr-twice>{plural(tree.twice.files, 'long file')} ({size(tree.twice.bytes)}) go{tree.twice.files === 1 ? 'es' : ''} up twice: in parts, so a stopped transfer can continue, and whole, for apps that don’t read parts.</p>{/if}
    {/if}
    <PublishLicense {license} {rule} {mine} own={!!meta?.license} onchange={setLicense} />
    <span class="lb">Signer asks</span>
    <p class="txt" data-nostr-signer-asks={est.events}><b>Once, for everything.</b> {est.files ? `${tree.tree ? 'About ' : ''}${plural(permits, 'upload permit')} and ${plural(est.events, 'event')} sign as a batch.` : `${plural(est.events, 'event')} sign as a batch.`}
      {account.method === 'remote' ? 'Your remote signer gets one request per event; approve them all there, or let the queue wait in the background.' : ''}</p>
    <span class="lb">To</span>
    <div class="targets" data-nostr-publish-targets>
      {#each shown?.relays ?? [] as r (r)}<span class="t">{host(r)}</span>{/each}
      {#each shown?.servers ?? [] as s (s)}<span class="t srv">{host(s)}</span>{/each}
    </div>
    <span class="dim small">Your outbox relays and Blossom list; change them under RELAYS &amp; SERVERS in your account.</span>
    <div class="acts">
      <button class="go big" disabled={busy || publishing.status !== 'ready' || !est.items || !!refused} title={refused ?? ''} onclick={go} data-nostr-publish>{rendering ? (rendering.stage === 'rendering' ? `RENDERING ${Math.round(rendering.value * 100)}%` : 'ENCODING…') : publishing.preparing ? (unlisted ? 'ENCRYPTING…' : 'PREPARING…') : unlisted ? 'PUBLISH UNLISTED' : `PUBLISH ${plural(est.items, 'ITEM').toUpperCase()}`}</button>
      <div class="two">
        <button class="btn" disabled={busy || publishing.status !== 'ready'} onclick={dry} data-nostr-dry-run>DRY RUN</button>
        <button class="btn" onclick={() => publishing.closePublish()} data-nostr-cancel>CANCEL</button>
      </div>
    </div>
  </div>
  {#if asking}<LicenseConfirm {license} allowed={rule?.allowed} locked={rule?.lockedTo ? rule.note : undefined} onchange={setLicense} onconfirm={go} oncancel={() => (asking = false)} />{/if}
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 42; background: rgba(0, 0, 0, 0.45); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); }
  .publish { position: fixed; z-index: 43; left: 24px; right: 24px; top: 44px; bottom: 34px; max-width: 1300px; margin: 0 auto; display: grid; grid-template-columns: minmax(0, 1fr) 380px;
    background: var(--panel); border: 1px solid var(--line2); border-radius: 4px; outline: none; font-family: var(--mono); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6); }
  .left { display: flex; flex-direction: column; min-width: 0; min-height: 0; border-right: 1px solid var(--line); }
  .bar { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--line); }
  .title { font: 700 18px var(--sans); color: var(--text); }
  .glyph { display: inline-flex; font-size: 9px; }
  .says { display: grid; gap: 10px; padding: 14px 16px; font: 12px/1.5 var(--mono); color: var(--muted); }
  .says > div { border: 1px solid var(--line2); background: var(--card); border-radius: 3px; padding: 10px 12px; }
  .says > .warn { border-color: var(--yellow); }
  .says b { color: var(--text); }
  .scope { display: inline-flex; border: 1px solid var(--line2); border-radius: 3px; overflow: hidden; }
  .scope button { height: 22px; padding: 0 10px; border: 0; background: none; color: var(--muted); font: 700 9px var(--mono); letter-spacing: 0.08em; cursor: pointer; }
  .scope button.on { background: var(--text); color: var(--ground); }
  .bar .btn { margin-left: auto; height: 24px; }
  .row { display: grid; grid-template-columns: 18px 16px 60px minmax(0, 1fr) 200px 70px; gap: 10px; align-items: center; padding: 0 16px; }
  .head { font-size: 9px; letter-spacing: 0.12em; color: var(--muted); padding: 8px 16px; border-bottom: 1px solid var(--line); }
  .list { flex: 1; min-height: 0; overflow: auto; }
  .list.short { flex: none; }
  .item { min-height: 44px; border-bottom: 1px solid #17171c; }
  .item.dimmed { opacity: 0.45; }
  .ck { padding: 0; cursor: pointer; background: none; width: 16px; height: 16px; box-sizing: border-box; border-radius: 2px; border: 1px solid #4a4a55; color: var(--ground); font: 800 11px var(--mono); display: grid; place-items: center; }
  .ck.on { background: var(--text); border-color: var(--text); }
  .ck:disabled { cursor: default; }
  .ck.lock { background: #6e6e7a; border-color: #6e6e7a; }
  .k { font-size: 9px; color: #6e6e7a; }
  .name { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
  .name.sub { padding-left: 18px; }
  .name b { font: 700 13px var(--sans); color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dim { font-size: 10px; color: var(--muted); }
  .chg { font-size: 10px; }
  .note { padding: 10px 16px; font-size: 10px; color: var(--muted); border-top: 1px solid var(--line); }
  .note.warn { color: var(--yellow); }
  .empty { padding: 24px 16px; font: 13px/1.5 var(--sans); color: var(--soft); display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
  .empty p { margin: 0; }
  .err { color: var(--pink); }
  .ev { display: grid; grid-template-columns: 120px minmax(0, 1fr) auto; gap: 10px; align-items: center; width: 100%; min-height: 34px; padding: 0 16px; border: 0; border-bottom: 1px solid #17171c; background: none; color: var(--text); font: 11px var(--mono); text-align: left; cursor: pointer; }
  .ev.sel { background: #1c1712; }
  .ev b { font: 700 12px var(--sans); }
  .raw { margin: 4px 16px 8px; padding: 8px 10px; background: var(--cell); border-radius: 3px; font: 10px/1.5 var(--mono); color: var(--muted); white-space: pre-wrap; word-break: break-all; user-select: text; }
  .right { display: flex; flex-direction: column; gap: 12px; padding: 16px 18px; min-height: 0; overflow: auto; }
  .lb { font: 600 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-transform: uppercase; }
  .plan { background: var(--cell); border-radius: 3px; display: flex; flex-direction: column; }
  .step { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 10px 12px; border-bottom: 1px solid #1c1c22; }
  .step > span:nth-child(2) { display: flex; flex-direction: column; gap: 1px; }
  .step b { font: 700 13px var(--sans); color: var(--text); }
  .n { font-size: 11px; font-weight: 800; color: var(--orange); }
  .v { font-size: 11px; font-weight: 800; color: var(--text); }
  .txt { margin: 0; font: 12px/1.5 var(--sans); color: #c9c9d2; }
  .txt b { color: var(--text); }
  .targets { display: flex; flex-wrap: wrap; gap: 4px; font-size: 10px; }
  .t { padding: 3px 6px; border: 1px solid var(--line2); border-radius: 2px; color: var(--text); }
  .t.srv { border-color: var(--blue); color: #7da0ff; }
  .small { font-size: 10px; }
  .acts { margin-top: auto; display: flex; flex-direction: column; gap: 8px; }
  .two { display: flex; gap: 8px; }
  .go, .btn { border-radius: 3px; font: 800 10px var(--mono); cursor: pointer; padding: 0 12px; height: 32px; }
  .go { border: 0; background: var(--orange); color: var(--ground); }
  .go.big { height: 40px; font-size: 12px; }
  .btn { flex: 1; border: 1px solid var(--line2); background: none; color: var(--text); }
  .go:disabled, .btn:disabled { opacity: 0.4; cursor: default; }
</style>
