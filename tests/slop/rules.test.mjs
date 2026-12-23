/** Every rule AGENTS.md promises, against code that breaks it and code that does not. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { styleFindings, vagueNames } from '../../scripts/slop/design.mjs';
import { lintChanges, toFinding } from '../../scripts/slop/lint.mjs';
import { newProblems } from '../../scripts/slop/ratchet.mjs';
import { newClones, newDeadCode } from '../../scripts/slop/scans.mjs';

async function rulesHit(path, text) {
  const change = { path, oldPath: null, added: new Set(), before: () => null, after: () => text };
  return newProblems(await lintChanges([change])).map(({ rule }) => rule);
}
const lines = (count) => Array.from({ length: count }, (_, i) => `export const v${i} = ${i};`).join('\n');
const STUDIO = 'apps/studio/src/zz.ts';

const BAD = [
  ['no-restricted-imports', STUDIO, "import { definition } from '@wubl/device-poly/src/device.ts';\nexport const synth = definition;"],
  ['max-lines', STUDIO, lines(501)],
  ['max-lines-per-function', STUDIO, `export function long() {\n${'  step();\n'.repeat(85)}}`],
  ['max-params', STUDIO, 'export const f = (a, b, c, d, e, g) => a + b + c + d + e + g;'],
  ['complexity', STUDIO, `export function f(a: number) {\n${Array.from({ length: 21 }, (_, i) => `  if (a === ${i}) g();`).join('\n')}\n}`],
  ['no-empty', STUDIO, 'try { go(); } catch {}'],
  ['wubl/silent-catch', STUDIO, 'go().catch(() => {});'],
  ['@typescript-eslint/no-explicit-any', STUDIO, 'export const x = (y: any) => y;'],
  ['@typescript-eslint/ban-ts-comment', STUDIO, '// @ts-ignore\ngo();'],
  ['no-restricted-syntax', STUDIO, 'export const x = y as unknown as Song;'],
  ['@typescript-eslint/no-unused-vars', STUDIO, 'const left = 1;'],
  ['no-empty', STUDIO, '/* eslint-disable */\ntry { go(); } catch {}'],
  ['no-restricted-imports', 'packages/host/src/zz.ts', "import { x } from '@wubl/engine';\nx();"],
  ['no-restricted-imports', 'packages/host/src/zz.ts', "import { x } from '@wubl/engine/mix';\nx();"],
  ['no-restricted-imports', 'packages/host/src/zz.ts', "import { x } from '@wubl/engine/lifecycles';\nx();"],
  ['no-restricted-imports', 'packages/host/src/zz.ts', "import { x } from '@wubl/engine/workers';\nx();"],
  ['no-restricted-imports', 'packages/host/src/zz.ts', "import { x } from '@wubl/sdk';\nx();"],
  ['no-restricted-imports', 'packages/sdk/src/zz.ts', "import { x } from '@wubl/host';\nx();"],
  ['no-restricted-imports', 'packages/protocol/src/zz.ts', "import { x } from '@wubl/sdk';\nx();"],
  ['no-restricted-imports', 'packages/protocol/src/zz.ts', "import { x } from '@wubl/engine';\nx();"],
  ['no-restricted-imports', 'packages/device/src/zz.ts', "import { x } from '../../../packages/engine/src/mix.ts';\nx();"],
  ['no-restricted-imports', 'devices/zed/src/device.ts', "import { x } from '@wubl/engine';\nx();"],
  ['no-restricted-imports', 'apps/studio/src/music/zz.ts', "import { state } from '../state.svelte.ts';\nstate();"],
  ['no-restricted-imports', 'apps/studio/src/push/zz.ts', "import { x } from '../ui/menu.ts';\nx();"],
  ['no-restricted-properties', 'devices/zed/src/device.ts', 'export const n = () => Math.random();'],
  ['no-restricted-globals', 'devices/zed/src/device.ts', "export const n = () => fetch('/x');"],
  ['no-restricted-syntax', 'packages/engine/test/zz.test.ts', "it.only('x', () => run());"],
  ['@typescript-eslint/no-explicit-any', 'apps/studio/src/ui/Zed.svelte', '<script lang="ts">\n  let x: any = $state(1);\n</script>\n<p>{x}</p>'],
];
for (const [rule, path, text] of BAD) {
  test(`${rule} holds in ${path}: ${text.slice(0, 40).replaceAll('\n', ' ')}`, async () => {
    assert.ok((await rulesHit(path, text)).includes(rule));
  });
}

