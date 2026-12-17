import { getEventHash } from 'applesauce-core/helpers';
import { facetsOf } from './metadata.ts';
import { validateUnsigned } from './parse.ts';
import type { Signing } from './signing.ts';
import { check, coordinate, copyUnsigned, itemKinds, kinds, nowSeconds, one, releaseId, values, verifyEnvelope,
  type NostrEvent, type UnsignedEvent } from './wire.ts';

const sampleTypes = Object.freeze(['one-shot', 'loop', 'sustained', 'recording'] as const);
type SampleType = typeof sampleTypes[number];
export type MigrationChange = 'release-id' | 'texture-category';
interface BasePlan {
  coordinate: string;
  original: NostrEvent;
}
export interface ReadyMigration extends BasePlan {
  status: 'ready';
  changes: readonly MigrationChange[];
  candidate: UnsignedEvent;
  sampleType?: SampleType;
}
export type MigrationPlan =
  | (BasePlan & { status: 'current' })
  | (BasePlan & { status: 'choice'; field: 'sampleType'; options: readonly SampleType[] })
  | ReadyMigration;
export type PendingMigration = Exclude<MigrationPlan, { status: 'current' }>;

function snapshot<T extends UnsignedEvent>(event: T): T {
  for (const t of event.tags) Object.freeze(t);
  Object.freeze(event.tags);
  return Object.freeze(event);
}

/**
 * Legacy events can fail the current parser, so verify their NIP-01 envelope first. Recognize
 * specific old shapes only. The new schema must accept every field before review is offered.
 */
function prepare(raw: unknown, pubkey: string, sampleType: SampleType | undefined, now: number): MigrationPlan {
  const original = snapshot(verifyEnvelope(raw, now));
  check(original.pubkey === pubkey, 'Cannot migrate another author’s event');
  check(itemKinds.includes(original.kind) && original.kind !== kinds.manifest && values(original, 't').includes('wubl'),
    'Expected a wubl item');
  one(original, 'd');
  const base = { original, coordinate: coordinate(original) };
  const labels = facetsOf(original);
  const changes: MigrationChange[] = [];
  const candidate = copyUnsigned(original);
  let choice = false;

  // Add narrowly scoped transformations here. Never infer an artist's musical intent or rewrite file identity.
  if (!labels.some(f => f.startsWith('rid:'))) {
    if (!values(original, 'L').includes('wubl')) candidate.tags.push(['L', 'wubl']);
    candidate.tags.push(['l', 'rid:' + releaseId(base.coordinate), 'wubl']);
    changes.push('release-id');
  }
  if (original.kind === kinds.sample && labels.includes('type:texture')) {
    check(labels.filter(l => l.startsWith('type:')).length === 1
      && !labels.some(l => l.startsWith('cat:') && l !== 'cat:texture'), 'Conflicting legacy sample facets');
    // Validate the rest of the item before offering a choice. Never expose the temporary subtype.
    choice = sampleType === undefined;
    check(choice || sampleTypes.includes(sampleType!), 'Invalid replacement sample type');
    const old = candidate.tags.find(t => t[0] === 'l' && t[1] === 'type:texture' && t[2] === 'wubl')!;
    old[1] = 'type:' + (sampleType ?? sampleTypes[0]);
    if (!labels.includes('cat:texture')) candidate.tags.push(['l', 'cat:texture', 'wubl']);
    changes.push('texture-category');
  }
  if (!changes.length) {
    validateUnsigned(candidate, now);
    return { ...base, status: 'current' };
  }

  candidate.created_at = Math.max(now, original.created_at + 1);
  candidate.tags = candidate.tags.filter(t => t[0] !== 'e' || t[3] !== 'prev');
  candidate.tags.push(['e', original.id, '', 'prev']);
  check(coordinate(candidate) === base.coordinate, 'Migration changed the coordinate');
  validateUnsigned(candidate, now);
  if (choice) return { ...base, status: 'choice', field: 'sampleType', options: sampleTypes };
  return Object.freeze({ ...base, status: 'ready', changes: Object.freeze(changes), sampleType, candidate: snapshot(candidate) });
}

/** A choice is never applied automatically. Call again with the selected subtype to get a new preview. */
export function planMigration(raw: unknown, pubkey: string, options: { sampleType?: SampleType } = {}): MigrationPlan {
  return prepare(raw, pubkey, options.sampleType, nowSeconds());
}

/**
 * Rebuild the proposed edit from signed bytes before requesting a signature. A supplied currentId
 * lookup must still find this exact version across review and signing. Publishing is a separate action.
 */
export async function signMigration(plan: ReadyMigration, signing: Signing,
  options: { currentId?: (coordinate: string) => string | undefined; signal?: AbortSignal } = {}) {
  const candidate = copyUnsigned(plan.candidate);
  const verified = prepare(plan.original, candidate.pubkey, plan.sampleType, candidate.created_at);
  check(verified.status === 'ready' && verified.coordinate === plan.coordinate &&
    getEventHash(verified.candidate) === getEventHash(candidate), 'Migration preview changed');
  const { currentId, signal } = options;
  return signing.sign(verified.candidate, {
    signal, migration: true,
    assertCurrent: () => check(!currentId || currentId(verified.coordinate) === verified.original.id,
      'Migration source is missing or superseded'),
  });
}
