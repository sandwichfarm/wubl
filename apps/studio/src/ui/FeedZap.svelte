<script lang="ts">
  /**
   * ⚡ for one card: pick an amount (or type one) and an optional note, then pay the invoice from any wallet: a QR
   * code, a `lightning:` link and COPY INVOICE. It turns PAID once the author's provider publishes a matching receipt.
   * Nothing is fetched until GET INVOICE; Esc or ✕ closes it and stops the wait.
   */
  import { onDestroy, onMount } from 'svelte';
  import type { FeedItem } from '../nostr/feed-items.ts';
  import type { FeedModel } from '../nostr/feed.svelte.ts';
  import type { ZapTicket } from '../nostr/feed-zaps.ts';
  import { copyText } from './clipboard.ts';
  import { short } from './feed-view.ts';
  import { countdown, customSats, DEFAULT_ZAP, invoiceExpiry, isInvoice, ZAP_AMOUNTS } from './zap-view.ts';

  let { model, item }: { model: FeedModel; item: FeedItem } = $props();

  type Step = { at: 'amount' } | { at: 'invoice'; ticket: ZapTicket; sats: number; qr: string; expires: number } | { at: 'paid'; sats: number };
  let step = $state<Step>({ at: 'amount' });
  let chosen = $state<number>(DEFAULT_ZAP);
  let custom = $state('');
  let note = $state('');
  let asking = $state(false);
  let error = $state('');
  let copied = $state('');
  let now = $state(Date.now());
  let box: HTMLDivElement;
  /** Where focus goes back on close: the ⚡ button, else the window holding the dialog. */
  let back: HTMLElement | null = null;
  let host: HTMLElement | null = null;
  let waiting: AbortController | null = null;
  let closed = false;
  const tick = setInterval(() => { now = Date.now(); if (step.at === 'invoice' && now >= step.expires) expire(); }, 1000);

  const typed = $derived(custom.trim() ? customSats(custom) : null);
  const sats = $derived(custom.trim() ? typed : chosen);

  async function ask(e: Event) {
    e.preventDefault();
    if (!sats || asking) return;
    asking = true;
    error = '';
    // GET INVOICE disables itself and the form goes: keep focus (Esc, studio keys) in the dialog.
    box.focus();
    const r = await model.zapInvoice(item, sats, note);
    asking = false;
    if (closed) return;
    if (!r.ok) { error = r.text; return; }
    if (!isInvoice(r.invoice)) { error = 'the wallet service sent something that is not an invoice'; return; }
    const ticket: ZapTicket = { invoice: r.invoice, nostrPubkey: r.nostrPubkey, requestId: r.requestId };
    const qr = await (await import('../nostr/qr.ts')).qrSvg(`lightning:${r.invoice.toUpperCase()}`).catch(() => '');
    if (closed) return;
    step = { at: 'invoice', ticket, sats: r.sats, qr, expires: invoiceExpiry(r.invoice, Date.now()) };
    watch(ticket, r.sats);
  }
  function watch(ticket: ZapTicket, paid: number) {
    waiting?.abort();
    const stop = waiting = new AbortController();
    void model.watchZap(item, ticket, () => { if (!stop.signal.aborted) step = { at: 'paid', sats: paid }; stop.abort(); }, stop.signal)
      .catch((e: unknown) => { if (!stop.signal.aborted) error = e instanceof Error ? e.message : String(e); });
  }
  function expire() {
    waiting?.abort();
    step = { at: 'amount' };
    error = 'the invoice expired · get a new one';
  }
  async function copy(invoice: string) {
    copied = await copyText(invoice) ? 'copied' : 'could not copy · select the invoice text';
  }
  function close() { model.zapping = null; }
  function onkey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }

  onMount(() => {
    const was = document.activeElement;
    host = box.parentElement?.closest<HTMLElement>('[tabindex="-1"]') ?? null;
    back = was instanceof HTMLElement && was !== document.body ? was : host;
  });
  // Each step replaces what had focus: keep it in the dialog.
  $effect(() => { void step.at; box.focus(); });
  onDestroy(() => {
    closed = true;
    clearInterval(tick);
    waiting?.abort();
    // Focus back in the window, so Esc closes it next and studio keys stay out.
    (back?.isConnected ? back : host)?.focus();
  });
</script>

