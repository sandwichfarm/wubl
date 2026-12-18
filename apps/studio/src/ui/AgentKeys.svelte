<script lang="ts">
  import type { Store } from '../state.svelte.ts';
  import { agentPanel } from '../agent/state.svelte.ts';
  import type { LockAfter } from '../agent/vault.ts';

  let { store }: { store: Store } = $props();
  const a = $derived(agentPanel(store));
  let p1 = $state('');
  let p2 = $state('');
  let withPasskey = $state(false);
  let lockAfter = $state<LockAfter>('tab');
  let mode = $state<'' | 'passkey' | 'change' | 'reset'>('');
  let old = $state('');
  let next = $state('');
  let done = $state('');
  const stop = (e: KeyboardEvent) => e.stopPropagation();
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  /** What this computer's keystore is called. */
  const KEYSTORE = /Mac/i.test(navigator.platform) ? 'the macOS Keychain' : /Win/i.test(navigator.platform) ? 'Windows data protection (DPAPI)' : 'the Secret Service keyring';
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const LOCKS: [LockAfter, string][] = [['tab', 'TAB CLOSES'], ['15m', '15 MIN'], ['1h', '1 H']];

  /** A rough strength: length and character classes, 0..1. */
  const strength = $derived.by(() => {
    const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((r) => r.test(p1)).length;
    return Math.min(1, (p1.length / 20) * 0.75 + classes * 0.0625);
  });
  const mismatch = $derived(!!p2 && p1 !== p2);
  const canSetup = $derived(p1.length >= 8 && p1 === p2 && !a.vaultBusy);

  async function setup() { if (await a.setup(p1, lockAfter, withPasskey)) { p1 = ''; p2 = ''; } }
  async function run(fn: () => Promise<boolean>, msg: string) { done = ''; if (await fn()) { done = msg; mode = ''; old = ''; next = ''; } }
</script>

