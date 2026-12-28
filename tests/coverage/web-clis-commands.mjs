import assert from 'node:assert/strict';
import { spawn as spawnNode, spawnSync as spawnNodeSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// The package driver launches real children. Only its napplet and npx imports
// resolve here. No host PATH, signer or network client participates.
function fixture(name, args) {
  assert.ok(['offline-napplet', 'napplet', 'deno', 'npx'].includes(name));
  return [import.meta.filename, name, ...args];
}

export function spawn(name, args, options) {
  return spawnNode(process.execPath, fixture(name, args), options);
}

export function spawnSync(name, args, options) {
  if (name === 'missing-napplet') return spawnNodeSync(join(process.cwd(), 'absent'), args, options);
  return spawnNodeSync(process.execPath, fixture(name, args), options);
}

function webManifest(scenario, dryRun) {
  const kind = scenario === 'wrong-kind' ? 35128 : 35129;
  const tags = [['T', 'napplet'], ['d', 'fixture'], ['t', 'music']];
  if (scenario !== 'untagged') tags.push(['t', 'wubl']);
  const template = { kind, tags };
  const signedEvent = { kind, tags, id: 'event-fixture' };
  const manifest = { item: { target: 'fixture', kind }, artifactHash: 'fixture-hash' };
  if (scenario === 'signed-mismatch') return { ...manifest, template, signedEvent: { ...signedEvent, kind: 35128 } };
  if (scenario === 'template-mismatch') return { ...manifest, signedEvent, template: { kind: 35128, tags } };
  if (scenario === 'missing-topic') return { ...manifest, signedEvent, template: { kind, tags: tags.slice(0, -1) } };
  if (scenario === 'duplicate-selector') tags.push(['T', 'napplet']);
  if (scenario === 'flow-selector') tags[0] = ['T', 'flow'];
  if (scenario === 'malformed-selector') tags[0] = ['T', 'napplet', 'extra'];
  return dryRun ? { ...manifest, template } : { ...manifest, signedEvent };
}

function respond([name, ...args]) {
  const scenario = process.env.WUBL_CLI_RESPONSE;
  if (args.includes('--version')) {
    if (name !== 'offline-napplet') return 1;
    console.log('napplet ' + (scenario === 'old' ? '0.1.0' : '0.17.1'));
    return 0;
  }
  appendFileSync(process.env.WUBL_CLI_TRACE, JSON.stringify([name, ...args]) + '\n');
  // An interrupted tool closes without an exit code. This fixture child
  // signals only itself. Both command wrappers must return a failure.
  if (scenario === 'interrupted') process.kill(process.pid, 'SIGTERM');
  if (name === 'npx') return scenario === 'installer-error' ? 3 : 0;
  if (args.includes('offline-ping')) {
    assert.equal(process.env.CI, '');
    return 0;
  }
  if (scenario === 'bad-report') {
    console.error('fixture failed to build the manifest');
    return 4;
  }
  if (scenario === 'noise') {
    console.log('diagnostics instead of JSON');
    return 0;
  }
  if (scenario === 'no-manifests') {
    console.log(JSON.stringify({ dryRun: true }));
    return 2;
  }
  const dryRun = args.includes('--dry-run');
  const manifests = scenario === 'incomplete' ? [{}] : [webManifest(scenario, dryRun)];
  console.log(JSON.stringify({ dryRun, manifests }));
  return scenario === 'rejected' ? 6 : 0;
}

if (import.meta.main) process.exitCode = respond(process.argv.slice(2));

function history() {
  const file = process.env.WUBL_CLI_TRACE;
  const lines = readFileSync(file, 'utf8').trim();
  writeFileSync(file, '');
  return lines ? lines.split('\n').map(row => JSON.parse(row)) : [];
}

export async function checkSkills(cli, command) {
  const ci = process.env.CI;
  try {
    delete process.env.CI;
    assert.equal((await cli.runNapplet(['offline-ping'], { inherit: true })).code, 0);
  } finally {
    if (ci !== undefined) process.env.CI = ci;
  }
  assert.deepEqual(history(), [['offline-napplet', 'offline-ping']]);
  assert.match((await command(['skills'])).out, /napplet-icon/);
  await command(['skills', 'add', '--dry-run']);
  assert.deepEqual(history(), []);
  await command(['skills', 'add', '-g']);
  assert.deepEqual(history(), cli.SKILL_COMMANDS(true).map(args => ['npx', '-y', ...args]));
  process.env.WUBL_CLI_RESPONSE = 'installer-error';
  await command(['skills', 'add'], 3);
  assert.equal(history().length, 1, 'Installation must stop after the first failure');
  process.env.WUBL_CLI_RESPONSE = 'interrupted';
  await command(['skills', 'add'], 1);
  assert.equal((await cli.runNapplet(['offline-interrupt'])).code, 1);
  assert.equal(history().length, 2);
  delete process.env.WUBL_CLI_RESPONSE;
}

export async function checkPublishing(command, dir) {
  const endpoints = ['--relay', 'wss://relay.invalid', '--server', 'https://blob.invalid'];
  const start = ['deploy', dir];
  assert.match((await command([...start, '--dry-run'], 1)).err, /--relay/);
  const planned = await command([...start, '--dry-run', ...endpoints, '--', '--no-cache']);
  assert.match(planned.out, /DRY RUN/);
  const staged = join(dir, '.napplet/publish/index.html');
  assert.deepEqual(readFileSync(staged), readFileSync(join(dir, 'dist/device.html')));
  assert.match(readFileSync(join(dir, '.napplet/config.yaml'), 'utf8'), /- wubl-effect/);
  const [dry] = history();
  assert.deepEqual(dry.slice(-6), ['--dry-run', ...endpoints, '--no-cache']);
  const sent = await command(start);
  assert.match(sent.out, /event-fixture/);
  assert.match(sent.out, /PUBLISHED/);
  const [preflight, publication] = history();
  assert.deepEqual(preflight, [...publication, '--dry-run']);
  assert.ok(!publication.includes('--dry-run'));
  const json = await command([...start, '--dry-run', '--json']);
  const report = JSON.parse(json.out);
  assert.ok(report.dryRun);
  assert.equal(report.manifests[0].template.kind, 35129);
  assert.deepEqual(report.manifests[0].template.tags.filter(([key]) => key === 'T'), [['T', 'napplet']]);
  history();
  await refusedDeployments(command, start);
}

async function refusedDeployments(command, start) {
  const invalid = [
    'untagged', 'wrong-kind', 'signed-mismatch', 'template-mismatch', 'missing-topic',
    'duplicate-selector', 'malformed-selector', 'flow-selector',
  ];
  for (const [scenario, code, message] of [
    ...invalid.map(name => [name, 1, /refusing to publish/]),
    ['noise', 1, /diagnostics instead of JSON/],
    ['bad-report', 4, /dry-run failed/],
  ]) {
    process.env.WUBL_CLI_RESPONSE = scenario;
    assert.match((await command(start, code)).err, message);
    const calls = history();
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes('--dry-run'), 'A failed preflight must block publishing');
  }
  const dry = [...start, '--dry-run'];
  assert.match((await command(dry, 4)).err, /fixture failed/);
  process.env.WUBL_CLI_RESPONSE = 'noise';
  assert.match((await command(dry, 1)).err, /diagnostics instead of JSON/);
  process.env.WUBL_CLI_RESPONSE = 'incomplete';
  assert.match((await command(dry, 1)).out, /manifest without #wubl: root/);
  process.env.WUBL_CLI_RESPONSE = 'no-manifests';
  assert.match((await command(dry, 2)).out, /napplet exited 2/);
  process.env.WUBL_CLI_RESPONSE = 'untagged';
  assert.match((await command(dry, 1)).out, /manifest without #wubl/);
  await command([...dry, '--json'], 1);
  process.env.WUBL_CLI_RESPONSE = 'rejected';
  assert.match((await command(dry, 6)).out, /napplet exited 6/);
  delete process.env.WUBL_CLI_RESPONSE;
  history();
}
