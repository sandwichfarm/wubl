import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startPreview } from '../../apps/studio/test/preview.mjs';
import { runJourneys } from '../../scripts/studio-journeys.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const runner = 'scripts/studio-journeys.mjs';
function invoke(args) {
  return spawnSync(process.execPath, [runner, ...args], { encoding: 'utf8', cwd: root });
}

function list(...args) {
  const result = invoke(['--list', ...args]);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split('\n');
}

test('the CI shards cover the full local suite once, in order within each shard', () => {
  const commands = list();
  const local = commands.map(command =>
    command === 'node tests/e2e/acceptance.mjs' ? command + ' --skip-network' : command);
  assert.notDeepEqual(local, commands);
  assert.equal(new Set(commands).size, commands.length);
  assert.deepEqual(list('--skip-network'), local);
  for (const command of commands) {
    const [, script, area] = command.split(' ');
    assert.ok(existsSync(join(root, script)), command);
    if (script === 'tests/e2e/op1.mjs') assert.equal(area, 'test-results/op1');
    else if (area) assert.ok(existsSync(join(root, 'tests/coverage/studio', area + '.mjs')), command);
  }
  assert.ok(commands.includes('node tests/e2e/op1.mjs test-results/op1'));
  assert.ok(commands.includes('node tests/coverage/studio/check.mjs mixer'));
  for (let i = 1; i <= 4; i++) {
    assert.deepEqual(list('--skip-network', '--shard=' + i + '/4'),
      local.filter((_, n) => n % 4 === i - 1));
  }
  for (const journey of ['feed', 'profile', 'publish-audio']) {
    assert.ok(commands.includes('node tests/e2e/' + journey + '.mjs'));
  }
});

test('rejects invalid shards and never silently runs an empty job', () => {
  for (const args of [['--shard=1/0'], ['--shard=7/6'], ['--shard=0/1'], ['--shard=1/999'],
    ['--shard=1/1', '--shard=1/2'], ['--shard=oops'], ['--typo']]) {
    const result = invoke(['--list', ...args]);
    assert.equal(result.status, 1);
    assert.ok(result.stderr);
    assert.equal(result.stdout, '');
  }
  assert.match(invoke(['--help']).stdout, /--skip-network/);
});

test('records the first failure and keeps the remaining journeys running', t => {
  t.mock.method(console, 'log', () => undefined);
  const errors = t.mock.method(console, 'error', () => undefined);
  const calls = [];
  const statuses = [4, 0, 2];
  const code = runJourneys(['acceptance', 'feed', 'profile'], { 'skip-network': true }, (exe, args) => {
    assert.equal(exe, process.execPath);
    calls.push(args);
    return { status: statuses.shift() };
  });
  assert.equal(code, 4);
  assert.deepEqual(calls, [
    ['tests/e2e/acceptance.mjs', '--skip-network'], ['tests/e2e/feed.mjs'], ['tests/e2e/profile.mjs'],
  ]);
  assert.match(errors.mock.calls.at(-1).arguments[0], /2 of 3 journeys failed/);
});

test('stops on an interrupted or missing browser process', t => {
  t.mock.method(console, 'log', () => undefined);
  const invokeOne = result => runJourneys(['agent'], {}, () => result);
  assert.throws(() => invokeOne({ signal: 'SIGTERM' }), /agent ended on SIGTERM/);
  const failed = new Error('unable to launch');
  assert.throws(() => invokeOne({ error: failed }), failed);
  assert.equal(invokeOne({ status: 0 }), 0);
});

test('a journey owns its exact preview port and releases it for the next build', async t => {
  const root = mkdtempSync(join(tmpdir(), 'wubl-preview-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const busy = createServer().listen(0, '127.0.0.1');
  await once(busy, 'listening');
  const { port } = busy.address();
  for (const dir of ['dist', 'test-build']) {
    mkdirSync(join(root, dir));
    writeFileSync(join(root, dir, 'index.html'), dir);
  }
  try {
    await assert.rejects(startPreview({ root, port }), new RegExp(`Port ${port} is already in use`));
  } finally { await busy[Symbol.asyncDispose](); }
  for (const outDir of [undefined, 'test-build']) {
    const server = await startPreview({ root, port: String(port), outDir });
    try {
      const page = await fetch(`http://127.0.0.1:${port}/`);
      assert.equal(await page.text(), outDir ?? 'dist');
    } finally { await server.close(); }
  }
});

test('a bad port cannot silently select a different build', () => {
  for (const port of ['invalid', 0, -1, 1.5, 65536]) {
    assert.throws(() => startPreview({ port }), /fixed TCP port/);
  }
});
