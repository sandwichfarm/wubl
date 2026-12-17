<script lang="ts">
  /** A nostr author's kind 0 picture, round; initials when there is none or it fails to load. */
  import { initialsOf } from '../nostr/profile.ts';

  let { picture, label, size = 18 }: { picture?: string; label: string; size?: number } = $props();
  let failed = $state<string | null>(null);
  const show = $derived(!!picture && failed !== picture);
</script>

<span class="av" style:width={`${size}px`} style:height={`${size}px`} style:font-size={`${Math.max(7, Math.round(size * 0.42))}px`} aria-hidden="true" data-nostr-avatar={show ? 'picture' : 'initials'}>
  {#if show}<img src={picture} alt="" referrerpolicy="no-referrer" loading="lazy" decoding="async" onerror={() => (failed = picture ?? null)} />{:else}{initialsOf(label)}{/if}
</span>

<style>
  .av { flex-shrink: 0; border-radius: 50%; overflow: hidden; display: inline-flex; align-items: center; justify-content: center; background: #2A2A32; color: var(--text); font-family: var(--mono); font-weight: 800; vertical-align: middle; }
  img { width: 100%; height: 100%; object-fit: cover; display: block; }
</style>
