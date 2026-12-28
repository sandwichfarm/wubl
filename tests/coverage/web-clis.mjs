// node tests/coverage/web-clis.mjs. Use a disposable workspace and offline
// substitutes for the external installer, publisher and ContextVM service.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, {
  appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { mock } from 'node:test';
import { chromium } from 'playwright';
import { upstreamCli } from '../../packages/conformance/src/index.ts';
import { setColor } from '../../packages/sdk/src/term.ts';
import { checkSkills, checkPublishing } from './web-clis-commands.mjs';
import { checkGeneration } from './web-clis-cvm.mjs';
import { checkPageApi } from './web-clis-page.mjs';

const root = resolve(import.meta.dirname, '../..');
const fixtures = join(root, 'tests/tooling/fixtures');
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'wubl CLI ')));
const workspace = join(scratch, 'studio');
const template = 'skills/build-device/template';
const original = process.cwd();
const settings = ['WUBL_CVM', 'WUBL_NAPPLET', 'WUBL_CLI_RESPONSE', 'WUBL_CLI_TRACE', 'PATH', 'FORCE_COLOR'];
const env = new Map(settings.map(key => [key, process.env[key]]));
let privateHomeBound = false;

function isolatedDependencies() {
  process.env.WUBL_CLI_TRACE = join(scratch, 'trace.jsonl');
  process.env.WUBL_NAPPLET = 'offline-napplet';
  // The driver sets NO_COLOR for its children. A CI-provided FORCE_COLOR
  // would otherwise add a Node warning to the mock publisher's stderr.
  delete process.env.FORCE_COLOR;
  // Fail closed even if an external command stops going through the shim.
  process.env.PATH = join(scratch, 'empty-bin');
  delete process.env.WUBL_CVM;
  writeFileSync(process.env.WUBL_CLI_TRACE, '');
  return registerHooks({
    resolve(name, context, next) {
      const owner = context.parentURL ?? '';
      if (name === 'node:os' && owner.endsWith('/packages/cli/src/make.ts')) {
        privateHomeBound = true;
        return { shortCircuit: true, url: new URL('./web-clis-cvm.mjs', import.meta.url).href };
      }
      if (name === 'node:child_process' && /\/packages\/cli\/src\/(napplet|skills)\.ts$/.test(owner)) {
        return { shortCircuit: true, url: new URL('./web-clis-commands.mjs', import.meta.url).href };
      }
      if (owner.endsWith('/packages/cvm/src/connect.ts') && (name.startsWith('@contextvm/') || name === 'zod')) {
        if (process.env.WUBL_CLI_RESPONSE === 'missing-peer') throw Error('Optional peer unavailable');
        return { shortCircuit: true, url: new URL('./web-clis-cvm.mjs', import.meta.url).href };
      }
      return next(name, context);
    },
  });
}

async function invoke(main, args, expected = 0) {
  const { log, error } = console;
  const stdout = [], stderr = [];
  console.log = (...parts) => stdout.push(parts.join(' '));
  console.error = (...parts) => stderr.push(parts.join(' '));
  try {
    const status = await main(args);
    const out = stdout.join('\n'), err = stderr.join('\n');
    assert.equal(status, expected, JSON.stringify({ args, status, expected, out, err }));
    return { out, err };
  } finally {
    Object.assign(console, { log, error });
  }
}

function bin(file, args, expected, environment = process.env) {
  const result = spawnSync(process.execPath, [join(root, 'packages', file), ...args], {
    encoding: 'utf8', env: environment,
  });
  assert.equal(result.status, expected, result.stderr);
  return result;
}

async function unavailableMetadata(command) {
  const { HELP } = await import('../../packages/cli/src/main.ts?offline-metadata');
  const read = fs.readFileSync;
  const dependency = join(dirname(upstreamCli()), '../package.json');
  const method = mock.method(fs, 'readFileSync', (file, ...args) => {
    if (file === join(root, 'packages/cli/package.json') || file === dependency) throw Error('Package metadata unavailable');
    return read(file, ...args);
  });
  syncBuiltinESMExports();
  try {
    assert.match(HELP(), /vunknown/);
    assert.match((await command(['doctor'], 1)).out, /missing: pnpm install/);
  } finally {
    method.mock.restore();
    syncBuiltinESMExports();
  }
}

async function unavailableBrowser(command) {
  const exists = fs.existsSync;
  const path = chromium.executablePath();
  const method = mock.method(fs, 'existsSync', file => file !== path && exists(file));
  syncBuiltinESMExports();
  try {
    assert.match((await command(['doctor'], 1)).out, /missing: npx playwright install chromium/);
  } finally {
    method.mock.restore();
    syncBuiltinESMExports();
  }
}

