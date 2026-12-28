import { readFileSync } from 'node:fs';
import { main } from '@wubl/cli';
import { verifyDevice } from '@wubl/host/resolve';
import { hash, moduleProtocol, parseEvent } from '@wubl/nostr';
import { finalizeEvent, generateSecretKey, nip19, type EventTemplate } from 'nostr-tools';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.restoreAllMocks());

async function cli(args: string[]) {
  const out = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    const code = await main([...args, '--json']);
    expect(code, err.mock.calls.flat().join(' ')).toBe(0);
    return JSON.parse(out.mock.calls.at(-1)![0]);
  } finally {
    out.mockRestore();
    err.mockRestore();
  }
}

it('keeps NAP-FLOW historical even though the document and its hello both say flow', async () => {
  const file = 'tests/tooling/fixtures/flow.html';
  const report = await cli(['check', file, '--no-upstream', '--budget', '25']);
  expect(report).toMatchObject({ ok: true, protocol: 'napplet', module: { transport: 'flow' } });
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(await main(['check', '--flow', file, '--json'])).toBe(1);
  expect(error.mock.calls.flat().join(' ')).toMatch(/FLOW document/);
  error.mockClear();
  expect(await main(['check', 'flow-guests/dist/fx-saturate.wasm', '--json'])).toBe(1);
  expect(error.mock.calls.flat().join(' ')).toMatch(/requires FLOW/);
}, 60_000);

it.each([
  { file: 'tests/tooling/fixtures/gain.html', projection: 'iframe' },
  { file: 'flow-guests/dist/fx-saturate.wasm', projection: 'wasm' },
] as const)('checks, signs offline and verifies the CLI $projection declaration', async ({ file, projection }) => {
  const bytes = new Uint8Array(readFileSync(file));
  const digest = hash(bytes);
  const checked = await cli(['check', file, '--flow', '--budget', '25']);
  expect(checked).toMatchObject({ ok: true, protocol: 'flow', artifact: { sha256: digest } });
  const plan = await cli(['deploy', file, '--flow', '--dry-run', '--server', 'https://blob.invalid', '--relay', 'wss://relay.invalid']);
  expect(plan.dryRun).toBe(true);
  const template: EventTemplate = plan.manifests[0].template;
  const key = generateSecretKey();
  const event = finalizeEvent(structuredClone(template), key);
  expect(moduleProtocol(event)).toBe('flow');
  expect(parseEvent(event).data).toMatchObject({ protocol: 'flow', projection, hashes: [digest] });
  const blobs = new Map([[digest, bytes]]);
  const pin = { protocol: 'flow', projection, hash: digest, eventId: event.id } as const;
  const address = nip19.neventEncode({ id: event.id });
  await expect(verifyDevice(address, { event, blobs }, pin)).resolves.toMatchObject(pin);
  if (projection === 'iframe') {
    const tags = template.tags.filter(([name]) => name !== 'T');
    const old = finalizeEvent({ ...template, tags }, key);
    expect(moduleProtocol(old)).toBe('napplet');
    const previous = nip19.neventEncode({ id: old.id });
    await expect(verifyDevice(previous, { event: old, blobs })).resolves.toMatchObject({ protocol: 'napplet' });
    await expect(verifyDevice(previous, { event: old, blobs }, pin)).rejects.toThrow(/saved pin/);
  }
  const other = projection === 'iframe' ? ['flow', 'wasm/1'] : ['T', 'flow'];
  const mixed = finalizeEvent({ ...template, tags: [...template.tags, other] }, key);
  expect(() => moduleProtocol(mixed)).toThrow();
  expect(() => parseEvent(mixed)).toThrow();
  await expect(verifyDevice(nip19.neventEncode({ id: mixed.id }), { event: mixed, blobs })).rejects.toThrow();
}, 60_000);
