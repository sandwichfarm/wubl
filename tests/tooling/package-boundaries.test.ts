import { globSync, readFileSync } from 'node:fs';
import { build } from 'esbuild';
import ts from 'typescript';
import { expect, it } from 'vitest';

const sdk = '@sandwichfarm/flow';
const owners = ['cli', 'conformance', 'device', 'host', 'protocol'];
const exported = Object.keys(JSON.parse(readFileSync('vendor/flow/package.json', 'utf8')).exports)
  .map(entry => sdk + entry.slice(1));
const sdkPath = /@sandwichfarm\/flow\b|(?:^|\/)vendor\/flow(?:\/|$)|\/flow\/web\/(?:src|generated)\//;
const internals = /(?:packages|@wubl)\/(?:host|device|protocol)\/(?:src|test)\/(?:(?:audio-)?flow[./-]|(?:restore-channel|sink-events|recovery-payload|device-audition)\b)|@wubl\/protocol\/host\b/;
const wire = /\b(?:encode(?:Native)?AudioWork|decode(?:Native)?Audio(?:Work|Result|Report)|writeAudioResult|AUDIO_PROFILE|SampleSender|ShellSignalReceiver|(?:encode|decode)(?:Device|Shell)Signal|parseStrictDocument)\b/;
const raw = /flow\.descriptor|flow_(?:region|version|call|guest)\b|wubl\.audio\/1|\bflow\.define\b/;
const selector = /(?:\[|===?|!==?|,|\()\s*['"`]T['"`]|['"`]wasm\/1['"`]/;
const fileSelector = /(?:\[\s*0\s*\]\s*[!=]==?|\btags?\([^,]+,|\.tags\.\w+\([^;\n]*[!=]==?)\s*['"`]flow['"`]/;
const publishers = new Set(['packages/cli/src/deploy.ts', 'packages/cli/src/flow-deploy.ts']);
const normalize = (source: string) => source.replaceAll('\\', '/');

function inspectCall(node: ts.Node) {
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (callee.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(callee) && callee.text === 'require') {
      return node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) ? undefined : 'computed import';
    }
  }
  if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && /^(?:Shared)?Worker$/.test(node.expression.text)) {
    const target = node.arguments?.[0];
    const path = target && ts.isNewExpression(target) ? target.arguments?.[0] : target;
    if (!path || !ts.isStringLiteralLike(path)) return 'computed worker';
  }
}

function computed(code: string): string | undefined {
  const visit = (node: ts.Node): string | undefined => inspectCall(node) ?? ts.forEachChild(node, visit);
  return visit(ts.createSourceFile('source.ts', code, ts.ScriptTarget.Latest));
}

function dynamicSource(path: string, code: string): string | undefined {
  const runtime = /^(?:apps|devices|skills|site|packages\/(?:engine|worklet))\//.test(path);
  if (!runtime || !path.includes('/src/') || !/\b(?:import|require|Worker|SharedWorker)\s*\(/.test(code)) return;
  if (!path.endsWith('.svelte')) return computed(code);
  for (const script of code.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
    const issue = computed(script[1]!);
    if (issue) return issue;
  }
}

function dependency(path: string, code: string): string | undefined {
  const app = /^(?:apps|devices|packages|skills|site)\//.test(path);
  if (app && (sdkPath.test(normalize(code)) || /@kehto\/|\b(?:window|globalThis)\.flow\b/.test(code))) return 'unwrapped dependency';
  if (app && internals.test(normalize(code))) return 'private adapter import';
  if (path.endsWith('.json')) return;
  if (/flow|sandwichfarm|kehto/i.test(code)) {
    const imports = ts.preProcessFile(code, true, true).importedFiles;
    if (imports.some(({ fileName }) => sdkPath.test(normalize(fileName)))) return 'direct binding import';
  }
  return dynamicSource(path, code);
}

function adapter(path: string, code: string): string | undefined {
  if (!path.includes('/src/') || !/flow/i.test(code)) return;
  const imports = ts.preProcessFile(code, true, true).importedFiles;
  for (const { fileName } of imports) {
    if (sdkPath.test(normalize(fileName)) && !exported.includes(fileName)) return 'private binding entry';
  }
}

function violation(path: string, code: string): string | undefined {
  if (/^(?:apps\/[^/]+|packages\/cli)\/src\//.test(path) && (selector.test(code) || fileSelector.test(code)) && !publishers.has(path)) {
    return 'publication selector outside the package adapter';
  }
  if (owners.some(name => path.startsWith('packages/' + name + '/'))) return adapter(path, code);
  if (path.startsWith('flow-guests/device/') || path.startsWith('tests/e2e/fixtures/sample-proof/')) return;
  if (path === 'tests/tooling/fixtures/gain.html') return; // A user-authored document.
  // The npm smoke script is an independent consumer of the published profile.
  if (raw.test(code) || (path !== 'scripts/release/smoke.mjs' && wire.test(code))) return 'binding implementation';
  if (path.endsWith('.rs')) return;
  if (path.endsWith('Cargo.toml')) {
    if (path !== 'flow-guests/Cargo.toml' && /flow[-_]guest\b/.test(code)) return 'direct SDK crate';
    return;
  }
  return dependency(path, code);
}

it('limits binding ownership across workspace sources, fixtures, types, workers and build aliases', () => {
  const files = globSync([
    '{apps,packages,devices,tests,flow-guests,rust,scripts,iso,skills,site}/**/*.{mjs,js,jsx,ts,tsx,mts,cts,cjs,svelte,html,rs}',
    '{apps,packages,devices,skills,site,rust,flow-guests,tests}/**/{package.json,tsconfig*.json,Cargo.toml}',
    'tsconfig*.json',
  ], {
    exclude: ['**/{node_modules,target,dist,generated,build,.svelte-kit}/**'],
  }).map(normalize);
  expect(files).toEqual(expect.arrayContaining([
    'apps/studio/vite.config.ts', 'apps/studio/package.json', 'apps/studio/src/ui/BenchEditor.svelte',
    'apps/studio/src/agent/module-authoring.ts', 'devices/fx-saturate/src/main.ts', 'flow-guests/acid/src/lib.rs',
    'apps/studio/src/audio/signed-devices.ts', 'apps/studio/src/nostr/module-assets.ts', 'packages/cli/src/main.ts',
    'flow-guests/saturate/Cargo.toml', 'tests/bench/flow-diagnostics/fixtures.test.mjs',
  ]));
  const issues = [];
  for (const path of files) {
    if (path === 'tests/tooling/package-boundaries.test.ts') continue;
    const issue = violation(path, readFileSync(path, 'utf8'));
    if (issue) issues.push({ path, issue });
  }
  expect(issues).toEqual([]);
});

it('keeps the dependency pinned through the same checkout in each adapter', () => {
  for (const owner of owners) {
    const manifest = JSON.parse(readFileSync('packages/' + owner + '/package.json', 'utf8'));
    expect(manifest.dependencies[sdk]).toBe('link:../../vendor/flow');
  }
  const root = JSON.parse(readFileSync('package.json', 'utf8'));
  expect(root.dependencies?.[sdk]).toBeUndefined();
  expect(root.devDependencies[sdk]).toBe('link:vendor/flow'); // Independent Rust test peer.
});

it('keeps the optional Nostr client out of audio startup and historical refusal checks', async () => {
  const source = readFileSync('apps/studio/src/audio/signed-devices.ts', 'utf8');
  expect(source).not.toMatch(/from\s*['"]@wubl\/nostr['"]/);
  const { metafile } = await build({
    entryPoints: ['@wubl/nostr/web-selector'], bundle: true, write: false, metafile: true, platform: 'browser',
  });
  expect(Object.keys(metafile.inputs).map(normalize)).toEqual(['packages/nostr/src/web-selector.ts']);
});

it.each([
  ['apps/studio/package.json', '{"devDependencies":{"peer":"npm:@sandwichfarm/flow"}}'],
  ['apps/studio/tsconfig.json', '{"paths":{"hidden":["../../vendor/flow/web/src/*"]}}'],
  ['apps/studio/vite.config.ts', "const alias = { hidden: '@sandwichfarm/flow/strict' }"],
  ['apps/studio/src/Bench.svelte', "<script>import type { Offer } from '@sandwichfarm/flow/types'</script>"],
  ['apps/studio/src/lazy.ts', "import('@sandwichfarm/' + name)"],
  ['apps/studio/src/direct.ts', "import { connect } from '../../../../packages/host/src/flow-processor.ts'"],
  ['apps/studio/test/direct.test.ts', "export * from '../../../packages/protocol/src/audio-flow-native.ts'"],
  ['apps/studio/src/main.ts', 'new Worker(new URL(path, import.meta.url))'],
  ['apps/studio/src/index.ts', "export { encodeNativeAudioWork as write } from '@wubl/protocol'"],
  ['apps/studio/src/index.ts', "import { isolateRenderForHost } from '@wubl/protocol/host'"],
  ['apps/studio/src/ports.ts', "import { ChannelResume } from '../../../packages/host/src/restore-channel.ts'"],
  ['apps/studio/test/events.ts', "import { SinkEvents } from '@wubl/host/src/sink-events'"],
  ['apps/studio/src/queue.ts', "import { recoverySnapshot } from '@wubl/protocol/src/recovery-payload.ts'"],
  ['apps/studio/src/bench.ts', "import { openDeviceAudition } from '@wubl/host/src/device-audition'"],
  ['apps/studio/src/guest.ts', 'window.flow.define({})'],
  ['apps/studio/src/audio/copy.ts', "event.tags.filter(tag => tag[0] === 'T')"],
  ['apps/studio/src/nostr/deploy.ts', "tags.push(['T', 'flow'])"],
  ['apps/studio/src/nostr/publish.ts', "tags.push(['flow', 'wasm/1'])"],
  ['apps/studio/src/nostr/preview.ts', "tag(event, 'T')"],
  ['apps/studio/src/nostr/preview.ts', "tags(event, 'flow')"],
  ['apps/studio/src/audio/copy.ts', "tags.some(t => t[0] === 'flow')"],
  ['packages/cli/src/check.ts', "event.tags.find(([name]) => name === 'flow')"],
  ['packages/cli/src/main.ts', "event.tags.find(([name]) => name === 'T')"],
  ['packages/cli/src/check.ts', "tags.push(['flow', 'wasm/1'])"],
  ['packages/engine/src/mod.ts', "import { connect } from '@sandwichfarm/flow/session'"],
  ['packages/host/src/mod.ts', "import type { Offer } from '@sandwichfarm/flow/web/src/types.ts'"],
  ['packages/device/src/mod.ts', "export * from '../../../vendor/flow/web/src/guest.ts'"],
  ['tests/fixtures/guest.mjs', "await import('../../vendor/flow/web/src/strict/interpreter.ts')"],
  ['tests/fixtures/guest.mjs', "require('@sandwichfarm/flow/guest')"],
  ['scripts/generate.mjs', "WebAssembly.Module.customSections(m, 'flow.descriptor')"],
  ['devices/fx/src/processor.ts', "import * as wire from '@sandwichfarm/flow/wire'"],
  ['flow-guests/acid/src/lib.rs', 'use flow_guest::export;'],
  ['flow-guests/acid/Cargo.toml', 'other = { package = "flow-guest" }'],
])('rejects a binding bypass in %s', (file, code) => expect(violation(file, code)).toBeTruthy());

it('permits semantic package access and projection selection', () => {
  expect(violation('packages/cli/src/flow-deploy.ts', "tags.push(['T', 'flow'])")).toBeUndefined();
  expect(violation('packages/cli/src/deploy.ts', "event.tags.filter(t => t[0] === 'T')")).toBeUndefined();
  expect(violation('apps/studio/src/editor.ts', "import { readModuleDocument } from '@wubl/host/authoring'")).toBeUndefined();
  expect(violation('apps/studio/src/ports.ts', "import { ChannelResume } from '@wubl/host/recovery'")).toBeUndefined();
  expect(violation('apps/studio/src/bench.ts', "import { openDeviceAudition } from '@wubl/host/audition'")).toBeUndefined();
  expect(violation('devices/example/src/main.ts', "import { runDevice } from '@wubl/device/flow'")).toBeUndefined();
  expect(violation('apps/studio/src/device.ts', "type Item = {protocol: 'flow', projection: 'wasm'}")).toBeUndefined();
  expect(violation('apps/studio/src/make.ts', "const format = ['flow', 'javascript']")).toBeUndefined();
});
