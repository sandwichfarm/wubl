<script lang="ts">
  import type { Row, View } from '@sigport/core';
  import Avatar from './Avatar.svelte';
  import { openOwnProfile } from '../nostr/person.svelte.ts';
  import { account, back, checkRelay, dismissError, pairingRelays, runAction, setPairingRelays, signIn, signOut, startPairing, unlock, viewOf } from '../nostr/account.svelte.ts';

  let { onclose }: { onclose: () => void } = $props();

  const COPY: Record<string, { g: string; gc: string; name: string; note: string }> = {
    extension: { g: 'EXT', gc: '#1FD18A', name: 'Browser extension', note: 'Alby, nos2x or another nostr extension in this browser' },
    passkey: { g: 'PK', gc: '#3D7BFF', name: 'Passkey', note: 'Face, fingerprint or screen lock; no app needed' },
    remote: { g: 'QR', gc: '#F4F4F4', name: 'Signer on your phone', note: 'Amber, Primal, nsec.app: scan a code or paste bunker://' },
    key: { g: 'KEY', gc: '#FFD21F', name: 'Key on this device', note: 'Paste nsec or ncryptsec; kept encrypted with a passphrase' },
    readonly: { g: 'RO', gc: '#4A4A55', name: 'Just look', note: 'Paste an npub: follows and discovery, no publishing' },
  };

  function look(r: Row) {
    const c = COPY[r.id];
    if (!c) return { g: r.id.slice(0, 3).toUpperCase(), gc: '#9A9AA6', name: r.label, note: r.note };
    if (r.id === 'key') return { ...c, name: r.label, note: r.note };
    if (r.id === 'extension' && r.enabled && r.note) return { ...c, note: r.note };
    return c;
  }
  function tagOf(r: Row): { text: string; color: string } {
    if (r.id === 'readonly') return { text: 'READ ONLY', color: '#9A9AA6' };
    if (r.emphasis === 'top') return account.desktop ? { text: 'BEST HERE', color: '#1FD18A' } : r.id === 'extension' ? { text: 'FOUND', color: '#1FD18A' } : { text: 'READY', color: '#9A9AA6' };
    if (r.id === 'passkey' && r.enabled) return { text: 'READY', color: '#9A9AA6' };
    if (!r.enabled) return { text: 'NOT HERE', color: '#4A4A55' };
    return { text: '', color: '#9A9AA6' };
  }

  let switching = $state(false);
  let showTargets = $state(false);
  let values = $state<Record<string, string>>({});
  let passphrase = $state('');
  let copied = $state(false);
  let failure = $state<string | null>(null);

  const screen = $derived(account.screen);
  const adapterId = $derived(screen.name === 'list' ? null : screen.adapter);
  const view = $derived<View | undefined>(adapterId ? viewOf(adapterId) : undefined);
  const signedIn = $derived(!!account.pubkey && !switching);
  const rows = $derived([...account.rows, ...account.others]);
  const short = (npub: string | null) => npub ? `${npub.slice(0, 9)}…${npub.slice(-4)}` : '';

  async function attempt(fn: () => Promise<unknown>) {
    failure = null;
    try { await fn(); } catch (e) { failure = e instanceof Error ? e.message : String(e); }
  }
  async function pick(r: Row) {
    if (!r.enabled && !r.opens) return;
    values = {};
    switching = false;
    await attempt(() => signIn(r.id));
  }
  async function act(id: string) {
    await attempt(() => runAction(id, { ...values }));
    values = {};
  }
  async function copy(text: string) {
    await navigator.clipboard?.writeText(text).catch(() => {});
    copied = true; setTimeout(() => (copied = false), 1200);
  }
  function close() { switching = false; onclose(); }
  function onkey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.stopPropagation(); if (screen.name !== 'list') back(); else close(); }
  }
  const error = $derived(failure ?? account.error);

  // The pairing relays, behind a RELAYS toggle: each can be switched on or off, others added, and the defaults restored.
  // Relays the person added are remembered here too, so switching one off keeps it in the list.
  const EXTRA_KEY = 'wubl.pairing.extra-relays';
  let relaysOpen = $state(false);
  let relayList = $state<{ url: string; on: boolean }[]>([]);
  let relaysChanged = $state(false);
  let newRelay = $state('');
  let relayError = $state('');
  function extraRelays(): string[] {
    try { const v: unknown = JSON.parse(localStorage.getItem(EXTRA_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
  }
  function loadRelays() {
    const r = pairingRelays();
    relaysChanged = r.changed;
    const bare = (u: string) => u.replace(/\/+$/, '');
    const on = new Set(r.current.map(bare));
    relayList = [...new Set([...r.defaults, ...r.current, ...extraRelays()].map(bare))].map(url => ({ url, on: on.has(url) }));
  }
  async function applyRelays() {
    const on = relayList.filter(r => r.on).map(r => r.url);
    const defaults = pairingRelays().defaults;
    const same = on.length === defaults.length && defaults.every(u => on.includes(u.replace(/\/+$/, '')));
    await setPairingRelays(same ? null : on);
    loadRelays();
  }
  async function toggleRelay(url: string) {
    const r = relayList.find(x => x.url === url);
    if (!r) return;
    if (r.on && relayList.filter(x => x.on).length === 1) { relayError = 'Keep at least one relay on.'; return; }
    relayError = '';
    r.on = !r.on;
    await applyRelays();
  }
  async function addRelay() {
    let url = newRelay.trim();
    if (!url) return;
    if (!/^wss?:\/\//.test(url)) url = `wss://${url}`;
    try { if (!['ws:', 'wss:'].includes(new URL(url).protocol)) throw 0; } catch { relayError = 'That is not a relay address.'; return; }
    url = url.replace(/\/+$/, '');
    relayError = '';
    const check = await checkRelay(url);
    if (!check.ok) { relayError = `${url} did not answer.`; return; }
    localStorage.setItem(EXTRA_KEY, JSON.stringify([...new Set([...extraRelays(), url])]));
    if (!relayList.some(r => r.url === url)) relayList.push({ url, on: true }); else relayList.find(r => r.url === url)!.on = true;
    newRelay = '';
    await applyRelays();
  }
  async function resetRelays() { relayError = ''; await setPairingRelays(null); loadRelays(); }
  const relayCheck = (url: string) => account.pairing?.checks?.find(c => c.url.replace(/\/+$/, '') === url.replace(/\/+$/, ''));

  // The QR for the pairing link, drawn locally (the link holds the pairing secret).
  let qr = $state<{ uri: string; svg: string } | null>(null);
  $effect(() => {
    const uri = account.pairing?.uri;
    if (!uri || qr?.uri === uri) return;
    void import('../nostr/qr.ts').then(m => m.pairingQr(uri)).then(svg => { if (account.pairing?.uri === uri) qr = { uri, svg }; }, () => {});
  });
</script>

<div class="scrim" role="presentation" onpointerdown={close}></div>
<div class="signin" role="dialog" aria-label="Sign in" tabindex="-1" onkeydown={onkey} data-nostr-signin>
  {#if signedIn && screen.name === 'list'}
    <div class="hd"><span class="lb">Signed in</span><button class="x" aria-label="Close" onclick={close} data-nostr-close>×</button></div>
    <div class="card" data-nostr-account>
      <Avatar picture={account.profile.picture} label={account.profile.name ?? account.npub?.slice(5) ?? '?'} size={36} />
      <div class="who">
        <div class="name">{account.profile.name ?? short(account.npub)}</div>
        <div class="sub"><span data-nostr-npub title={account.npub ?? ''}>{short(account.npub)}</span> · <span data-nostr-method>{account.methodLabel}</span></div>
      </div>
    </div>
    {#if account.locked && account.lockedBy === 'keystore'}
      <p class="lede" data-nostr-keystore-unavailable>This computer's keystore did not give the key, so nothing can be signed. See AGENT › KEYS.</p>
    {:else if account.locked}
      <form class="unlock" onsubmit={(e) => { e.preventDefault(); void attempt(() => unlock(passphrase)).then(() => (passphrase = '')); }}>
        <label class="lb" for="nostr-unlock">{account.lockedBy === 'keys' ? 'Keys passphrase, to unlock every key on this computer' : 'Passphrase to unlock this key'}</label>
        <div class="line">
          <input id="nostr-unlock" type="password" autocomplete="current-password" bind:value={passphrase} data-nostr-unlock-input />
          <button class="go" type="submit" disabled={!passphrase} data-nostr-unlock>UNLOCK</button>
        </div>
      </form>
    {/if}
    <div class="stats">
      <span><span class="lb">OUTBOX</span> {account.writeRelays.length} relay{account.writeRelays.length === 1 ? '' : 's'}</span>
      <span><span class="lb">BLOSSOM</span> {account.servers.length}</span>
      <span><span class="lb">FOLLOWS</span> {account.follows ?? '–'}</span>
    </div>
    {#if showTargets}
      <div class="targets" data-nostr-targets>
        <div class="lb">Write relays</div>
        {#each account.writeRelays as r (r)}<div class="mono">{r}</div>{:else}<div class="dim">None published yet; the default relays are used.</div>{/each}
        <div class="lb">Blossom servers</div>
        {#each account.servers as s (s)}<div class="mono">{s}</div>{:else}<div class="dim">None published yet; the default servers are used.</div>{/each}
      </div>
    {/if}
    <div class="acts">
      <button class="btn primary" onclick={() => { close(); openOwnProfile(); }} data-nostr-profile>PROFILE</button>
      <button class="btn" aria-pressed={showTargets} onclick={() => (showTargets = !showTargets)} data-nostr-targets-toggle>RELAYS &amp; SERVERS</button>
      <button class="btn" onclick={() => (switching = true)} data-nostr-switch>SWITCH</button>
      <button class="btn warn" onclick={() => { signOut(); showTargets = false; }} data-nostr-signout>SIGN OUT</button>
    </div>
  {:else if screen.name === 'list'}
    <div class="hd">
      <span class="title">Sign in to publish</span>
      <button class="x" aria-label="Close" onclick={close} data-nostr-close>×</button>
    </div>
    <p class="lede">Browsing needs no account. Signing in lets you publish, follow people, and see what the people you follow make.</p>
    {#if account.status === 'loading' && !rows.length}<div class="dim pad">Looking for ways to sign in…</div>{/if}
    <div class="rows">
      {#each rows as r (r.id)}
        {@const l = look(r)}
        {@const t = tagOf(r)}
        <button class="row" class:hi={r.emphasis === 'top'} class:off={!r.enabled && !r.opens} disabled={account.busy}
          onclick={() => pick(r)} data-nostr-adapter={r.id}>
          <span class="g" style:color={l.gc} style:border-color={l.gc}>{l.g}</span>
          <span class="txt"><span class="name">{l.name}</span><span class="note">{l.note}</span></span>
          {#if t.text}<span class="tag" style:color={t.color}>{t.text}</span>{/if}
        </button>
      {/each}
    </div>
    <p class="foot" data-nostr-foot>
      {#if account.desktop}Passkeys and browser extensions need a browser. Use a signer on your phone or a bunker, or keep a key on this computer.<br />{/if}
      <a class="powered" href="https://sigport.dev" target="_blank" rel="noopener noreferrer" data-nostr-sigport>login powered by sigport.dev</a>
    </p>
  {:else}
    <div class="hd">
      <button class="x back" onclick={() => { back(); failure = null; }} data-nostr-back>← BACK</button>
      <span class="title">{view?.title ?? ''}</span>
      <button class="x" aria-label="Close" onclick={close} data-nostr-close>×</button>
    </div>
    {#if screen.name === 'view' && view}
      {#if view.lede}<p class="lede">{view.lede}</p>{/if}
      {#if view.pairing}
        <div class="pair" data-nostr-pairing>
          {#if account.pairing?.uri}
            <div class="lb">Scan with your signer app, or copy the link</div>
            {#if qr?.uri === account.pairing.uri}
              <!-- The SVG comes from the qrcode library, built from the link only. -->
              <div class="qr" role="img" aria-label="Pairing QR code" data-nostr-pairing-qr>{@html qr.svg}</div>
            {/if}
            <div class="uri mono" data-nostr-pairing-uri>{account.pairing.uri}</div>
            <div class="line">
              <button class="go" onclick={() => copy(account.pairing!.uri!)} data-nostr-pairing-copy>{copied ? 'COPIED' : 'COPY'}</button>
              <span class="dim">Waiting for the signer{account.pairing.relay ? ` on ${account.pairing.relay}` : ''}…</span>
            </div>
          {:else if account.pairing || !error}
            <!-- Pairing starts by itself when this view opens: show that it is working, not a button. -->
            <div class="lb">Scan with your signer app, or copy the link</div>
            <div class="qr loading" role="status" aria-label="Making the pairing code" data-nostr-pairing-loading>
              <span class="spin" aria-hidden="true"></span>
              <span class="dim">{account.pairing?.checks?.some(c => c.status === 'failed') ? 'Trying another relay…' : 'Finding a pairing relay…'}</span>
            </div>
          {:else}
            <button class="go" disabled={account.busy} onclick={() => attempt(startPairing)} data-nostr-pairing-start>TRY AGAIN</button>
          {/if}
          <button class="go relays-toggle" aria-expanded={relaysOpen} onclick={() => { relaysOpen = !relaysOpen; if (relaysOpen) loadRelays(); }} data-nostr-relays-toggle>
            RELAYS {relaysOpen ? '▴' : '▾'}<span class="dim">{relaysChanged || relaysOpen ? '' : ' default'}</span>
          </button>
          {#if relaysOpen}
            <div class="relays" data-nostr-relays>
              {#each relayList as r (r.url)}
                {@const c = relayCheck(r.url)}
                <label class="relay" data-nostr-relay={r.url}>
                  <input type="checkbox" class="switch" checked={r.on} onchange={() => toggleRelay(r.url)} data-nostr-relay-switch />
                  <span class="mono">{r.url.replace(/^wss:\/\//, '')}</span>
                  <span class="dim st">{!r.on ? 'off' : c?.status === 'ok' ? `${c.ms} ms` : c?.status === 'failed' ? 'no answer' : c?.status === 'checking' ? '…' : ''}</span>
                </label>
              {/each}
              <form class="line" onsubmit={(e) => { e.preventDefault(); void addRelay(); }}>
                <input class="mono add" placeholder="wss://your.relay" bind:value={newRelay} autocomplete="off" data-nostr-relay-add />
                <button class="go" type="submit" disabled={!newRelay.trim()}>ADD</button>
                {#if relaysChanged}<button class="go" type="button" onclick={resetRelays} data-nostr-relays-reset>DEFAULTS</button>{/if}
              </form>
              {#if relayError}<div class="dim err" data-nostr-relay-error>{relayError}</div>{/if}
            </div>
          {/if}
        </div>
      {/if}
      {#if view.fields?.length || view.actions?.length}
        <form class="fields" onsubmit={(e) => { e.preventDefault(); const a = view.actions?.find(x => x.primary) ?? view.actions?.[0]; if (a) void act(a.id); }}>
          {#each view.fields ?? [] as f (f.name)}
            <label class="lb" for={`nostr-f-${f.name}`}>{f.label}</label>
            <input id={`nostr-f-${f.name}`} class:mono={f.mono} type={f.type ?? 'text'} placeholder={f.placeholder ?? ''} autocomplete={(f.autocomplete ?? 'off') as AutoFill}
              value={values[f.name] ?? ''} oninput={(e) => (values[f.name] = (e.currentTarget as HTMLInputElement).value)} data-nostr-field={f.name} />
          {/each}
          <div class="acts">
            {#each view.actions ?? [] as a (a.id)}
              <button class="btn" class:primary={a.primary} type={a.primary ? 'submit' : 'button'}
                disabled={account.busy || (a.needs ?? []).some(n => !values[n])}
                onclick={(e) => { if (!a.primary) { e.preventDefault(); void act(a.id); } }} data-nostr-action={a.id}>{a.label.toUpperCase()}</button>
            {/each}
          </div>
        </form>
      {/if}
      {#if view.note}<p class="foot">{view.note}</p>{/if}
    {:else}
      <p class="lede">Nothing to set up here yet. Go back and pick another way in.</p>
    {/if}
  {/if}
  {#if error}
    <div class="err" role="alert" data-nostr-error>{error}<button class="x" onclick={() => { failure = null; dismissError(); }}>×</button></div>
  {/if}
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 42; background: rgba(0, 0, 0, 0.45); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); }
  .signin { position: fixed; z-index: 43; right: 14px; top: 52px; width: min(440px, calc(100vw - 28px)); max-height: calc(100vh - 72px); overflow: auto;
    background: var(--panel); border: 1px solid var(--line2); border-radius: 4px; outline: none; font-family: var(--mono); padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
  .hd { display: flex; align-items: center; gap: 10px; }
  .title { flex: 1; font: 700 16px var(--sans); color: var(--text); }
  .hd .lb { flex: 1; }
  .lb { font: 600 10px var(--mono); letter-spacing: 0.12em; color: #9a9aa6; text-transform: uppercase; }
  .x { background: none; border: 0; color: var(--muted); font-size: 14px; padding: 0 2px; cursor: pointer; }
  .x:hover { color: var(--text); }
  .back { font: 700 9px var(--mono); letter-spacing: 0.1em; }
  .lede { margin: 0; font: 12px/1.5 var(--sans); color: var(--soft); }
  .rows { display: flex; flex-direction: column; gap: 6px; }
  .row { display: flex; align-items: center; gap: 10px; text-align: left; padding: 9px 10px; border: 1px solid #22222a; background: #121216; border-radius: 3px; color: var(--text); cursor: pointer; }
  .row:hover { border-color: var(--muted); }
  .row.hi { border-color: #ff6b1a; background: #1c1712; }
  .row.off { opacity: 0.5; }
  .g { flex: 0 0 34px; height: 24px; display: grid; place-items: center; border: 1px solid; border-radius: 2px; font: 700 9px var(--mono); letter-spacing: 0.06em; }
  .txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .name { font: 600 12px var(--sans); }
  .note { font-size: 10px; color: var(--muted); }
  .tag { font: 700 9px var(--mono); letter-spacing: 0.1em; }
  .foot { margin: 0; font-size: 10px; line-height: 1.5; color: var(--muted); }
  .powered { color: var(--muted); text-decoration: none; }
  .powered:hover { color: var(--text); text-decoration: underline; }
  .dim { color: var(--muted); font-size: 10px; }
  .pad { padding: 6px 0; }
  .mono { font-family: var(--mono); }
  .card { display: flex; align-items: center; gap: 10px; }
  .who .sub { font-size: 10px; color: var(--muted); }
  .stats { display: flex; gap: 16px; font-size: 11px; color: var(--soft); }
  .targets { display: flex; flex-direction: column; gap: 3px; font-size: 10px; color: var(--soft); word-break: break-all; }
  .acts { display: flex; gap: 6px; flex-wrap: wrap; }
  .btn, .go { background: transparent; border: 1px solid var(--line2); border-radius: 2px; color: var(--soft); font: 700 9px var(--mono); letter-spacing: 0.1em; padding: 5px 8px; cursor: pointer; }
  .btn:hover, .go:hover { color: var(--text); border-color: var(--muted); }
  .btn.primary { border-color: var(--orange); color: var(--orange); }
  .btn.warn:hover { color: #ff4d4d; border-color: #ff4d4d; }
  .btn:disabled, .go:disabled { opacity: 0.4; cursor: default; }
  .fields { display: flex; flex-direction: column; gap: 6px; }
  .fields input, .unlock input { background: var(--cell); border: 1px solid var(--line2); border-radius: 2px; color: var(--text); font: 11px var(--mono); padding: 6px 8px; outline: none; flex: 1; min-width: 0; }
  .fields input:focus, .unlock input:focus { border-color: var(--orange); }
  .unlock { display: flex; flex-direction: column; gap: 6px; }
  .line { display: flex; align-items: center; gap: 8px; }
  .pair { display: flex; flex-direction: column; gap: 6px; }
  .qr { align-self: center; width: 208px; height: 208px; background: #fff; border-radius: 3px; }
  .qr :global(svg) { display: block; width: 100%; height: 100%; }
  .qr.loading { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; background: rgba(255,255,255,0.04); border: 1px dashed rgba(255,255,255,0.18); }
  .spin { width: 28px; height: 28px; border-radius: 50%; border: 3px solid rgba(255,255,255,0.15); border-top-color: #F4F4F4; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .relays-toggle { align-self: flex-start; margin-top: 4px; }
  .relays { display: flex; flex-direction: column; gap: 4px; padding: 8px; background: var(--cell); border: 1px solid var(--line2); border-radius: 2px; }
  .relay { display: flex; align-items: center; gap: 8px; font-size: 10px; color: var(--soft); cursor: pointer; }
  .relay .mono { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .relay .st { flex: none; }
  .switch { appearance: none; flex: none; width: 24px; height: 13px; border-radius: 7px; background: var(--line2); position: relative; cursor: pointer; margin: 0; transition: background 0.15s; }
  .switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 9px; height: 9px; border-radius: 50%; background: var(--muted); transition: transform 0.15s, background 0.15s; }
  .switch:checked { background: var(--orange); }
  .switch:checked::after { transform: translateX(11px); background: #fff; }
  .switch:focus-visible { outline: 1px solid var(--text); outline-offset: 2px; }
  .add { flex: 1; min-width: 0; font-size: 10px; padding: 4px 6px; background: transparent; border: 1px solid var(--line2); border-radius: 2px; color: var(--text); }
  .err { color: #ff8080; }
  @media (prefers-reduced-motion: reduce) { .spin { animation-duration: 2.4s; } }
  .uri { font-size: 10px; word-break: break-all; padding: 8px; background: var(--cell); border: 1px solid var(--line2); border-radius: 2px; color: var(--soft); max-height: 90px; overflow: auto; user-select: all; }
  .err { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; color: #ff4d4d; border: 1px solid #5a2020; background: #1f1010; border-radius: 2px; padding: 6px 8px; }
</style>
