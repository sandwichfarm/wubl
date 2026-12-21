<script lang="ts">
  /**
   * The LICENCE row of PROJECT INFO: the song's licence (or the default from SETTINGS › SHARING, marked as such),
   * limited by the song it was opened from (licenses/rules.ts), with one short line saying why.
   */
  import type { ProjectMeta } from '@wubl/engine';
  import { account } from '../nostr/account.svelte.ts';
  import { settings, settingsRev } from '../settings/live.svelte.ts';
  import { originRule } from '../licenses/rules.ts';
  import LicensePicker from './LicensePicker.svelte';

  let { meta, onchange }: { meta: ProjectMeta | undefined; onchange: (license: string) => void } = $props();

  const fallback = $derived.by(() => { void settingsRev.n; return String(settings.get('sharing.default_license')); });
  const value = $derived(meta?.license ?? fallback);
  const rule = $derived(originRule(meta?.origin, account.pubkey ?? undefined));
</script>

<div class="row" data-song-license={value}>
  <span class="k">LICENCE</span>
  <div class="v">
    <LicensePicker inline {value} allowed={rule.allowed} locked={rule.lockedTo ? `${rule.note}: set by the song this came from` : undefined} onchange={(id) => { if (id !== meta?.license) onchange(id); }} />
    {#if !meta?.license}<span class="tag" title="From SETTINGS › SHARING. Choosing one here keeps it with this song.">DEFAULT</span>{/if}
    {#if rule.note}<span class="note" title={rule.blocked ?? ''} data-song-license-rule><span class="tag">FROM</span>{rule.note}</span>{/if}
  </div>
</div>

<style>
  .row { display: flex; gap: 8px; align-items: flex-start; padding: 3px 0; }
  .k { font: 600 9px var(--mono); letter-spacing: 0.1em; color: var(--muted); width: 72px; flex-shrink: 0; padding-top: 7px; }
  .v { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .tag { font: 700 8px var(--mono); letter-spacing: 0.1em; color: var(--orange); }
  .note { flex-basis: 100%; font: 10px var(--mono); color: var(--muted); display: flex; gap: 6px; align-items: baseline; }
</style>
