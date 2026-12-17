import { outcomeOf, type LedgerRecord } from './ledger.ts';
import type { QueueState } from './queue.ts';

export type ItemState = 'built-in' | 'draft' | 'queued' | 'needs-signature' | 'sending' | 'published' | 'modified'
  | 'partial' | 'failed' | 'from-others';

export const itemStates: readonly ItemState[] = ['built-in', 'draft', 'queued', 'needs-signature', 'sending',
  'published', 'modified', 'partial', 'failed', 'from-others'];

export interface Glyph {
  label: string;
  /** CSS custom property that colours the glyph and its label. */
  token: string;
  colour: string;
  /** Shape name for the StateGlyph component; shape tells states apart, colour confirms. */
  shape: 'square' | 'ring' | 'dashed-ring' | 'badge' | 'pie' | 'dot' | 'ringed-dot' | 'half' ;
  /** Character drawn inside the glyph, if any. */
  mark: string;
  means: string;
  next: string;
}

/** Matches the approved states legend (Main artboard). */
export const GLYPH: Readonly<Record<ItemState, Glyph>> = {
  'built-in': { label: 'BUILT-IN', token: '--muted', colour: '#9A9AA6', shape: 'square', mark: '',
    means: 'Ships with wubl. Songs name it by id; nothing to publish.', next: 'none' },
  draft: { label: 'DRAFT', token: '--text', colour: '#EDEDF0', shape: 'ring', mark: '',
    means: 'Made here and never published. Lives in this browser only.', next: 'REVIEW › PUBLISH' },
  queued: { label: 'QUEUED', token: '--blue', colour: '#3D7BFF', shape: 'dashed-ring', mark: '',
    means: 'In the publish queue, waiting its turn behind what it depends on.', next: 'automatic' },
  'needs-signature': { label: 'NEEDS SIGNATURE', token: '--orange', colour: '#FF6B1A', shape: 'badge', mark: '✎',
    means: 'Waiting for your signer. Nothing leaves until you approve.', next: 'SIGN · LATER' },
  sending: { label: 'SENDING', token: '--blue', colour: '#3D7BFF', shape: 'pie', mark: '',
    means: 'Uploading files or sending the event. The fill is progress.', next: 'automatic' },
  published: { label: 'PUBLISHED', token: '--green', colour: '#1FD18A', shape: 'dot', mark: '',
    means: 'The bytes here are the bytes on relays and servers.', next: 'none' },
  modified: { label: 'MODIFIED', token: '--orange', colour: '#FF6B1A', shape: 'ringed-dot', mark: '',
    means: 'Published, then changed here. The new version is not out yet.', next: 'PUBLISH UPDATE' },
  partial: { label: 'PARTIAL', token: '--yellow', colour: '#FFD21F', shape: 'half', mark: '',
    means: 'Out, but some relays or servers refused it. Still usable.', next: 'RETRY · IGNORE' },
  failed: { label: 'FAILED', token: '--pink', colour: '#FF3DA8', shape: 'badge', mark: '×',
    means: 'No relay took the event, or a file reached no server.', next: 'RETRY · DETAILS' },
  'from-others': { label: 'FROM OTHERS', token: '--blue', colour: '#7DA0FF', shape: 'badge', mark: '↓',
    means: 'Loaded from someone else’s address. Yours to use, theirs to publish.', next: 'none' },
};

/** The queue's view of one asset while a job holds it. */
export type JobPhase = 'queued' | 'needs-signature' | 'sending';

export interface StateInput {
  builtIn?: boolean;
  fromOthers?: boolean;
  /** sha256 of the asset's current canonical content. */
  localHash?: string;
  record?: LedgerRecord;
  /** Present while an active (not finished) job holds this asset. */
  job?: JobPhase;
}

export function stateOf({ builtIn, fromOthers, localHash, record, job }: StateInput): ItemState {
  if (builtIn) return 'built-in';
  if (fromOthers) return 'from-others';
  if (job) return job;
  if (!record) return 'draft';
  if (localHash !== undefined && localHash !== record.contentHash) return 'modified';
  return outcomeOf(record).outcome;
}

export interface Part { key: string; state: ItemState }
export interface Rollup {
  /** The project's glyph: the song's own state, except MODIFIED wins over PUBLISHED. */
  state: ItemState;
  counts: Record<ItemState, number>;
  /** Drafts and modified items, the song included when its own content changed: what PUBLISH would send. */
  toPublish: number;
}

/** `own` is the song's own state; `parts` are everything else in the project (not the song). */
export function rollup(own: ItemState, parts: readonly Part[]): Rollup {
  const counts = Object.fromEntries(itemStates.map(s => [s, 0])) as Record<ItemState, number>;
  for (const p of parts) counts[p.state]++;
  const toPublish = counts.draft + counts.modified + (own === 'draft' || own === 'modified' ? 1 : 0);
  const state = own === 'published' && toPublish > 0 ? 'modified' : own;
  return { state, counts, toPublish };
}

const done = new Set(['published', 'partial', 'failed', 'cancelled']);

/** The phase an asset shows while an unfinished job holds it (feed to `stateOf({ job })`). Type-only queue import keeps this module light. */
export function phaseOf(state: QueueState, assetKey: string): JobPhase | undefined {
  for (const job of state.jobs) {
    if (done.has(job.stage) || !job.entries.some(e => e.assetKey === assetKey)) continue;
    if (job.stage === 'needs-signature' || job.stage === 'signing') return 'needs-signature';
    if (job.stage === 'uploading' || job.stage === 'sending') return 'sending';
    return 'queued';
  }
  return undefined;
}
