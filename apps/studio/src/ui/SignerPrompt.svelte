<script lang="ts">
  /**
   * The signer prompt (Signer artboard): A asks once for a whole publish job (batch), B follows a signer on the
   * phone while it answers, C unlocks a key kept on this device behind a passphrase (its own, or the keys passphrase). A per-event review (ONE BY ONE,
   * or an upload permit outside a batch) uses the same window. While the transport plays or records a new prompt
   * waits as a toast and never takes focus; SIGN on the toast opens it.
   */
  import { untrack } from 'svelte';
  import { account, openSignIn, unlock } from '../nostr/account.svelte.ts';
  import { publishing, type PendingBatch, type PendingReview } from '../nostr/publishing.svelte.ts';

  const KIND: Record<number, string> = { 24242: 'BLOSSOM', 35129: 'MODULE', 33570: 'LISTING', 33571: 'PRESET', 33572: 'SONG', 33574: 'CLIP', 33575: 'SAMPLE' };
  const kindOf = (k: number) => `${KIND[k] ?? 'EVENT'} ${k}`;

  const batch = $derived(publishing.batch);
  const review = $derived(publishing.review);
  /** What is being asked now: a batch first, else a single review. */
  const asking = $derived<PendingBatch | PendingReview | null>(batch ?? review);

  /** Latched when a prompt arrives: a toast while busy, the window otherwise. Only SIGN on the toast opens it. */
  let shown = $state.raw<{ of: object; as: 'window' | 'toast' } | null>(null);
  $effect(() => {
    const a = asking;
    if (!a || shown?.of === a) return;
    shown = { of: a, as: untrack(() => publishing.busy) ? 'toast' : 'window' };
  });
  const modal = $derived(!!asking && shown?.of === asking && shown.as === 'window');
  const toast = $derived(!!asking && shown?.of === asking && shown.as === 'toast');
  const openWindow = () => { if (asking) shown = { of: asking, as: 'window' }; };

  let box = $state<HTMLDivElement>();
  // The window only exists when the person is not playing, or chose SIGN on the toast: then it takes the keys.
  // While busy only the toast shows, and it never takes focus.
  $effect(() => { if (modal && box) untrack(() => box!.focus()); });

  let expanded = $state<number | null>(null);
  let passphrase = $state('');
  let failure = $state<string | null>(null);
  let working = $state(false);

  const who = $derived(account.profile.name ?? (account.npub ? `${account.npub.slice(0, 9)}…` : 'you'));
  /** How long an upload permit lasts: long uploads get longer ones. */
  const life = (s: number) => s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
  const rows = $derived.by(() => {
    if (!batch) return [];
    const r = batch.request;
    const permit = r.permit ? [{ what: 'Upload permit', detail: `${r.permit.hashes.length} file${r.permit.hashes.length === 1 ? '' : 's'}, ${life(r.permit.seconds)} · ${r.permit.servers.join(', ')}`, kind: kindOf(24242),
      raw: JSON.stringify({ kind: 24242, tags: [['t', 'upload'], ['expiration', `<now + ${r.permit.seconds}>`], ...r.permit.hashes.map(h => ['x', h]), ...r.permit.servers.map(s => ['server', s])], content: 'Upload wubl files' }, null, 1) }] : [];
    return [...permit, ...r.entries.map(e => ({ what: e.label, detail: e.detail, kind: kindOf(e.kind), raw: JSON.stringify(e.template, null, 1) }))];
  });
  const count = $derived(rows.length);

  /** "Sign upload permits without asking": ticked by default; applies for this session once SIGN is pressed. */
  let skipUploads = $state(true);
  function reset() { expanded = null; passphrase = ''; failure = null; skipUploads = true; }
  async function sign(oneByOne = false) {
    if (!batch || working) return;
    working = true; failure = null;
    try { if (await publishing.decide('sign', { oneByOne, ...(batch.request.permit ? { skipUploads } : {}) })) reset(); }
    finally { working = false; }
  }
  async function later() {
    publishing.needsUnlock = false;
    if (batch) await publishing.decide('later');
    else publishing.answer(false);
    reset();
  }
  async function unlockAndSign() {
    if (!passphrase || working) return;
    working = true; failure = null;
    try {
      await unlock(passphrase);
      if (account.locked) { failure = 'That passphrase did not open the key.'; return; }
      passphrase = '';
      working = false;
      await sign();
      if (publishing.needsUnlock) failure = 'That passphrase did not open the key.';
    } catch (e) { failure = e instanceof Error ? e.message : String(e); }
    finally { working = false; }
  }
  function answer(approved: boolean) { publishing.answer(approved, review?.upload && approved ? { skipUploads } : {}); reset(); }

  function onkey(e: KeyboardEvent) {
    // Keys belong to the prompt while it has focus; the studio behind never sees them.
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); void later(); }
    else if (e.key === 'Enter' && !(e.target instanceof HTMLInputElement && e.target.type === 'checkbox')) {
      if (e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
      if (publishing.needsUnlock) void unlockAndSign(); else if (batch) void sign(); else answer(true);
    }
  }

  // ---- B: a signer on the phone. Follows the job being signed; can be sent to the background.
  const remote = $derived(account.method === 'remote');
  const signingJob = $derived(publishing.queue.jobs.find(j => j.stage === 'signing') ?? null);
  let background = $state<string | null>(null);
  const following = $derived(remote && signingJob && background !== signingJob.id && !asking ? signingJob : null);
  const signed = $derived(following ? following.entries.filter(e => e.signed).length : 0);
  const total = $derived(following ? following.entries.length : 0);
  let lastAnswer = $state(Date.now());
  let now = $state(Date.now());
  $effect(() => { void signed; void following?.id; lastAnswer = Date.now(); });
  $effect(() => {
    if (!following) return;
    const t = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(t);
  });
  const quiet = $derived(Math.max(0, Math.round((now - lastAnswer) / 1000)));
  const ago = (s: number) => s < 60 ? `${s} s` : `${Math.floor(s / 60)} min`;

  // RESEND: a new request for the event the signer is waiting on (same event, same id). Once by itself after 30 s
  // of silence for each signature; the button sends again whenever asked.
  let resentFor = $state<string | null>(null);
  let resentAt = $state(0);
  const waitKey = $derived(following ? `${following.id}:${signed}` : null);
  function resend() {
    if (!following) return;
    if (publishing.resend(following.id)) { resentFor = waitKey; resentAt = Date.now(); }
  }
  /** Seconds of silence before RESEND goes by itself: 30, or `wubl:e2e:auto-resend-s` in e2e builds only. */
  const autoResendAfter = () => {
    if (import.meta.env.MODE !== 'e2e') return 30;
    const v = Number(localStorage.getItem('wubl:e2e:auto-resend-s'));
    return v > 0 ? v : 30;
  };
  $effect(() => { if (following && waitKey && quiet >= autoResendAfter() && resentFor !== waitKey) untrack(resend); });