<div class="page">
  {#if a.view === 'setup'}
    <div class="sec" data-vault-setup>
      <div class="h2">Protect your API keys</div>
      {#if a.migrated}<div class="warn">Found <b>{a.migrated} key{a.migrated === 1 ? '' : 's'}</b> saved before connections. {a.migrated === 1 ? 'It is' : 'They are'} now {a.migrated === 1 ? 'a connection' : 'connections'}: set a passphrase to encrypt {a.migrated === 1 ? 'it' : 'them'}. The plain copy is deleted.</div>{/if}
      <p class="note">One passphrase encrypts every connection's key. You type it once per session.</p>
      <label class="kv"><span>PASSPHRASE</span><input type="password" data-pass1 autocomplete="new-password" bind:value={p1} onkeydown={stop} /></label>
      <label class="kv"><span>AGAIN</span><input type="password" data-pass2 autocomplete="new-password" bind:value={p2} onkeydown={(e) => { stop(e); if (e.key === 'Enter' && canSetup) void setup(); }} /></label>
      <div class="meter"><i style:width={`${Math.round(strength * 100)}%`} style:background={strength < 0.4 ? 'var(--pink)' : strength < 0.7 ? 'var(--yellow)' : 'var(--green)'}></i></div>
      {#if mismatch}<p class="bad">The two don’t match.</p>{:else if p1 && p1.length < 8}<p class="bad">At least 8 characters.</p>{/if}
      {#if a.passkeyAvailable}
        <div class="kv"><span>PASSKEY</span><span class="seg"><button class:on={!withPasskey} onclick={() => (withPasskey = false)}>OFF</button><button class:on={withPasskey} data-with-passkey onclick={() => (withPasskey = true)}>ALSO UNLOCK WITH PASSKEY</button></span></div>
      {/if}
      <div class="kv"><span>LOCK AFTER</span><span class="seg">{#each LOCKS as [v, l] (v)}<button class:on={lockAfter === v} onclick={() => (lockAfter = v)}>{l}</button>{/each}</span></div>
      <div class="kv"><span></span><button class="btn hot" data-encrypt disabled={!canSetup} onclick={setup}>{a.vaultBusy ? 'ENCRYPTING…' : 'ENCRYPT KEYS'}</button></div>
      {#if a.vaultError}<p class="bad">{a.vaultError}</p>{/if}
      <p class="note">Without a passphrase the keys stay readable in this {a.desktop ? 'app' : 'browser'}'s storage. <button class="lnk" data-skip onclick={() => a.skip()}>SKIP</button></p>
      <p class="note">If you forget the passphrase, only the keys are lost: connections, models and conversations stay.</p>
    </div>
  {:else}
    <div class="ptop"><button class="bk" aria-label="Back" onclick={() => (a.view = 'connections')}>←</button>KEYS</div>
    {#if a.vaultOpening}
    <div class="sec"><p class="note">Opening your keys…</p></div>
    {:else if a.vaultMode === 'keystore'}
    <div class="sec" data-vault-keystore>
      {#if a.moved}
        <div class="warn g" data-moved><b>Your keys moved into this computer's keystore.</b>
          {#if a.moved.passphrase}Everything your passphrase protected is now sealed by {KEYSTORE}. The passphrase is no longer needed and is not kept.{/if}
          {#if a.moved.plain}{plural(a.moved.plain, 'key')} that {a.moved.plain === 1 ? 'was' : 'were'} stored unencrypted {a.moved.plain === 1 ? 'is' : 'are'} now sealed too.{/if}
          <button class="lnk" onclick={() => (a.moved = null)}>OK</button></div>
      {/if}
      {#if a.vaultState === 'unlocked'}
        <div class="warn g"><b>Sealed by this computer's keystore.</b> {plural(a.sealedCount, 'secret')}. Nothing to type: wubl opens them when it starts.</div>
      {:else}
        <div class="warn p" data-keystore-unavailable><b>Your keys can't be opened.</b> {cap(a.vaultUnavailable ?? 'this computer’s keystore gave no key')}. If your keyring is locked, unlock it and restart wubl. If the key is gone for good, reset: you paste your keys again.</div>
      {/if}
      <p class="note"><b>One place for every secret:</b> API keys, the ChatGPT sign-in, sound provider keys and a nostr key kept on this computer.</p>
      <p class="note"><b>Each secret</b> is sealed with AES-256-GCM under one 256-bit vault key, bound to what it belongs to.</p>
      <p class="note"><b>The vault key</b> is sealed by {KEYSTORE} and kept in a file only you can read. Only wubl on this computer, signed in as you, can unseal it.</p>
      <p class="note"><b>No passphrase:</b> there is nothing to remember, type or lose. Without a system keystore wubl asks for one passphrase instead, for all of the same secrets.</p>
      <p class="note"><b>In memory:</b> secrets are read just before each request. They never go into projects, exports, history, conversations or tool results.</p>
      <p class="note"><b>Not covered:</b> other software running as you that can ask the keystore, and a copy of this computer's profile on another machine (the key does not travel).</p>
      <div class="acts">
        <button class="btn danger" data-reset onclick={() => (mode = mode === 'reset' ? '' : 'reset')}>RESET KEYS</button>
      </div>
      {#if mode === 'reset'}
        <div class="warn p"><b>Reset keys?</b> Deletes every sealed secret: API keys, sign-ins and a nostr key kept on this computer. Connections, models and conversations stay; you paste the keys again.
          <span class="acts end"><button class="btn" onclick={() => (mode = '')}>CANCEL</button><button class="btn danger" data-reset-yes onclick={() => { a.reset(); mode = ''; a.view = 'connections'; }}>RESET KEYS</button></span></div>
      {/if}
    </div>
    {:else}
    <div class="sec" data-vault-keys>
      {#if a.vaultMoving}<div class="warn" data-moving>This computer has a system keystore. Unlock once more and your keys move there: wubl never asks for the passphrase again.</div>{/if}
      {#if a.vaultState === 'off'}
        <div class="warn">Keys are stored unencrypted. <button class="btn" onclick={() => (a.view = 'setup')}>PROTECT KEYS</button></div>
      {:else}
        <div class="warn" class:g={a.vaultState === 'unlocked'}><b>Encrypted · {a.vaultState === 'unlocked' ? 'unlocked for this session' : 'locked'}.</b> {a.sealedCount} secrets{a.passkeys ? `, ${a.passkeys} passkey${a.passkeys === 1 ? '' : 's'}` : ''}.</div>
        {#if a.vaultState === 'unlocked'}<div class="kv"><span>LOCK</span><button class="btn" onclick={() => a.lock()}>LOCK NOW</button></div>{/if}
        <div class="kv"><span>LOCK AFTER</span><span class="seg">{#each LOCKS as [v, l] (v)}<button class:on={a.lockAfter === v} onclick={() => a.setLockAfter(v)}>{l}</button>{/each}</span></div>
      {/if}
      <p class="note"><b>Each key</b> is sealed with AES-256-GCM under a 256-bit vault key.</p>
      <p class="note"><b>The vault key</b> is unwrapped by your passphrase (Argon2id, 64 MiB) or a passkey (WebAuthn PRF → HKDF-SHA-256). Neither is stored.</p>
      <p class="note"><b>Quantum-resistant:</b> only symmetric 256-bit cryptography is involved (no RSA or elliptic curves), which keeps 128-bit strength against a quantum computer.</p>
      <p class="note"><b>Per session:</b> decrypted keys live in this tab's memory only, are read just before each request, and are wiped on lock or when the tab closes. They never go into projects, exports, history, conversations or tool results.</p>
      <p class="note"><b>Not covered:</b> code that runs in this page while it is unlocked (a malicious extension, say).</p>
      {#if a.vaultState !== 'off'}
        <div class="acts">
          {#if a.passkeyAvailable}<button class="btn" data-add-passkey onclick={() => (mode = mode === 'passkey' ? '' : 'passkey')}>ADD A PASSKEY</button>{/if}
          <button class="btn" onclick={() => (mode = mode === 'change' ? '' : 'change')}>CHANGE PASSPHRASE</button>
          <button class="btn danger" data-reset onclick={() => (mode = mode === 'reset' ? '' : 'reset')}>FORGOT: RESET KEYS</button>
        </div>
        {#if mode === 'passkey'}
          <label class="kv"><span>PASSPHRASE</span><input type="password" data-passkey-pass bind:value={old} onkeydown={stop} /></label>
          <div class="kv"><span class="note">Confirms it’s you; then the browser asks for the passkey.</span><button class="btn wh" data-passkey-go disabled={!old || a.vaultBusy} onclick={() => run(() => a.addPasskey(old), 'Passkey added.')}>ADD</button></div>
        {:else if mode === 'change'}
          <label class="kv"><span>CURRENT</span><input type="password" bind:value={old} onkeydown={stop} /></label>
          <label class="kv"><span>NEW</span><input type="password" bind:value={next} onkeydown={stop} /></label>
          <div class="kv"><span></span><button class="btn wh" disabled={!old || next.length < 8 || a.vaultBusy} onclick={() => run(() => a.changePassphrase(old, next), 'Passphrase changed.')}>CHANGE</button></div>
        {:else if mode === 'reset'}
          <div class="warn p"><b>Reset keys?</b> Deletes the encrypted keys, sign-ins and a nostr key kept on this computer. Connections, models and conversations stay; you paste the keys again.
            <span class="acts end"><button class="btn" onclick={() => (mode = '')}>CANCEL</button><button class="btn danger" data-reset-yes onclick={() => { a.reset(); mode = ''; a.view = 'connections'; }}>RESET KEYS</button></span></div>
        {/if}
        {#if a.vaultError}<p class="bad">{a.vaultError}</p>{/if}
        {#if done}<p class="okt">{done}</p>{/if}
      {/if}
    </div>
    {/if}
  {/if}
</div>

<style>
  .page { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; }
  .ptop { height: 30px; flex-shrink: 0; display: flex; align-items: center; gap: 8px; padding: 0 8px; border-bottom: 1px solid var(--line); font: 700 10px var(--mono); letter-spacing: 0.1em; }
  .bk { background: none; border: 0; color: var(--muted); font: 700 12px var(--mono); padding: 0 2px; }
  .sec { padding: 8px; display: flex; flex-direction: column; gap: 6px; }
  .h2 { font: 700 13px var(--sans); color: var(--text); }
  .kv { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 22px; }
  .kv > span:first-child { color: var(--muted); font-size: 10px; white-space: nowrap; }
  .kv > span.note { white-space: normal; }
  input { width: 160px; min-width: 0; height: 22px; background: var(--ground); border: 1px solid var(--line2); border-radius: 2px; color: var(--text); font: 600 10.5px var(--mono); padding: 0 6px; }
  input:focus-visible { outline: 2px solid var(--orange); }
  .meter { height: 6px; border-radius: 3px; background: #1C1C22; overflow: hidden; }
  .meter i { display: block; height: 100%; }
  .seg { display: flex; gap: 1px; flex-wrap: wrap; justify-content: flex-end; }
  .seg button { border: 0; border-radius: 2px; padding: 3px 5px; background: #1C1C22; color: var(--muted); font: 700 9px var(--mono); }
  .seg button.on { background: var(--text); color: var(--ground); }
  .btn { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 7px; border: 1px solid var(--line2); border-radius: 2px; background: var(--cell); font: 700 9.5px var(--mono); letter-spacing: 0.05em; color: var(--soft); white-space: nowrap; }
  .btn.hot { background: var(--orange); border-color: var(--orange); color: #000; }
  .btn.wh { background: var(--text); border-color: var(--text); color: var(--ground); }
  .btn.danger { border-color: color-mix(in srgb, var(--pink) 60%, transparent); color: var(--pink); background: none; }
  .btn:disabled { opacity: 0.45; cursor: default; }
  .warn { border: 1px solid color-mix(in srgb, var(--yellow) 50%, transparent); background: color-mix(in srgb, var(--yellow) 8%, transparent); border-radius: 3px; padding: 7px 8px; font-size: 10px; line-height: 1.45; color: var(--text); }
  .warn.g { border-color: color-mix(in srgb, var(--green) 45%, transparent); background: color-mix(in srgb, var(--green) 7%, transparent); }
  .warn.p { border-color: color-mix(in srgb, var(--pink) 55%, transparent); background: color-mix(in srgb, var(--pink) 8%, transparent); }
  .note { margin: 0; color: var(--muted); font-size: 9.5px; line-height: 1.45; }
  .note b { color: var(--soft); }
  .bad { margin: 0; color: var(--pink); font-size: 10px; }
  .okt { margin: 0; color: var(--green); font-size: 10px; }
  .lnk { background: none; border: 0; color: var(--text); font: 700 9.5px var(--mono); padding: 0; text-decoration: underline; }
  .acts { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 4px; }
  .acts.end { justify-content: flex-end; margin-top: 6px; }
</style>
