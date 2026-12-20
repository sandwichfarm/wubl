<script lang="ts">
  /** The prompt PUBLISH shows before sending under a restrictive licence (all rights reserved, no derivatives, non-commercial). */
  import { untrack } from 'svelte';
  import { licenseOf } from '../licenses/catalogue.ts';
  import { enforcementNote } from '../licenses/rules.ts';

  let { license, onconfirm, oncancel }: { license: string; onconfirm: () => void; oncancel: () => void } = $props();
  const l = $derived(licenseOf(license));
  const note = $derived(enforcementNote(license));
  let go = $state<HTMLButtonElement>();
  $effect(() => { if (go) untrack(() => go!.focus()); });
  function onkey(e: KeyboardEvent) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); oncancel(); } }
</script>

<div class="veil" role="presentation" onpointerdown={oncancel}></div>
<div class="ask" role="alertdialog" aria-label="Licence enforcement" tabindex="-1" onkeydown={onkey} data-license-confirm={license}>
  <span class="lb">Before you publish</span>
  <p><b>{note.lead}</b> {note.text}</p>
  <p class="dim">Publishing under <b>{l.short}</b>{#if l.url} (<a href={l.url} target="_blank" rel="noopener noreferrer">official text ↗</a>){/if}.</p>
  <div class="two">
    <button class="go" bind:this={go} onclick={onconfirm} data-license-confirm-go>PUBLISH UNDER {l.short.toUpperCase()}</button>
    <button class="btn" onclick={oncancel} data-license-confirm-back>BACK</button>
  </div>
</div>

<style>
  .veil { position: absolute; inset: 0; z-index: 5; background: rgba(0, 0, 0, 0.55); }
  .ask { position: absolute; z-index: 6; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 420px; display: flex; flex-direction: column; gap: 10px;
    padding: 16px 18px; background: var(--card); border: 1px solid var(--line2); border-radius: 4px; outline: none; font-family: var(--mono); }
  .lb { font: 600 10px var(--mono); letter-spacing: 0.12em; color: var(--muted); text-transform: uppercase; }
  p { margin: 0; font: 13px/1.5 var(--sans); color: #c9c9d2; }
  p b { color: var(--text); }
  .dim { font-size: 12px; color: var(--muted); }
  a { color: var(--text); }
  .two { display: flex; gap: 8px; margin-top: 4px; }
  .go, .btn { border-radius: 3px; font: 800 10px var(--mono); cursor: pointer; padding: 0 12px; height: 32px; }
  .go { flex: 1; border: 0; background: var(--orange); color: var(--ground); }
  .btn { border: 1px solid var(--line2); background: none; color: var(--text); }
</style>
