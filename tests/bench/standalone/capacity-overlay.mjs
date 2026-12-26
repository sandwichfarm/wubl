// Executed only in a marked disposable build tree. No overlay enters a shipped bundle.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const studio = 'apps/studio/src/audio/';
const host = 'packages/host/src/';
const tap = 'globalThis.__flowGraph?.';
const hash = source => createHash('sha256').update(source).digest('hex');

function edit(source, search, replacement) {
  const match = [...source.matchAll(search)];
  assert.equal(match.length, 1, 'Expected exactly one ' + search);
  return source.replace(search, replacement);
}

// The recorder is installed in the main page only. These aliases keep generated
// TypeScript checkable without adding a test-facing API to application packages.
const declarations = `
declare global {
  var __flowGraph: undefined | {
    plan(plan: unknown, owner: unknown): void
    slot(session: unknown, frame: number, bit: number): void
    port(channel: string, frame: unknown, bit: number): void
    submit(lane: number, frame: number): void
    failure(frame: number, cause: string): void
  }
}
`;

function schedule(source) {
  let text = edit(source, /private dispatch\(plan: BlockPlan, start\?: number\): void \{/g,
    '$&\n    if (!this.exporting) ' + tap + 'plan(plan, this);');
  // The host and profile checks have passed. Only record a commit after
  // Studio checks the active router owner, waiting state and session identity.
  text = edit(text, /const job = this\.jobs\.get\(key\);\s*s\.recovery\?\.events\.settled\(t0\);/g,
    tap + 'slot(s, t0, 8);\n    $&');
  text = edit(text, /this\.received\(s, t0, [^\n]*performance\.now\(\)\);/g,
    '$&\n    ' + tap + 'slot(s, t0, 16);');
  return edit(text, /this\.audio\.send\(\{ t: 'blk', track: job\.track, t0, data \}\);/g,
    '$&\n    ' + tap + 'submit(job.track, t0);');
}

function route(source) {
  // The return of send() is necessary for admission. A synchronous throw
  // (including one handled inside sendRender) cannot increment this counter.
  return edit(source, /s\.handle\.send\(msg, r\.handOffInput\);/g,
    tap + 'slot(s, r.t0, 32);\n      $&\n      ' + tap + 'slot(s, r.t0, 1);');
}

function inc(source) {
  const sent = edit(source, /this\.postSink\(route\.sink, \{type:'inc\.channel\.emit',channelId:route\.channelId,payload\}, input\);/g,
    "$&\n    if (value?.type === 'render') " + tap + 'port(route.channelId, value.t0, 2);');
  return edit(sent, /const payload = renderPayload\(m\.payload\);/g,
    "$&\n        if (payload?.type === 'block') " + tap + 'port(r.channelId, payload.t0, 4);');
}

function napFlow(source) {
  const sent = edit(source, /if \(!id\) throw new Error\('device pull refused'\);/g,
    '$&\n    ' + tap + 'port(channel, interval.t0, 2);');
  return edit(sent, /const pull = this\.streams\.get\(channel\)\?\.pending\.get\(result\.id\);/g,
    '$&\n    if (pull) ' + tap + 'port(channel, pull.t0, 4);');
}

function flow(source) {
  // An admitted pull can be queued. Only a granted ordinal after port.send()
  // in the actual session records a post. The callback precedes profile decode.
  if (source.includes('private validate(result: Result)')) {
    const sent = edit(source, /const ordinal = this\.session\.work\(work\);/g,
      '$&\n    if (ordinal !== undefined) ' + tap + 'port(this.binding.channel, work.start, 2);');
    return edit(sent, /private validate\(result: Result\): boolean \{/g,
      '$&\n    ' + tap + 'port(this.binding.channel, result.start, 4);');
  }
  let text = edit(source, /export class FlowProcessor \{/g,
    '$&\n  private readonly measureChannel: string;');
  text = edit(text, /constructor\(binding: FlowBinding,[^\n]*\) \{/g,
    '$&\n    this.measureChannel = binding.channel;');
  text = edit(text, /const ordinal = this\.session\.work\(work\);/g,
    '$&\n    if (ordinal !== undefined) ' + tap + 'port(this.measureChannel, work.start, 2);');
  return edit(text, /private result\(result: Result\) \{/g,
    '$&\n    ' + tap + 'port(this.measureChannel, result.start, 4);');
}

function release(source) {
  return edit(source, /private release\(pull: Pull, reason: 'expired' \| 'cancelled'\) \{/g,
    '$&\n    ' + tap + 'failure(pull.t0, reason);');
}

function commitDeadline(source) {
  // A returned slot may expire at the commit gate before the watchdog fires.
  const text = release(source);
  return edit(text, /this\.notify\(\{ t: 'expired', channel, t0 \}\);/g,
    tap + "failure(t0, 'expired');\n      $&");
}

function channel(source) {
  // Read only the identifier. A handle never exposes the underlying port.
  const handle = edit(source, /export interface DeviceHandle \{/g, '$&\n  readonly __benchChannel?: string;');
  return edit(handle, /^    instanceId,$/gm, '$&\n    get __benchChannel() { return route.channelId; },');
}

function placement(source) {
  const minimum = '(Reflect.get(globalThis, "__flowTrial")?.alternate ?? this.minimum)';
  const elected = edit(source, /eligible\.length < this\.minimum/g, 'eligible.length < ' + minimum);
  const scope = edit(elected, /wanted\.size < this\.minimum/g,
    'wanted.size < ' + minimum + ' && !Reflect.get(globalThis, "__flowTrial")');
  return edit(scope, /this\.plan\(eligible\);/g,
    'Reflect.get(globalThis, "__flowTrial")?.planned(eligible.map(ref => ref.id));\n    $&');
}

function adapters(arm) {
  const edits = [
    [studio + 'studio.ts', schedule],
    [studio + 'module-router.ts', route],
    [host + 'device-handle.ts', channel],
  ];
  if ('AB'.includes(arm)) edits.push([host + 'index.ts', inc]);
  if (arm === 'C') edits.push([host + 'device-flow.ts', text => release(napFlow(text))]);
  if ('DI'.includes(arm)) edits.push([host + 'flow-processor.ts', flow], [host + 'device-flow.ts', arm === 'I' ? commitDeadline : release]);
  if (arm === 'I') edits.push([studio + 'effect-placement.ts', placement]);
  return edits;
}

export async function applyGraphOverlay(buildRoot) {
  const root = resolve(buildRoot);
  const { arm } = JSON.parse(await readFile(join(root, '.flow-stage.json'), 'utf8'));
  assert.match(arm, /^[ABCDI]$/);
  const base = await realpath(root);
  const changes = [];
  for (const [file, transform] of adapters(arm)) {
    const path = join(base, file);
    const stat = await lstat(path);
    assert.ok(stat.isFile() && stat.nlink === 1 && await realpath(path) === path, 'Require an independent staged file');
    const before = await readFile(path, 'utf8');
    assert.ok(!before.includes('__flowGraph'), 'Duplicate graph overlay');
    const after = transform(before) + declarations;
    changes.push({ path, after, receipt:{file, before:hash(before), after:hash(after)} });
  }
  for (const { path, after } of changes) await writeFile(path, after);
  return { arm, files: changes.map(change => change.receipt) };
}