</script>

{#if modal && asking}
  <div class="scrim" role="presentation"></div>
  <div class="prompt" role="dialog" aria-modal="true" aria-label="Sign" tabindex="-1" bind:this={box} onkeydown={onkey} data-nostr-signer-prompt={batch ? 'batch' : 'review'}>
    {#if publishing.needsUnlock}
      <!-- C: a key on this device behind a passphrase (no keystore here), or a read-only account. -->
      <div class="hd"><b class="title">{account.readOnly ? 'This account only looks' : 'Unlock to sign'}</b></div>
      {#if account.readOnly}
        <p class="lede">You signed in with a public key only, so nothing can be signed here. Sign in with a signer to publish; the job waits in the queue.</p>
        <div class="acts">
          <button class="go" onclick={() => { void later(); openSignIn(); }} data-nostr-signin-open>SIGN IN</button>
          <button class="btn" onclick={later} data-nostr-later>LATER</button>
        </div>
      {:else if account.lockedBy === 'keystore'}
        <p class="lede" data-nostr-keystore-unavailable>This computer's keystore did not give the key, so nothing can be signed. See AGENT › KEYS. The job waits in the queue.</p>
        <button class="btn" onclick={later} data-nostr-later>LATER</button>
      {:else}
        <span class="lb">{account.lockedBy === 'keys' ? 'Key on this computer, no system keystore' : 'Key on this device, no keystore (fallback)'}</span>
        <p class="lede">{account.lockedBy === 'keys' ? 'Your key is kept encrypted with your other keys. One passphrase unlocks them all, until the studio closes.' : 'Your key is kept encrypted (ncryptsec). It stays unlocked until the studio closes.'}</p>
        <form class="unlock" onsubmit={(e) => { e.preventDefault(); void unlockAndSign(); }}>
          <label class="lb" for="nostr-sign-unlock">{account.lockedBy === 'keys' ? 'Keys passphrase' : 'Passphrase'}</label>
          <input id="nostr-sign-unlock" type="password" autocomplete="current-password" bind:value={passphrase} data-nostr-unlock-input />
          <button class="go" type="submit" disabled={!passphrase || working} data-nostr-unlock>UNLOCK AND SIGN {count}</button>
        </form>
        <button class="btn" onclick={later} data-nostr-later>LATER</button>
      {/if}
    {:else if batch}
      <!-- A: one approval for the whole job. -->
      <div class="hd"><span class="mark">✎</span><b class="title">Sign {count} thing{count === 1 ? '' : 's'} for {batch.request.title}</b></div>
      <p class="lede">As <b>{who}</b> with {account.methodLabel || 'your signer'}. Nothing is sent until every one is signed; you can still stop before sending.</p>
      <div class="rows">
        {#each rows as r, i (i)}
          <button class="row" class:sel={expanded === i} aria-expanded={expanded === i} onclick={() => (expanded = expanded === i ? null : i)} data-nostr-sign-row={i}>
            <span class="m">{expanded === i ? '›' : '·'}</span>
            <span class="what"><b>{r.what}</b> <span class="dim">{r.detail}</span></span>
            <span class="kind">{r.kind}</span>
          </button>
          {#if expanded === i}<pre class="raw" data-nostr-raw-event={i}>{r.raw}</pre>{/if}
        {/each}
      </div>
      {#if batch.request.permit}
        <label class="skip"><input type="checkbox" bind:checked={skipUploads} data-nostr-skip-uploads />Sign upload permits for wubl without asking, until I close the studio</label>
      {/if}
      {#if failure}<div class="err" role="alert">{failure}</div>{/if}
      <div class="acts">
        <button class="go wide" disabled={working} onclick={() => sign()} data-nostr-sign>SIGN ALL {count} ⏎</button>
        <button class="btn" disabled={working} onclick={() => sign(true)} title="Ask for each event on its own" data-nostr-one-by-one>ONE BY ONE</button>
        <button class="btn" onclick={later} title="Keep the job in the queue as NEEDS SIGNATURE" data-nostr-later>LATER</button>
      </div>
      <p class="foot">LATER keeps the job in the queue as NEEDS SIGNATURE; the prompt never comes back by itself. A row shows its raw event.</p>
    {:else if review}
      <!-- One event on its own: ONE BY ONE, or an upload permit outside a batch. -->
      {@const ev = review.request.event}
      <div class="hd"><span class="mark">✎</span><b class="title">{review.upload ? 'Sign an upload permit' : 'Sign this event'}</b></div>
      <p class="lede">As <b>{who}</b> with {account.methodLabel || 'your signer'}{ev ? ` · ${kindOf(ev.kind)}` : ''}.</p>
      {#if ev}<pre class="raw open" data-nostr-raw-event="review">{JSON.stringify(ev, null, 1)}</pre>{/if}
      {#if review.upload}
        <label class="skip"><input type="checkbox" bind:checked={skipUploads} data-nostr-skip-uploads />Sign upload permits for wubl without asking, until I close the studio</label>
      {/if}
      <div class="acts">
        <button class="go wide" onclick={() => answer(true)} data-nostr-sign>SIGN ⏎</button>
        <button class="btn" onclick={() => answer(false)} data-nostr-later>DECLINE</button>
      </div>
    {/if}
  </div>
{:else if toast && asking}
  <!-- While the music plays: a toast, bottom right. It never takes focus. -->
  <div class="toast" role="status" data-nostr-sign-toast>
    <span class="mark sm">✎</span>
    <span class="tt"><b>{batch ? `${count} signature${count === 1 ? '' : 's'} waiting` : 'A signature is waiting'}</b><span class="dim">{batch?.request.title ?? ''}</span></span>
    <button class="go" onclick={openWindow} data-nostr-sign-toast-open>SIGN</button>
  </div>
{:else if following}
  <!-- B: approve on the phone. -->
  <div class="prompt remote" role="dialog" aria-label="Approve on your phone" tabindex="-1" data-nostr-remote-wait>
    <div class="hd"><span class="pulse"></span><b class="title">Approve on your phone</b></div>
    <p class="lede">Your signer has <b>{total - signed} request{total - signed === 1 ? '' : 's'}</b> from wubl. “Always allow” for wubl there makes the next publish instant.</p>
    <div class="bar"><div class="m"><span data-nostr-remote-count>{signed} OF {total} SIGNED</span><span class="dim">last answer {ago(quiet)} ago</span></div>
      <div class="track"><i style:width={`${total ? (signed / total) * 100 : 0}%`}></i></div></div>
    {#if quiet >= 120}
      <div class="warn" data-nostr-remote-quiet><b>No answer for {ago(quiet)}</b><span>{total - signed} signature{total - signed === 1 ? '' : 's'} still to go. The {signed} signed are kept; nothing was sent. Open your signer, or try again later from the queue.</span></div>
    {/if}
    <span class="dim small" data-nostr-remote-resent={resentFor === waitKey ? 'yes' : 'no'}>{resentFor === waitKey ? `sent again ${ago(Math.max(0, Math.round((now - resentAt) / 1000)))} ago` : 'requests resend after 30 s of silence'}</span>
    <button class="light" onclick={() => (background = following?.id ?? null)} data-nostr-remote-background>KEEP WAITING IN THE BACKGROUND</button>
    <div class="acts">
      <button class="btn grow" onclick={resend} title="Send the request to your signer again" data-nostr-remote-resend>RESEND</button>
      <button class="btn grow stop" onclick={() => following && publishing.cancel(following.id)} title="Stop asking; nothing is sent and the signatures so far are dropped" data-nostr-remote-stop>STOP</button>
    </div>
  </div>
{/if}

<style>
  .small { font: 10px/1.5 var(--mono); }
  .scrim { position: fixed; inset: 0; z-index: 60; background: rgba(0, 0, 0, 0.45); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); }
  .prompt { position: fixed; z-index: 61; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(520px, calc(100vw - 32px)); max-height: calc(100vh - 80px); overflow: auto;
    background: var(--panel); border: 1px solid var(--orange); border-radius: 4px; outline: none; font-family: var(--mono); display: flex; flex-direction: column; gap: 8px; padding-bottom: 14px; box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6); }
  .prompt.remote { left: auto; top: auto; transform: none; right: 16px; bottom: 40px; width: 360px; border-color: var(--line2); padding: 14px 16px; gap: 12px; }
  .hd { display: flex; align-items: center; gap: 10px; padding: 14px 16px 10px; border-bottom: 1px solid var(--line); }
  .remote .hd { padding: 0; border: 0; }
  .title { font: 700 17px var(--sans); color: var(--text); }
  .mark { width: 26px; height: 26px; border-radius: 3px; background: var(--orange); color: var(--ground); font: 800 13px var(--mono); display: grid; place-items: center; flex-shrink: 0; }
  .mark.sm { width: 22px; height: 22px; font-size: 11px; }
  .pulse { width: 10px; height: 10px; border-radius: 50%; background: var(--orange); animation: pulse 1.4s ease-in-out infinite; }
  @keyframes pulse { 50% { opacity: 0.35; } }
  .lede { margin: 0; padding: 0 16px; font: 13px/1.45 var(--sans); color: var(--soft); }
  .remote .lede { padding: 0; }
  .lede b { color: var(--text); }
  .lb { padding: 0 16px; font: 600 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-transform: uppercase; }
  .rows { display: flex; flex-direction: column; font-size: 11px; }
  .row { display: grid; grid-template-columns: 14px minmax(0, 1fr) 100px; gap: 8px; align-items: center; height: 32px; padding: 0 16px; border: 0; border-top: 1px solid #17171c; background: none; color: var(--text); font: 11px var(--mono); text-align: left; cursor: pointer; }
  .row:hover { background: #141418; }
  .row.sel { background: #1c1712; }
  .row .m { color: #6e6e7a; font-weight: 800; }
  .row.sel .m { color: var(--orange); }
  .what { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kind { color: #6e6e7a; font-size: 9px; text-align: right; }
  .dim { color: var(--muted); }
  .raw { margin: 4px 16px 6px; padding: 8px 10px; background: var(--cell); border-radius: 3px; font: 10px/1.5 var(--mono); color: var(--muted); white-space: pre-wrap; word-break: break-all; max-height: 220px; overflow: auto; user-select: text; }
  .skip { display: flex; gap: 8px; align-items: center; padding: 4px 16px; font-size: 10px; color: var(--soft); }
  .skip input { accent-color: var(--orange); }
  .acts { display: flex; gap: 8px; padding: 4px 16px 0; }
  .remote .acts { padding: 0; }
  .go, .btn, .light { height: 36px; padding: 0 12px; border-radius: 3px; font: 800 10px var(--mono); letter-spacing: 0.04em; cursor: pointer; white-space: nowrap; }
  .go { border: 0; background: var(--orange); color: var(--ground); }
  .go.wide { flex: 1; font-size: 11px; }
  .btn { border: 1px solid var(--line2); background: none; color: var(--text); }
  .btn.grow { flex: 1; height: 30px; }
  .btn.stop { color: var(--pink); }
  .light { border: 0; background: var(--text); color: var(--ground); font-size: 11px; }
  .go:disabled, .btn:disabled { opacity: 0.4; cursor: default; }
  .foot { margin: 0; padding: 0 16px; font-size: 10px; line-height: 1.5; color: var(--muted); }
  .unlock { display: flex; flex-direction: column; gap: 6px; padding: 0 16px; }
  .unlock .lb { padding: 0; }
  .unlock input { height: 34px; box-sizing: border-box; background: var(--ground); border: 1px solid var(--line2); border-radius: 3px; color: var(--text); font: 14px var(--mono); padding: 0 8px; outline: none; }
  .unlock input:focus { border-color: var(--orange); }
  .prompt > .btn { margin: 0 16px; }
  .err { margin: 0 16px; font-size: 11px; color: var(--pink); }
  .bar { display: flex; flex-direction: column; gap: 6px; }
  .bar .m { display: flex; justify-content: space-between; font-size: 11px; }
  .track { height: 6px; background: var(--line); border-radius: 1px; overflow: hidden; }
  .track i { display: block; height: 100%; background: var(--orange); }
  .warn { background: #2a2408; border-radius: 4px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; font: 12px/1.45 var(--sans); color: #c9c9d2; }
  .warn b { color: var(--yellow); }
  .toast { position: fixed; z-index: 61; right: 16px; bottom: 40px; width: 320px; background: var(--card); border: 1px solid var(--orange); border-radius: 4px; padding: 10px 12px; display: flex; align-items: center; gap: 10px; font-family: var(--mono); }
  .tt { display: flex; flex-direction: column; gap: 1px; flex: 1; min-width: 0; font-size: 10px; }
  .tt b { font: 700 12px var(--sans); }
  .toast .go { height: 26px; padding: 0 10px; background: var(--text); }
</style>
