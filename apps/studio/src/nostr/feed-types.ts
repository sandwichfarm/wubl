/** FEED's item types and their toggle labels, without the parsers: the window imports this, the worker adds kinds. */
export type FeedType = 'songs' | 'mixes' | 'releases' | 'stems' | 'modules' | 'presets' | 'samples' | 'clips' | 'packs' | 'comments';

export const FEED_LABELS: readonly { id: FeedType; label: string }[] = [
  { id: 'songs', label: 'SONGS' }, { id: 'mixes', label: 'MIXES' }, { id: 'releases', label: 'RELEASES' }, { id: 'stems', label: 'STEMS' },
  { id: 'modules', label: 'MODULES' }, { id: 'presets', label: 'PRESETS' }, { id: 'samples', label: 'SAMPLES' }, { id: 'clips', label: 'CLIPS' },
  { id: 'packs', label: 'PACKS' }, { id: 'comments', label: 'COMMENTS' },
];