async function checkCommands(cli, command) {
  const { atLeast } = await import('../../packages/cli/src/napplet.ts');
  assert.ok(atLeast('1', '1.0.0'));
  assert.ok(atLeast('1.0.1', '1'));
  assert.ok(!atLeast('1', '1.0.1'));
  const version = JSON.parse(readFileSync(join(root, 'packages/cli/package.json'), 'utf8')).version;
  const terminal = { ...process.env };
  delete terminal.FORCE_COLOR;
  delete terminal.NO_COLOR;
  const help = bin('cli/bin/wubl.mjs', ['--help'], 0, terminal).stdout;
  assert.ok(help.includes('v' + version));
  assert.ok(!help.includes('\x1b['));
  const colors = bin('cli/bin/wubl.mjs', ['--help'], 0, { ...terminal, FORCE_COLOR: '1' }).stdout;
  assert.ok(colors.includes('\x1b['));
  process.env.WUBL_CLI_RESPONSE = 'old';
  await unavailableMetadata(command);
  assert.equal(cli.resolveNapplet(), null);
  await assert.rejects(cli.runNapplet([]), /napplet CLI .* is needed/);
  delete process.env.WUBL_NAPPLET;
  assert.match((await command(['about'])).out, /not found/);
  process.env.WUBL_NAPPLET = 'missing-napplet';
  assert.match((await command(['--version'])).out, /not found/);
  process.env.WUBL_NAPPLET = 'offline-napplet';
  delete process.env.WUBL_CLI_RESPONSE;
  assert.equal(cli.resolveNapplet().command, 'offline-napplet');
  setColor(true);
  assert.ok(cli.HELP().includes('\x1b['));
  const about = await command(['about', '--no-color']);
  assert.match(about.out, /NAP-FLOW/);
  assert.match(about.out, /studio grants only flow/i);
  assert.match(about.out, /window\.napplet\.flow/);
  assert.match(about.out, /window\.flow HTML and Wasm/);
  assert.match(about.out, /@wubl\/shim · pinned FLOW/);
  assert.doesNotMatch(about.out, /NAP-INC|\{inc,|@napplet\/nap\/\{?flow/);
  assert.ok(!about.out.includes('\x1b['));
  assert.match((await command(['doctor'])).out, /headless, for wubl check/);
  await unavailableBrowser(command);
  for (const name of ['new', 'make', 'build', 'check', 'deploy', 'skills']) {
    const { out } = await command([name, '--help']);
    assert.match(out, new RegExp(name, 'i'));
    if (name === 'check' || name === 'skills') assert.match(out, /NAP-FLOW/);
    if (name === 'check' || name === 'deploy') assert.match(out, /--flow/);
  }
  assert.match((await command(['unknown', '--help'])).out, /Make instruments/);
  assert.match((await command(['unknown'], 2)).err, /unknown command/);
  assert.match((await command(['new'], 1)).err, /name it/);
  assert.match((await command(['new', 'sine'], 1)).err, /inside the wubl repo/);
  assert.match((await command(['build'], 1)).err, /no module here/);
  assert.match((await command(['check'], 2)).err, /no module at/);
  assert.match((await command(['deploy'], 1)).err, /no module at/);
  assert.match((await command(['make'], 1)).err, /describe it/);
  assert.match((await command(['make', '...', '--max', '1'], 1)).err, /which CVM/);
  await checkSkills(cli, command);
}

async function checkTemplate(cli, command) {
  mkdirSync(join(workspace, 'devices'), { recursive: true });
  writeFileSync(join(workspace, 'pnpm-workspace.yaml'), 'packages: ["devices/*"]\n');
  cpSync(join(root, template), join(workspace, template), {
    recursive: true, filter: path => !path.includes('node_modules'),
  });
  const deps = join(workspace, 'node_modules/@wubl');
  mkdirSync(deps, { recursive: true });
  symlinkSync(join(root, 'packages/device'), join(deps, 'device'), 'junction');
  process.chdir(workspace);
  assert.match((await command(['doctor'])).out, /wubl repo.*studio/);
  writeFileSync('package.json', '{}');
  assert.equal(cli.readMeta(workspace, 'fallback').title, 'fallback');
  assert.deepEqual(cli.manifestTags({}), []);
  assert.deepEqual(cli.withWublTopic(undefined, 'effect'), ['wubl', 'wubl-effect']);
  assert.match((await command(['new', '1-bad'], 1)).err, /lowercase/);
  await command(['new', 'bad-plugin']);
  writeFileSync('devices/bad-plugin/build.mjs', 'throw "plugin unavailable";\n');
  assert.match(bin('cli/bin/wubl.mjs', ['build', 'bad-plugin'], 1).stderr, /plugin unavailable/);
  await command(['new', 'voice']);
  await command(['new', 'echo', '--effect']);
  assert.match((await command(['new', 'echo'], 1)).err, /already exists/);
  const fx = join(workspace, 'devices/echo');
  assert.equal(cli.readMeta(fx).role, 'effect');
  assert.match(readFileSync('devices/voice/src/device.ts', 'utf8'), /name: "voice"/);
  // The historical build command must retain the original binding even if
  // the source names the direct SDK, as checked by checkConformance below.
  const entry = join(fx, 'src/main.ts');
  const direct = readFileSync(entry, 'utf8').replace("'@wubl/device'", "'@wubl/device/flow'");
  assert.match(direct, /@wubl\/device\/flow/);
  writeFileSync(entry, direct);
  appendFileSync(join(fx, 'src/main.ts'), '\nimport "./fixture.css";\n');
  writeFileSync(join(fx, 'src/fixture.css'), 'body { color: red }');
  writeFileSync(join(fx, 'build.mjs'), 'export default { name: "fixture", setup() { } };\n');
  assert.match((await command(['build', 'echo'])).out, /sha256/);
  const built = await cli.buildModule(fx, { minify: false, id: 'fx' });
  assert.equal(built.id, 'fx');
  assert.match(built.html, /<style>[\s\S]*color:\s*red/);
  assert.match(built.html, /<title>echo<\/title>/);
  return fx;
}

async function checkConformance(command) {
  const { main } = await import('../../packages/conformance/src/cli.ts');
  const { renderReport, runUpstream } = await import('../../packages/conformance/src/index.ts');
  const broken = join(fixtures, 'broken.html');
  const good = join(fixtures, 'handwritten.html');
  assert.match((await invoke(main, ['--help'])).out, /wubl-conformance/);
  assert.match((await invoke(main, [], 2)).err, /no built module/);
  mkdirSync('unreadable/dist/device.html', { recursive: true });
  assert.match((await invoke(main, ['unreadable'], 2)).err, /directory|EISDIR/i);
  const built = await command(['check', 'voice', '--budget', '25', '--no-upstream']);
  assert.match(built.out, /PASS/);
  assert.match(built.out, /skipped: disabled/);
  const result = await command(['check', good, '--no-upstream', '--json']);
  const legacy = JSON.parse(result.out).module;
  assert.equal(legacy.name, 'sine');
  assert.equal(legacy.transport, 'legacy');
  const effect = await command(['check', 'echo', '--no-build', '--no-upstream', '--json', '--budget', '25']);
  const module = JSON.parse(effect.out).module;
  assert.equal(module.role, 'effect');
  assert.equal(module.transport, 'flow');
  const guide = readFileSync(join(root, 'site/dev/protocol/index.md'), 'utf8');
  const example = /```html\n([\s\S]*?)```/.exec(guide)?.[1];
  assert.ok(example, 'the direct Web example in the protocol guide');
  writeFileSync('half.html', example);
  const direct = await command(['check', 'half.html', '--no-upstream', '--json', '--budget', '25']);
  const report = JSON.parse(direct.out);
  assert.equal(report.module.transport, 'flow');
  assert.deepEqual(report.wubl.checks.filter(check => !check.ok), []);
  const failedCheck = await command(['check', 'devices/broken', '--no-build', '--no-upstream'], 1);
  assert.match(failedCheck.out, /FAIL/);
  process.chdir('devices/generate-a-sine');
  const current = await command(['check', '--no-upstream', '--budget', '25']);
  assert.match(current.out, /sine is a wubl module/);
  process.chdir(workspace);
  const fromDir = await invoke(main, ['--budget', '25', 'devices/voice', '--no-upstream']);
  assert.match(fromDir.out, /voice is a wubl module/);
  const resultFile = bin('conformance/bin/wubl-conformance.mjs', [broken, '--json', '--no-upstream'], 1);
  const failed = JSON.parse(resultFile.stdout);
  assert.ok(!failed.ok);
  const block = failed.wubl.checks.find(check => check.name === 'one block per render, right shape');
  assert.equal(block.ok, false);
  assert.match(block.detail, /duplicate block/i);
  await assert.rejects(runUpstream('<title>empty</title>', ['--manifest', join(scratch, 'missing.json')]));
  checkReport(renderReport, failed);
}

async function checkFlowCommands(command) {
  const file = join(fixtures, 'gain.html');
  const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
  const args = [file, '--flow', '--json', '--budget', '25'];
  const checked = await command(['check', ...args]);
  const direct = bin('conformance/bin/wubl-conformance.mjs', args, 0);
  for (const json of [checked.out, direct.stdout]) {
    const report = JSON.parse(json);
    assert.ok(report.ok);
    assert.equal(report.protocol, 'flow');
    assert.equal(report.module.name, 'Inline gain');
    assert.equal(report.artifact.sha256, sha256);
  }
  const deploy = ['deploy', file, '--flow', '--dry-run', '--json'];
  assert.match((await command([...deploy, '--unknown'], 1)).err, /Unsupported FLOW/);
  assert.match((await command([...deploy, file], 1)).err, /exactly one/);
  assert.match((await command(['deploy', '--signed', 'absent'], 1)).err, /requires --flow/);
  const relay = 'wss://relay.invalid', server = 'https://blob.invalid';
  const result = await command([...deploy, '--relay', relay, '--server', server]);
  const plan = JSON.parse(result.out);
  assert.equal(plan.dryRun, true);
  assert.deepEqual(plan.relays, [relay]);
  assert.deepEqual(plan.blossomServers, [server]);
  assert.equal(plan.manifests.length, 1);
  const { item, artifactHash, template } = plan.manifests[0];
  assert.equal(artifactHash, sha256);
  assert.equal(item.kind, 35129);
  assert.equal(template.kind, item.kind);
  for (const [key, value] of [['d', item.target], ['x', sha256], ['T', 'flow'], ['server', server]]) {
    assert.deepEqual(template.tags.filter(([tag]) => tag === key), [[key, value]]);
  }
  assert.ok(template.tags.some(([key, topic]) => key === 't' && topic === 'wubl'));
}

function checkReport(render, failure) {
  const checks = ['pass', 'skip', 'warn', 'fail'].map(status => ({ title: 'fixture ' + status, status, detail: 'reason' }));
  const upstream = { checks, summary: { passed: 1, failed: 1, skipped: 1, warnings: 1 } };
  const full = render({ ...failure, upstream });
  for (const check of checks) assert.ok(full.includes(check.title));
  assert.match(full, /1 passed · 1 failed · 1 skipped/);
  assert.match(full, /FAIL/);
  const brief = render({ ...failure, upstream: {
    ...upstream, checks: checks.map(({ title, status }) => ({ title, status })),
  } });
  assert.match(brief, /fixture skip \(skipped\)/);
  assert.doesNotMatch(brief, /undefined/);
  const effect = { ...failure.module, role: 'effect', sidechain: true };
  assert.match(render({ ...failure, module: effect }), /sidechain/);
  const module = { ...failure.module, voices: ['drum'], noteFx: ['hit'], samples: true,
    performance: true, reports: true, surface: { w: 200, h: 128 } };
  const warning = { name: 'notice', ok: false, severity: 'warning' };
  const wubl = { ...failure.wubl, ok: true, checks: [warning, { ...warning, name: 'budget' }] };
  const rich = render({ ...failure, ok: true, module, wubl });
  assert.match(rich, /1 voices.*1 note fx.*samples.*performance.*reports.*surface 200×128/);
  assert.match(rich, /2 warnings/);
  const unnamed = render({ ...failure, ok: true, module: null, wubl });
  assert.match(unnamed, /module is a wubl module/);
  const error = { name: 'invalid greeting', ok: false, severity: 'error' };
  assert.match(render({ ...failure, wubl: { ...wubl, ok: false, checks: [error] } }), /1 protocol failure ·/);
  const unavailable = render({ ...failure, module: null, upstream: { error: 'unavailable' } });
  assert.match(unavailable, /unknown \(no valid hello\)/);
  assert.match(unavailable, /did not run.*unavailable/);
}

const hooks = isolatedDependencies();
try {
  process.chdir(scratch);
  const cli = await import('../../packages/cli/src/index.ts');
  assert.ok(privateHomeBound, 'Default identity paths require an isolated home');
  const command = (args, code) => invoke(cli.main, args, code);
  await checkCommands(cli, command);
  if (env.get('PATH') !== undefined) process.env.PATH = env.get('PATH');
  const fx = await checkTemplate(cli, command);
  await checkPublishing(command, fx);
  await checkGeneration(cli, command, fixtures, invoke);
  await checkConformance(command);
  await checkFlowCommands(command);
  await checkPageApi(fixtures);
} finally {
  hooks.deregister();
  process.chdir(original);
  for (const [key, value] of env) {
    if (value !== undefined) process.env[key] = value;
    else delete process.env[key];
  }
  rmSync(scratch, { recursive: true, force: true });
}
