import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finalizeEvent, generateSecretKey, type EventTemplate } from 'nostr-tools/pure';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deployFlow } from '../src/flow-deploy.ts';
import { deploy } from '../src/deploy.ts';

const mocks = vi.hoisted(() => ({ inspect: vi.fn(), publish: vi.fn(), destroy: vi.fn(), upstream: vi.fn() }));
vi.mock('../src/napplet.ts', () => ({ runNapplet: mocks.upstream }));
vi.mock('@wubl/conformance', () => ({ runWubl: mocks.inspect }));
vi.mock('nostr-tools/pool', () => ({
  SimplePool: class {
    publish = mocks.publish;
    destroy = mocks.destroy;
  },
}));

const html = readFileSync(join(import.meta.dirname, '../../../tests/tooling/fixtures/gain.html'), 'utf8');
const digest = createHash('sha256').update(html).digest('hex');
const servers = ['https://b.example'];
const relays = ['wss://r.example'];
const secret = generateSecretKey();
const request = vi.fn();
let dir: string;
const options = () => ({ dryRun: true, file: join(dir, 'module.html'), relays, servers });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wubl-deploy-flow-'));
  writeFileSync(options().file, html);
  mocks.inspect.mockResolvedValue({ hello: { name: 'Gain', role: 'effect' }, checks: [] });
  mocks.publish.mockReturnValue([Promise.resolve('ok')]);
  vi.stubGlobal('fetch', request);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

it.each([
  { selector: [], valid: true },
  { selector: [['T', 'napplet']], valid: true },
  { selector: [['T', 'flow']], valid: false },
  { selector: [['T', 'napplet'], ['T', 'napplet']], valid: false },
  { selector: [['T', 'napplet', 'extra']], valid: false },
  { selector: [['flow', 'wasm/1']], valid: false },
  { selector: [['T', 'napplet'], ['flow', 'wasm/1']], valid: false },
])('checks both historical drafts and signed selector $selector before publication', async ({ selector, valid }) => {
  mkdirSync(join(dir, 'dist'));
  writeFileSync(join(dir, 'dist/device.html'), html);
  writeFileSync(join(dir, 'package.json'), '{}');
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const clean = { kind: 35129, tags: [['t', 'wubl']] };
  const candidate = { ...clean, tags: [...clean.tags, ...selector] };
  for (const [template, signedEvent] of [[candidate, clean], [clean, candidate]]) {
    mocks.upstream.mockClear().mockResolvedValue({ code: 0, stdout: JSON.stringify({ manifests: [{ template, signedEvent }] }) });
    expect(await deploy({ dir, servers, relays, passthrough: [], dryRun: false, json: true })).toBe(valid ? 0 : 1);
    expect(mocks.upstream).toHaveBeenCalledTimes(valid ? 2 : 1);
    expect(mocks.upstream.mock.calls[0]![0]).toContain('--dry-run');
  }
  expect(request).not.toHaveBeenCalled();
});

function signed(template: EventTemplate, extras = {}) {
  const path = join(dir, 'event.json');
  writeFileSync(path, JSON.stringify({ ...finalizeEvent(structuredClone(template), secret), ...extras }));
  return path;
}

it('prepares an independent named Web coordinate, reviews a signature and publishes only canonical event fields', async () => {
  const report = await deployFlow(options());
  expect(mocks.inspect).toHaveBeenCalledWith(html, { protocol: 'flow' });
  const { item, template, artifactHash } = report.manifests[0]!;
  expect(item).toEqual({ kind: 35129, target: 'flow-inline-gain-' + digest.slice(0, 16) });
  expect(artifactHash).toBe(digest);
  expect(template.tags).toEqual([
    ['d', item.target], ['T', 'flow'], ['server', servers[0]], ['x', digest],
    ['title', 'Inline gain'], ['t', 'wubl'], ['t', 'wubl-effect'],
  ]);
  const args = { ...options(), signed: signed(template, { unrelated: 'discard' }) };
  const reviewed = await deployFlow(args);
  expect(reviewed.manifests[0]!.signedEvent?.kind).toBe(35129);
  expect(request).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(new Response(html));
  await deployFlow({ ...args, dryRun: false });
  expect(request).toHaveBeenCalledWith(servers[0] + '/' + digest, expect.objectContaining({ redirect: 'error' }));
  expect(mocks.publish).toHaveBeenCalledWith(relays, expect.objectContaining(template), expect.any(Object));
  expect(mocks.publish.mock.calls[0]![1]).not.toHaveProperty('unrelated');
  expect(mocks.destroy).toHaveBeenCalledTimes(1);
});