const GOOD = [
  ['packages/host/src/device-flow.ts', "import { flowPayload } from '@wubl/protocol';\nflowPayload(null);"],
  ['packages/sdk/src/flow.ts', "import { WUBL_FLOW } from '@wubl/protocol';\nexport const clock = WUBL_FLOW.ticksPerSecond;"],
  ['packages/host/src/sink-worker-core.ts', "import { slotInput } from '@wubl/engine/slot';\nslotInput();"],
  ['packages/host/src/index.ts', "import { expired } from '@wubl/engine/lifecycle';\nexpired();"],
  ['packages/host/src/index.ts', "import { engineWorker } from '@wubl/engine/worker';\nengineWorker();"],
  ['apps/studio/src/audio/calibration.worker.ts', "import { referencePatch } from '@wubl/device-poly/calibration';\nreferencePatch();"],
  [STUDIO, lines(490)],
  [STUDIO, 'try { go(); } catch { /* no clipboard: the link is on screen */ }'],
  [STUDIO, 'go().catch(() => { /* best effort */ });'],
  [STUDIO, "import { mix } from '@wubl/engine/mix';\nmix();"],
  ['apps/studio/src/state.svelte.ts', 'export const open = $state({ on: false });'],
  [STUDIO, 'export const worker = self as unknown as DedicatedWorkerGlobalScope;'],
  ['packages/device/src/zz.ts', "import { x } from '@wubl/protocol';\nx();"],
  ['devices/zed/src/device.ts', "import { x } from '@wubl/op1/kit';\nx();"],
  ['apps/studio/src/ui/Zed.svelte', '<script lang="ts">\n  let { name }: { name: string } = $props();\n</script>\n<p>{name}</p>'],
];
for (const [path, text] of GOOD) {
  test(`passes in ${path}: ${text.slice(0, 40).replaceAll('\n', ' ')}`, async () => assert.deepEqual(await rulesHit(path, text), []));
}

test('studio styles are flat, with rings and patterns allowed', () => {
  const hits = (css) => styleFindings('a.css', css).length;
  assert.equal(hits('box-shadow: 0 10px 28px rgba(0, 0, 0, 0.6);'), 1);
  assert.equal(hits('background: linear-gradient(var(--green), var(--blue));'), 1);
  assert.equal(hits('box-shadow: inset 0 0 0 2px var(--text);'), 0);
  assert.equal(hits('box-shadow: none;'), 0);
  assert.equal(hits('background: linear-gradient(90deg, #17171C 1px, transparent 1px);'), 0);
});

test('file names must say something', () => {
  const named = (path) => vagueNames([{ status: 'A', path }]).length;
  assert.equal(named('apps/studio/src/utils.ts'), 1);
  assert.equal(named('apps/studio/src/mixer-v2.ts'), 1);
  assert.equal(named('devices/bow/test/util.ts'), 0);
  assert.equal(named('packages/cli/src/new.ts'), 0);
});

const span = (name, start) => ({ name, start, end: start + 11 });
const written = (path, from, to) => ({ status: 'M', path, before: () => null, added: new Set(Array.from({ length: to - from + 1 }, (_, i) => from + i)) });

test('a clone counts only when this change wrote it', () => {
  const clone = [{ firstFile: span('a.ts', 1), secondFile: span('b.ts', 20), lines: 12 }];
  assert.equal(newClones(clone, [written('b.ts', 20, 31)])[0].file, 'b.ts');
  assert.equal(newClones(clone, [written('a.ts', 1, 12)])[0].file, 'a.ts');
  assert.deepEqual(newClones(clone, [written('b.ts', 22, 23)]), []);
});

test('renaming a tangled function, or making it async, is not new debt', () => {
  const tangled = (name, size) => [toFinding('a.ts', { ruleId: 'complexity', line: 1, message: `${name} has a complexity of ${size}. Maximum allowed is 20.` })];
  const change = (after) => newProblems([{ before: tangled("Function 'mix'", 30), after, added: new Set() }]);
  assert.deepEqual(change(tangled("Function 'blend'", 30)), []);
  assert.deepEqual(change(tangled("Async function 'mix'", 30)), []);
  assert.equal(change(tangled("Function 'mix'", 31))[0].was, 30);
});

test('touching something already unused is not new debt', () => {
  const issues = [
    { file: 'p/package.json', dependencies: [{ name: '@kehto/runtime', line: 4 }] },
    { file: 'p/src/a.ts', exports: [{ name: 'LIMIT', line: 2 }] },
  ];
  const before = { 'p/package.json': '{ "dependencies": { "@kehto/runtime": "0.33.0" } }', 'p/src/a.ts': "export {\n  LIMIT,\n} from './b.ts';" };
  const touched = (old) => Object.keys(before).map((path) => ({ ...written(path, 1, 9), before: () => old[path] }));
  assert.deepEqual(newDeadCode(issues, touched(before)), []);
  assert.equal(newDeadCode(issues, touched({ 'p/package.json': '{}', 'p/src/a.ts': 'export const LIMITS = 1;' })).length, 2);
});

test('dead code counts only on added lines and in new source files', () => {
  const unused = [{ file: 'a/src/a.ts', exports: [{ name: 'x', line: 3 }, { name: 'y', line: 9 }] }];
  assert.equal(newDeadCode(unused, [written('a/src/a.ts', 3, 3)]).length, 1);
  const orphan = [{ file: 'a/src/new.ts', files: [{ name: 'a/src/new.ts' }] }];
  assert.equal(newDeadCode(orphan, [{ status: 'A', path: 'a/src/new.ts', added: new Set() }]).length, 1);
  assert.equal(newDeadCode(orphan, [{ status: 'M', path: 'a/src/new.ts', added: new Set() }]).length, 0);
});