<div class="scrim" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) close(); }}>
  <div class="dialog" role="dialog" aria-modal="true" aria-label={`Zap ${item.author}`} tabindex="-1" bind:this={box} onkeydown={onkey} data-feed-zap-dialog={item.key} data-step={step.at}>
    <header class="head">
      <span class="title">⚡ ZAP <b>{item.author}</b></span>
      <button class="x" aria-label="Close" onclick={close}>✕</button>
    </header>
    <p class="for">for {item.title}</p>

    {#if step.at === 'amount'}
      <form class="amount" onsubmit={ask}>
        <span class="lb">AMOUNT · SATS</span>
        <div class="amounts">
          {#each ZAP_AMOUNTS as n (n)}
            <button type="button" class="amt" class:on={!custom.trim() && chosen === n} aria-pressed={!custom.trim() && chosen === n}
              onclick={() => { chosen = n; custom = ''; }} data-feed-zap-amount={n}>{short(n)}</button>
          {/each}
        </div>
        <input class="field" class:bad={!!custom.trim() && !typed} bind:value={custom} inputmode="numeric" placeholder="custom sats" aria-label="Custom amount in sats" data-feed-zap-custom />
        <input class="field" bind:value={note} maxlength="280" placeholder="note (optional)" aria-label="Note" data-feed-zap-note />
        {#if !model.owner}<span class="hint" title="A key made for this zap signs its request, then is forgotten">signed out · the zap is anonymous</span>{/if}
        <button class="pri" disabled={!sats || asking} data-feed-zap-request>{asking ? 'ASKING…' : `GET INVOICE · ${sats ? short(sats) : '—'} SATS`}</button>
      </form>
    {:else if step.at === 'invoice'}
      {@const inv = step.ticket.invoice}
      <div class="invoice">
        {#if step.qr}<img class="qr" src={`data:image/svg+xml,${encodeURIComponent(step.qr)}`} alt="Invoice QR code" data-feed-zap-qr />{/if}
        <span class="lb">{short(step.sats)} SATS</span>
        <code class="inv" title={inv} data-feed-zap-invoice>{inv}</code>
        <div class="acts">
          <a class="pri" href={`lightning:${inv}`} target="_blank" rel="noopener noreferrer" data-feed-zap-link>OPEN IN WALLET</a>
          <button class="sec" onclick={() => void copy(inv)} data-feed-zap-copy>COPY INVOICE</button>
        </div>
        {#if copied}<span class="hint">{copied}</span>{/if}
        <span class="wait" data-feed-zap-waiting>waiting for the receipt · expires in {countdown(step.expires - now)}</span>
      </div>
    {:else}
      <p class="paid" data-feed-zap-paid={step.sats}>PAID · receipt seen</p>
      <span class="lb">{short(step.sats)} SATS TO {item.author}</span>
      <button class="sec" onclick={close}>DONE</button>
    {/if}
    {#if error}<p class="err" title={error} data-feed-zap-error>{error}</p>{/if}
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 41; background: rgba(10, 10, 12, 0.72); display: grid; place-items: center; }
  .dialog { width: 360px; box-sizing: border-box; display: flex; flex-direction: column; gap: 10px; padding: 16px; background: var(--panel); border: 1px solid var(--line2); border-radius: 3px; outline: none; }
  .head { display: flex; align-items: center; gap: 8px; }
  .title { flex: 1; min-width: 0; font: 800 12px var(--mono); letter-spacing: 0.06em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .title b { font: 700 14px var(--sans); letter-spacing: 0; }
  .x { background: none; border: 0; color: var(--muted); font-size: 14px; cursor: pointer; }
  .x:hover { color: var(--text); }
  .for { margin: -6px 0 0; font: 12px var(--sans); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .lb { font: 600 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .amount, .invoice { display: flex; flex-direction: column; gap: 8px; }
  .amounts { display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px; }
  .amt { height: 30px; border: 1px solid var(--line2); border-radius: 3px; background: none; color: var(--text); font: 700 11px var(--mono); cursor: pointer; }
  .amt.on { border-color: var(--yellow); color: var(--yellow); }
  .field { height: 28px; box-sizing: border-box; background: var(--ground); border: 1px solid var(--line2); border-radius: 3px; color: var(--text); font: 12px var(--mono); padding: 0 8px; }
  .field.bad { border-color: var(--pink); }
  .hint, .wait { font: 10px var(--mono); color: var(--muted); }
  .pri, .sec { height: 30px; display: grid; place-items: center; padding: 0 12px; border-radius: 3px; font: 800 11px var(--mono); cursor: pointer; text-decoration: none; }
  .pri { border: 0; background: var(--yellow); color: var(--ground); }
  .pri:disabled { opacity: 0.4; cursor: default; }
  .sec { border: 1px solid var(--line2); background: none; color: var(--text); }
  .qr { align-self: center; width: 220px; height: 220px; display: block; }
  .inv { font: 10px var(--mono); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; user-select: all; }
  .acts { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .paid { margin: 0; font: 800 14px var(--mono); letter-spacing: 0.06em; color: var(--green); }
  .err { margin: 0; font: 11px var(--mono); color: var(--pink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
