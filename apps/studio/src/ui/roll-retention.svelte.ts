import type { Store } from '../state.svelte.ts';

/** Only a roll visited during playback in this instance of the pane can stay mounted.
 * Closing or maximising the pane replaces its editor subtree. */
export function rollRetention(current: () => Store) {
  const active = $derived(current().bottomView === 'roll');
  const pane = $derived.by(() => {
    const { open, max } = current().layout.bottom;
    if (!open || !current().playing) return;
    return max ? 'maximised' : 'split';
  });
  let visited = $state<typeof pane>();
  $effect(() => {
    if (active) visited = pane;
    else if (visited !== pane) visited = undefined;
  });
  return () => active || (pane !== undefined && visited === pane);
}
