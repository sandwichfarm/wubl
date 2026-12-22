<script lang="ts">
  /** PROFILE's left column: who they are (kind 0, untrusted plain text), a few facts, and what you can do. */
  import type { Snippet } from 'svelte';
  import { account, openSignIn } from '../nostr/account.svelte.ts';
  import { openDiscover } from '../nostr/discover.svelte.ts';
  import { closeProfile, type PersonModel } from '../nostr/person.svelte.ts';
  import type { PersonView } from '../nostr/person-read.ts';
  import { copyText } from './clipboard.ts';
  import Avatar from './Avatar.svelte';

  let { model, own, view, children }: { model: PersonModel; own: boolean; view: PersonView | null; children: Snippet } = $props();

  let npub = $state('');
  let copied = $state(false);
  $effect(() => {
    const pk = model.pubkey;
    if (pk) void import('nostr-tools/nip19').then((n) => { if (model.pubkey === pk) npub = n.npubEncode(pk); });
  });
  const short = $derived(npub ? `${npub.slice(0, 10)}…${npub.slice(-4)}` : '…');
  const name = $derived(view?.profile.name ?? (model.pubkey ? model.pubkey.slice(0, 8) + '…' : ''));
  const p = $derived(view?.profile ?? {});
  const f = $derived(model.following);
  const canFollow = $derived(!own && !!account.pubkey && !account.readOnly && !account.locked);
  const noProfile = $derived(view && view.lists.done && !view.profile.name && !view.profile.about);

  async function copy() { copied = await copyText(npub); setTimeout(() => { copied = false; }, 1200); }
  function seeInDiscover() { closeProfile(); openDiscover(); }
</script>

<aside class="card" data-profile-card>
  <div class="who">
    <Avatar picture={p.picture} label={view?.profile.name ?? model.pubkey ?? '?'} size={72} />
    <div class="names">
      <b class:mono={!view?.profile.name} data-profile-name>{name}</b>
      {#if p.nip05}<span class="sub" title="Not verified here">{p.nip05}</span>{/if}
      {#if noProfile}<span class="sub">no profile on {view?.lists.answered} relays</span>{/if}
    </div>
  </div>
  {#if p.about}<p class="about" title={p.about} data-profile-about>{p.about}</p>{/if}

  <div class="facts">
    <div><span>NPUB</span><button class="link" onclick={() => void copy()} title="Copy" data-profile-copy-npub>{copied ? 'copied' : short + ' ⧉'}</button></div>
    {#if own}
      <div><span>SIGNS WITH</span><b>{account.methodLabel || '…'}</b></div>
      <div><span>BLOSSOM</span><b>{account.servers.length} servers</b></div>
    {:else if view?.followed !== null && view?.followed !== undefined}
      <div data-profile-followed={view.followed}><span>YOU</span><b class:green={view.followed}>{view.followed ? 'follow them' : 'don’t follow them'}</b></div>
    {/if}
    <div><span>OUTBOX</span><b>{view ? `${view.writeRelays.length} relay${view.writeRelays.length === 1 ? '' : 's'}` : '…'}</b></div>
    <div><span>FOLLOWS</span><b>{view?.follows ?? (view?.lists.done ? 'none found' : '…')}</b></div>
    {#if p.website}<div><span>WEBSITE</span><a href={p.website} target="_blank" rel="noopener noreferrer">{p.website.replace(/^https:\/\//, '')}</a></div>{/if}
    {#if p.lud16}<div><span>LIGHTNING</span><b>{p.lud16}</b></div>{/if}
  </div>

  <div class="acts">
    {#if canFollow}
      {@const on = !!view?.followed}
      <button class="pri" class:on disabled={f.busy || !view} onclick={() => void model.follow(!on)} data-profile-follow={on ? 'unfollow' : 'follow'}>
        {f.busy ? 'SIGNING…' : on ? 'UNFOLLOW' : 'FOLLOW'}
      </button>
    {/if}
    {#if own}<button class="sec" onclick={openSignIn}>RELAYS &amp; SERVERS</button>
    {:else}<button class="sec" onclick={seeInDiscover}>DISCOVER</button>{/if}
  </div>
  {#if f.result}
    <p class="note" class:bad={!f.result.ok} role="status" data-profile-follow-result={f.result.ok ? 'ok' : 'bad'}>
      {f.result.text}
      {#if f.result.canCreate}<button class="link" onclick={() => void model.follow(true, true)} data-profile-follow-create>START A NEW LIST</button>{/if}
    </p>
  {/if}
  {@render children()}
</aside>

<style>
  .card { background: var(--panel); border-right: 1px solid var(--line); padding: 18px; display: flex; flex-direction: column; gap: 14px; overflow: auto; }
  .who { display: flex; gap: 14px; align-items: center; min-width: 0; }
  .names { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .names b { font-size: 24px; line-height: 1.1; overflow-wrap: anywhere; }
  .names b.mono { font: 700 16px var(--mono); }
  .sub { font: 11px var(--mono); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .about { margin: 0; font-size: 13px; line-height: 1.5; color: #c9c9d2; white-space: pre-line; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 5; line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden; }
  .facts { background: var(--card); border-radius: 3px; padding: 10px 12px; display: flex; flex-direction: column; gap: 7px; font-family: var(--mono); }
  .facts div { display: flex; justify-content: space-between; gap: 10px; font-size: 11px; min-width: 0; }
  .facts span { color: var(--muted); white-space: nowrap; }
  .facts b, .facts a { text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
  .facts b.green { color: var(--green); }
  .acts { display: flex; gap: 6px; flex-wrap: wrap; }
  .pri, .sec { height: 32px; padding: 0 12px; border-radius: 3px; font: 800 11px var(--mono); cursor: pointer; }
  .pri { flex: 1; border: 0; background: var(--text); color: var(--ground); }
  .pri.on { background: none; border: 1px solid var(--line2); color: var(--text); }
  .sec { border: 1px solid var(--line2); background: none; color: var(--text); }
  .pri:disabled { opacity: 0.4; cursor: default; }
  .link { border: 0; padding: 0; background: none; color: var(--text); font: 11px var(--mono); cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
  .note { margin: -6px 0 0; font: 10px/1.5 var(--mono); color: var(--green); display: flex; gap: 8px; flex-wrap: wrap; }
  .note.bad { color: var(--pink); }
</style>
