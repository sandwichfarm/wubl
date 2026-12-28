import { afterEach, expect, it, vi } from 'vitest';
import { nip19 } from 'nostr-tools';
import fixtures from '../../../rust/verification/tests/publications.json';
import { sha256Hex } from '../src/device-registration.ts';
import { prepareLegacy } from '../src/legacy-mount.ts';
import { attestPublication } from '../src/legacy-publication.ts';
import { mountLegacyFrame } from '../src/legacy-supervision.ts';
import { verifyDevice } from '../src/resolve.ts';

vi.mock('../src/legacy-supervision.ts', () => ({ mountLegacyFrame: vi.fn() }));
afterEach(() => vi.clearAllMocks());

const aggregate = fixtures.find(f => f.files.length > 1)!;

function original({ event, files, expected }: typeof aggregate) {
  const blobs = new Map(files.map(file => [file.sha256, new Uint8Array(file.bytes)]));
  const address = nip19.neventEncode({ id: event.id });
  const pin = { eventId: event.id, hash: expected.hash, protocol: 'napplet', projection: 'iframe' } as const;
  const copy = { event, blobs };
  return { copy, address, pin, verify: () => verifyDevice(address, copy, pin) };
}

async function launch(fixture: typeof aggregate) {
  const verified = await original(fixture).verify();
  if (verified.protocol !== 'napplet') throw new Error('Expected the signed historical selector');
  const controller = new AbortController();
  const events = { signal: controller.signal, send: vi.fn(), report: vi.fn(), revoked: vi.fn() };
  const container = Object.create(null) as HTMLElement;
  const { legacyProof, eventId, dTag, title, hash, html: source, protocol } = verified;
  const options = { legacyProof, eventId, dTag, title, hash, protocol };
  return { controller, verified, request: { source, hash, container, options, events } };
}

it.each(fixtures)('retains the original signed bytes and authenticates the decoded index page for $expected.title', async fixture => {
  const { request, verified } = await launch(fixture);
  expect(verified).toMatchObject(fixture.expected);
  expect(verified.blobs).toEqual(original(fixture).copy.blobs);
  expect(verified.legacyProof).toBeDefined();
  const { source: html, container, events } = request;
  const digest = await sha256Hex(html);
  if (fixture.files.length > 1 || fixture.expected.dTag === 'BOM' || html === '�') expect(digest).not.toBe(request.hash);
  await prepareLegacy(request);
  expect(mountLegacyFrame).toHaveBeenCalledExactlyOnceWith({
    html, hash: digest, title: fixture.expected.title, timeoutMs: undefined, container,
    interactive: false, signal: events.signal, onRevoked: events.revoked,
  });
  const reopened = await original(fixture).verify();
  expect(reopened).toMatchObject(fixture.expected);
  expect(reopened.legacyProof).not.toBe(verified.legacyProof);
});

it('rejects original-byte and saved-pin substitutions before an aggregate may reach a frame', async () => {
  const { address, copy, pin, verify } = original(aggregate);
  await expect(verifyDevice(address, copy, { ...pin, hash: pin.eventId })).rejects.toThrow(/saved pin/);
  const tampered = { ...copy.event, content: 'replacement' };
  await expect(verifyDevice(address, { ...copy, event: tampered }, pin)).rejects.toThrow(/signature/);
  for (const bytes of copy.blobs.values()) {
    const first = bytes[0];
    if (first === undefined) throw new Error('Expected a non-empty signed file');
    bytes[0] = first ^ 1;
    await expect(verify()).rejects.toThrow(/hash/);
    bytes[0] = first;
  }
  expect(mountLegacyFrame).not.toHaveBeenCalled();
});

it('requires the exact issued proof, signed record and HTML at every historical publication mount', async () => {
  const { request, controller, verified } = await launch(aggregate);
  const { options } = request;
  for (const substitution of [
    { legacyProof: {} }, { legacyProof: undefined }, { eventId: options.hash }, { dTag: '' },
  ]) {
    const changed = { ...request, options: { ...options, ...substitution } };
    await expect(prepareLegacy(changed)).rejects.toThrow(/differs/);
  }
  await expect(prepareLegacy({ ...request, options: structuredClone(options) })).rejects.toThrow(/differs/);
  await expect(prepareLegacy({ ...request, source: request.source + ' ' })).rejects.toThrow(/differs/);
  await expect(prepareLegacy({ ...request, hash: options.eventId })).rejects.toThrow(/differs/);
  const html = '<title>stale helper</title>';
  expect(() => attestPublication({ ...verified, html }, verified.event, verified.blobs)).toThrow(/signed HTML/);
  const missing = new Map(verified.blobs);
  missing.delete(aggregate.files[1]!.sha256);
  expect(() => attestPublication(verified, verified.event, missing)).toThrow(/missing/);
  controller.abort();
  await expect(prepareLegacy(request)).rejects.toMatchObject({ name: 'AbortError' });
  expect(mountLegacyFrame).not.toHaveBeenCalled();
});

it('passes the supplied digest through to the independent verifier for historical local documents', async () => {
  const { request } = await launch(aggregate);
  const hash = 'a'.repeat(64);
  await prepareLegacy({ ...request, hash, options: { title: 'Local', hash } });
  expect(mountLegacyFrame).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ hash, interactive: false }));
});