it('prepares a Wasm file event without a Web selector or address', async () => {
  const file = join(dir, 'module.wasm');
  const bytes = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
  writeFileSync(file, bytes);
  const x = createHash('sha256').update(bytes).digest('hex');
  const report = await deployFlow({ ...options(), file });
  expect(mocks.inspect).toHaveBeenCalledWith(Buffer.from(bytes), { protocol: 'flow' });
  const { template } = report.manifests[0]!;
  expect(template.kind).toBe(1063);
  expect(template.tags).toEqual([
    ['flow', 'wasm/1'], ['m', 'application/wasm'], ['url', servers[0] + '/' + x], ['x', x], ['title', 'Gain'],
    ['t', 'wubl'], ['t', 'wubl-effect'],
  ]);
  expect(template.tags.some(tag => ['T', 'd'].includes(tag[0]!))).toBe(false);
  await expect(deployFlow({ ...options(), file, servers: [...servers, 'https://other.example'] })).rejects.toThrow(/one --server/);
});

it('refuses signed protocol, topic, coordinate, content or byte changes before any network call', async () => {
  const { template } = (await deployFlow(options())).manifests[0]!;
  const args = { ...options(), dryRun: false };
  for (const tag of ['T', 't', 'd', 'x']) {
    const tags = template.tags.filter(entry => entry[0] !== tag);
    await expect(deployFlow({ ...args, signed: signed({ ...template, tags }) })).rejects.toThrow(/does not match/);
  }
  for (const delta of [{ kind: 1063 }, { content: '' }, { created_at: -1 },
    { tags: [...template.tags, ['T', 'flow']] }, { tags: [...template.tags].reverse() }]) {
    await expect(deployFlow({ ...args, signed: signed({ ...template, ...delta }) })).rejects.toThrow(/does not match/);
  }
  await expect(deployFlow({ ...args, signed: signed(template, { sig: '0'.repeat(128) }) })).rejects.toThrow(/invalid signature/);
  await expect(deployFlow({ ...args, signed: signed(template, { sig: null }) })).rejects.toThrow(/Expected a signed event/);
  expect(request).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
});

it('checks staged data and closes the pool even when a relay rejects the signed event', async () => {
  const { template } = (await deployFlow(options())).manifests[0]!;
  const args = { ...options(), dryRun: false, signed: signed(template) };
  request.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(deployFlow(args)).rejects.toThrow(/Stage the artifact/);
  request.mockResolvedValueOnce(new Response(html + 'x'));
  await expect(deployFlow(args)).rejects.toThrow(/exceeds/);
  request.mockResolvedValueOnce(new Response('wrong file'));
  await expect(deployFlow(args)).rejects.toThrow(/digest mismatch/);
  expect(mocks.publish).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(new Response(html));
  mocks.publish.mockImplementationOnce(() => [Promise.reject(new Error('refused'))]);
  await expect(deployFlow(args)).rejects.toThrow(/refused/);
  expect(mocks.destroy).toHaveBeenCalledTimes(1);
});

it('refuses unsafe destinations, missing signatures, executable documents and failing guests', async () => {
  const args = options();
  await expect(deployFlow({ ...args, dryRun: false })).rejects.toThrow(/--signed/);
  await expect(deployFlow({ ...args, relays: [] })).rejects.toThrow(/--relay/);
  await expect(deployFlow({ ...args, servers: ['http://b.example'] })).rejects.toThrow(/endpoint/);
  await expect(deployFlow({ ...args, relays: ['wss://user@r.example'] })).rejects.toThrow(/endpoint/);
  await expect(deployFlow({ ...args, file: 'module.js' })).rejects.toThrow(/\.html/);
  mocks.inspect.mockResolvedValueOnce({ hello: {}, checks: [{ name: 'invalid block', ok: false, severity: 'error' }] });
  await expect(deployFlow(args)).rejects.toThrow(/invalid block/);
  writeFileSync(args.file, '<script>window.flow.define({})</script>');
  await expect(deployFlow(args)).rejects.toThrow();
  expect(mocks.inspect).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
});
