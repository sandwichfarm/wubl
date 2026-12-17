import { describe, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { file } from '../src/files.ts';
import { item } from '../src/items.ts';
import { facetsOf } from '../src/metadata.ts';
import { planMigration, signMigration, type ReadyMigration } from '../src/migration.ts';
import { parseEvent } from '../src/parse.ts';
import { Settings } from '../src/settings.ts';
import { Signing, type Signer } from '../src/signing.ts';
import { coordinate, copyUnsigned, kinds, nowSeconds, releaseId, tags, unsigned, verifyEnvelope } from '../src/wire.ts';

const sk = generateSecretKey();
const pubkey = getPublicKey(sk);
const current = (at = nowSeconds() - 10) => item(pubkey, {
  type: 'sample', subtype: 'recording', d: 'pad', title: 'Pad', description: 'One long note',
  files: [file('original', { m: 'audio/wav', path: 'pad.wav' }, true)],
  links: [{ marker: 'prev', target: 'f'.repeat(64) }, { marker: 'source', target: 'e'.repeat(64) }],
}, at);

function legacy(at?: number) {
  const event = current(at);
  event.tags = event.tags.filter(t => t[0] !== 'L' && !t[1]?.startsWith('rid:'));
  event.tags.push(['newer-extension', 'untouched']);
  return event;
}

function fixture() {
  const settings = new Settings(pubkey);
  const review = vi.fn(() => ({ approved: true, skipNext: false }));
  const account = {
    getPublicKey: vi.fn(async () => pubkey),
    signEvent: vi.fn(async (template: Parameters<Signer['signEvent']>[0]) => finalizeEvent(template, sk)),
  };
  const flow = new Signing(settings, () => account, review);
  return { settings, flow, review, account };
}

function ready() {
  const e = finalizeEvent(legacy(), sk);
  const plan = planMigration(e, pubkey);
  if (plan.status !== 'ready') throw new Error('Expected migration');
  return plan;
}

describe('schema migration', () => {
  it('only proposes a reviewed replacement for a verified item owned by the active key', async () => {
    const original = finalizeEvent(legacy(nowSeconds()), sk);
    const before = JSON.stringify(original);
    const plan = planMigration(original, pubkey);
    expect(plan.status).toBe('ready');
    if (plan.status !== 'ready') return;
    expect(plan.coordinate).toBe(coordinate(original));
    expect(plan.changes).toEqual(['release-id']);
    expect(plan.candidate.created_at).toBeGreaterThan(original.created_at);
    expect(plan.candidate).not.toHaveProperty('id');
    expect(plan.candidate).not.toHaveProperty('sig');
    expect(plan.candidate.content).toBe(original.content);
    expect(tags(plan.candidate, 'file')).toEqual(tags(original, 'file'));
    expect(tags(plan.candidate, 'inline')).toEqual(tags(original, 'inline'));
    expect(tags(plan.candidate, 'newer-extension')).toEqual([['newer-extension', 'untouched']]);
    expect(facetsOf(plan.candidate)).toContain('rid:' + releaseId(plan.coordinate));
    expect(tags(plan.candidate, 'e')).toEqual([['e', 'e'.repeat(64), '', 'source'], ['e', original.id, '', 'prev']]);
    expect(JSON.stringify(original)).toBe(before);
    expect(() => plan.candidate.tags.push(['altered'])).toThrow();
    expect(() => { plan.original.tags[0]![1] = 'altered'; }).toThrow();
    const { flow, settings, review, account } = fixture();
    settings.setSkip(['sample'], true);
    expect(review).not.toHaveBeenCalled();
    const signed = await signMigration(plan, flow);
    expect(account.signEvent).toHaveBeenCalledTimes(1);
    expect(review).toHaveBeenCalledWith(expect.objectContaining({ type: 'migration', event: plan.candidate }), undefined);
    expect(parseEvent(signed).key).toBe(plan.coordinate);
    expect(planMigration(signed, pubkey).status).toBe('current');
    expect(verifyEnvelope(original).id).toBe(original.id);
    expect(JSON.stringify(original)).toBe(before);
  });

  it('asks the author to classify texture and preserves another namespace and any existing category', () => {
    for (const withCategory of [false, true]) {
      const e = legacy();
      e.tags.find(t => t[1] === 'type:recording')![1] = 'type:texture';
      e.tags.push(['l', 'type:texture', 'other']);
      if (withCategory) e.tags.push(['L', 'wubl'], ['l', 'cat:texture', 'wubl']);
      const raw = finalizeEvent(e, sk);
      const pending = planMigration(raw, pubkey);
      expect(pending).toMatchObject({ status: 'choice', field: 'sampleType', options: ['one-shot', 'loop', 'sustained', 'recording'] });
      expect(pending).not.toHaveProperty('candidate');
      const plan = planMigration(raw, pubkey, { sampleType: 'sustained' });
      if (plan.status !== 'ready') throw new Error('Expected migration');
      expect(plan.changes).toEqual(['release-id', 'texture-category']);
      expect(facetsOf(plan.candidate).filter(f => f === 'cat:texture')).toHaveLength(1);
      expect(facetsOf(plan.candidate)).toContain('type:sustained');
      expect(plan.candidate.tags).toContainEqual(['l', 'type:texture', 'other']);
      expect(facetsOf(plan.original)).toContain('type:texture');
    }
  });

  it('never migrates a counterfeit, another author, expired items, conflicting facets or incompatible payloads', () => {
    const valid = finalizeEvent(legacy(), sk);
    expect(() => planMigration({ ...valid, content: 'fake' }, pubkey)).toThrow(/signature/);
    expect(() => planMigration(valid, getPublicKey(generateSecretKey()))).toThrow(/another author/);
    expect(() => planMigration(finalizeEvent(unsigned(pubkey, kinds.profile, [], '{}'), sk), pubkey)).toThrow(/wubl item/);
    const expired = legacy();
    expired.tags.push(['expiration', String(nowSeconds() - 1)]);
    expect(() => planMigration(finalizeEvent(expired, sk), pubkey)).toThrow(/Expired/);
    const conflicting = legacy();
    conflicting.tags.push(['l', 'type:texture', 'wubl']);
    expect(() => planMigration(finalizeEvent(conflicting, sk), pubkey)).toThrow(/Conflicting/);
    const corrupt = legacy();
    corrupt.tags.find(t => t[0] === 'inline')![3] = 'tampered';
    expect(() => planMigration(finalizeEvent(corrupt, sk), pubkey)).toThrow(/inline/);
    const wrong = current();
    wrong.tags.find(t => t[1]?.startsWith('rid:'))![1] = 'rid:bad';
    expect(() => planMigration(finalizeEvent(wrong, sk), pubkey)).toThrow(/release id/);
  });

  it('rebuilds the proposed diff before review and checks the latest known version around each signer interaction', async () => {
    const { flow, review, account } = fixture();
    const plan = ready();
    const forged: ReadyMigration = { ...plan, candidate: { ...copyUnsigned(plan.candidate), content: 'other edit' } };
    await expect(signMigration(forged, flow)).rejects.toThrow(/preview/);
    let head: string | undefined;
    const currentId = (key: string) => key === plan.coordinate ? head : undefined;
    await expect(signMigration(plan, flow, { currentId })).rejects.toThrow(/superseded/);
    expect(review).not.toHaveBeenCalled();
    head = plan.original.id;
    review.mockImplementationOnce(() => { head = 'a'.repeat(64); return { approved: true, skipNext: true }; });
    await expect(signMigration(plan, flow, { currentId })).rejects.toThrow(/superseded/);
    expect(account.getPublicKey).not.toHaveBeenCalled();
    head = plan.original.id;
    account.signEvent.mockImplementationOnce(async input => {
      head = undefined;
      return finalizeEvent(input, sk);
    });
    await expect(signMigration(plan, flow, { currentId })).rejects.toThrow(/superseded/);
    head = plan.original.id;
    const signed = await signMigration(plan, flow, { currentId });
    expect(parseEvent(signed).key).toBe(plan.coordinate);
  });

  it('keeps publication explicit when migration review is declined', async () => {
    const { flow, review, account } = fixture();
    review.mockReturnValueOnce({ approved: false, skipNext: true });
    await expect(signMigration(ready(), flow)).rejects.toThrow(/declined/);
    expect(account.signEvent).not.toHaveBeenCalled();
  });
});
