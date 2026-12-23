import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { IDEA_LIMIT, makeModule } from '../../packages/cvm/src/index.ts';

// ContextVM optional peers. The real adapter still constructs the request,
// enforces the cap and verifies the returned HTML against the supplied hash.
const service = { relayUrl: 'wss://relay.invalid', servicePubkey: 'a'.repeat(64) };
export const homedir = () => join(dirname(process.env.WUBL_CLI_TRACE), 'private-home');
export const EncryptionMode = { REQUIRED: 'required' };
export const z = { object: () => ({ passthrough: () => 'result' }) };
export class PrivateKeySigner {
  constructor(secret) {
    assert.ok(/^[a-f0-9]{64}$/.test(secret), 'Expected a fresh identity');
  }
}
export class NostrClientTransport {
  constructor(options) {
    assert.ok(options.signer instanceof PrivateKeySigner);
    assert.deepEqual(options.relayHandler, [service.relayUrl]);
    assert.equal(options.serverPubkey, service.servicePubkey);
    assert.equal(options.encryptionMode, 'required');
    assert.equal(options.logLevel, 'silent');
  }
}

let closed = 0;
let artifact;

export class Client {
  async connect(transport) {
    assert.ok(transport instanceof NostrClientTransport);
  }

  async request(message, schema, options) {
    assert.equal(message.method, 'tools/call');
    assert.equal(schema, 'result');
    const { name, arguments: args } = message.params;
    assert.equal(options.timeout, name === 'start_session' ? 540_000 : 30_000);
    switch (name) {
      case 'service_info': return { actionCeilingSat: 8 };
      case 'funded_admission':
        assert.equal(args.requestedCap, '12');
        return { status: 'accepted', admissionReference: 'local' };
      case 'start_session':
        assert.equal(args.admissionReference, 'local');
        assert.match(args.idea, /window\.napplet\.flow\.onOpened/);
        assert.match(args.idea, /generate a sine$/);
        return { status: 'completed', artifactId: 'made', sessionId: 'session' };
      case 'development_publication':
        assert.deepEqual(args, { action: 'preview', artifactId: 'made', sessionId: 'session' });
        return { files: [artifact] };
      default: throw Error('Unexpected request ' + name);
    }
  }

  async close() { closed++; }
}

function preview(path) {
  const bytes = readFileSync(path);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { path: '/index.html', url: 'data:text/html;base64,' + bytes.toString('base64'), sha256 };
}

// Exercise the command's public caller/fetch interface. An incomplete result
// must never create a partially trusted file, even when a session completed.
async function checkFailures(cli, invoke, file) {
  const service = { actionCeilingSat: 8 };
  const allowed = { status: 'accepted', admissionReference: 'local' };
  const built = { status: 'completed', artifactId: 'made', sessionId: 'session' };
  const legacy = { preview: { files: [file] } };
  const missing = async () => ({ ok: false, status: 410 });
  const altered = async () => new Response('different bytes');
  for (const [responses, reason, fetch = missing] of [
    [[{}], /no spend cap/],
    [[service, { status: 'capacity_unavailable' }], /busy/],
    [[service, { status: 'denied', code: 402 }], /fund the account/],
    [[service, allowed, { status: null }], /generation failed/],
    [[service, allowed, { status: 'failed', code: 'TIMEOUT' }], /TIMEOUT/],
    [[service, allowed, built, { preview: {} }], /no index.html/],
    [[service, allowed, built, legacy], /HTTP 410/],
    [[service, allowed, built, legacy], /does not match/, altered],
  ]) {
    const caller = async () => responses.shift() ?? assert.fail('Unexpected retry');
    const request = { idea: 'untrusted', role: 'effect', caller, fetch };
    await assert.rejects(invoke(() => cli.make(request), []), reason);
    assert.equal(responses.length, 0);
    assert.equal(existsSync('devices/untrusted'), false);
  }
}

export async function checkGeneration(cli, command, fixtures, invoke) {
  const options = { idea: 'a sine', role: 'instrument' };
  await assert.rejects(makeModule(async () => ({ available: false }), options), /not accepting work/);
  const failed = async () => { throw Error('fixture transport disconnected'); };
  await assert.rejects(invoke(() => cli.make({ ...options, caller: failed }), []), /transport disconnected/);
  const idea = ['make', 'generate a sine'];
  assert.match((await command(['make', ' ', '--print'], 1)).err, /describe the module/);
  assert.match((await command(['make', 'a'.repeat(IDEA_LIMIT), '--print'], 1)).err, /room for/);
  const previewOnly = await command([...idea, '--effect', '--print']);
  assert.match(previewOnly.out, /THE EFFECT TO BUILD/);
  assert.match(previewOnly.out, /"required":\["flow"\]/);
  assert.match((await command(idea, 1)).err, /which CVM/);
  writeFileSync('offline.json', JSON.stringify(service));
  const args = [...idea, '--cvm', resolve('offline.json'), '--key-file', resolve('tmp/client.key'), '--max', '12'];
  process.env.WUBL_CLI_RESPONSE = 'missing-peer';
  assert.match((await command(args, 1)).err, /is not installed/);
  delete process.env.WUBL_CLI_RESPONSE;
  const path = join('devices', 'generate-a-sine');
  const key = statSync('tmp/client.key');
  if (process.platform !== 'win32') assert.equal(key.mode & 0o777, 0o600);
  assert.equal(existsSync(path), false);
  const source = join(fixtures, 'flow.html');
  artifact = preview(source);
  await checkFailures(cli, invoke, artifact);
  mkdirSync(path);
  const root = process.cwd();
  process.chdir(path);
  try {
    const ready = await command([...args, '--out', '.']);
    assert.match(ready.out, /verified by the CVM/);
    assert.match(ready.out, /wubl deploy \. --dry-run/);
  } finally {
    process.chdir(root);
  }
  const pkg = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
  assert.equal(pkg.wubl.title, 'sine');
  assert.equal(pkg.wubl.generated.sha256, artifact.sha256);
  assert.match(readFileSync(join(path, 'IDEA.md'), 'utf8'), /generate a sine/);
  assert.match((await command(args, 1)).err, /already has a module/);
  assert.equal(statSync('tmp/client.key').mtimeMs, key.mtimeMs);
  const under = [...idea, '--cvm', 'offline.json', '--max', '1', '--id', 'below'];
  assert.match((await command(under, 1)).err, /below this CVM/);
  assert.ok(existsSync(join(homedir(), '.config/wubl/cvm-client.key')));
  assert.equal(existsSync('devices/below'), false);
  writeFileSync('bad-greeting.html', '<script>window.napplet?.flow?.onOpened(h=>h.signal({type:"fault"}))</script>');
  artifact = preview('bad-greeting.html');
  assert.match((await command([...args, '--id', 'broken'], 1)).out, /ask the CVM for a revision/);
  assert.equal(JSON.parse(readFileSync('devices/broken/package.json', 'utf8')).wubl.title, 'broken');
  assert.equal(closed, 3);
  await command(['deploy', path, '--dry-run', '--relay', service.relayUrl, '--server', 'https://blob.invalid']);
  assert.deepEqual(readFileSync(join(path, '.napplet/publish/index.html')), readFileSync(source));
}
