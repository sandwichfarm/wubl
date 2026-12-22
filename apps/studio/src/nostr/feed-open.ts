/** What FEED's cards open on this device: DISCOVER's ADD for a row, and your own published song's project. */
import type { Store } from '../state.svelte.ts';
import type { SocialSession } from './social-client.ts';
import type { FeedItem } from './feed-items.ts';
import type { Outcome } from './open.ts';
import { library } from '../library.ts';
import { lastSongKey } from './ledger.ts';
import { publishing } from './publishing.svelte.ts';
import { openItem } from './open-item.ts';

/** The project on this device last published as this song coordinate. */
export async function localProjectOf(coordinate: string): Promise<string | null> {
  const ledger = publishing.ledger;
  return (await library.list('')).find((p) => ledger[lastSongKey(p.id, ledger)]?.coordinate === coordinate)?.id ?? null;
}

/** The label of DISCOVER's action for a row, or null when DISCOVER has none for it. */
export function actionLabel(item: Pick<FeedItem, 'type'>, track: string): string | null {
  return ({ modules: `ADD TO ${track}`, samples: 'ADD TO SAMPLES', clips: `ADD TO ${track}`, packs: 'ADD ALL TO SAMPLES' } as Partial<Record<string, string>>)[item.type] ?? null;
}

/** DISCOVER's ADD: a module loads by address onto the selected track; a sample, clip or pack is fetched, checked and added. */
export async function feedAction(store: Store, session: SocialSession, item: FeedItem, signal: AbortSignal, progress: (text: string) => void): Promise<Outcome> {
  if (item.type !== 'modules') return openItem(store, session, item, signal, progress);
  const target = await session.feedTarget(item.key);
  if (!target) return { ok: false, text: 'it is no longer listed' };
  if (!target.ok) return { ok: false, text: target.reason };
  const ok = await store.loadAddress(target.address);
  return { ok, text: `${store.load?.msg ?? (ok ? 'added' : 'could not load it')} · ${store.load?.sub ?? ''}` };
}
