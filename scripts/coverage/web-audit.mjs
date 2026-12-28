// V8's statement map omits some separately executable expressions. Determine
// their locations from the original source before consulting any branch hits.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import typeParser from '@typescript-eslint/parser';
import instrumentation from 'istanbul-lib-instrument';
import { parseForESLint } from 'svelte-eslint-parser';
import { digest } from './source-identity.mjs';

const expressions = new Set(['binary-expr', 'cond-expr', 'default-arg']);

// A V8 mapper can derive a negative difference for an implicit else with
// no original location. Keep the raw value visible. It can never count as
// a line. Located counters must always be real, non-negative integers.
export function auditCounts(file, entries, lineCount) {
  const diagnostics = [];
  for (const [runner, data] of entries) {
    for (const [map, hits] of [[data.statementMap, data.s], [data.fnMap, data.f], [data.branchMap, data.b]]) {
      assert.deepEqual(Object.keys(map), Object.keys(hits), 'Counter inventory mismatch in ' + file);
    }
    for (const count of [...Object.values(data.s), ...Object.values(data.f)]) {
      assert(Number.isSafeInteger(count) && count >= 0, 'Invalid execution counter in ' + file);
    }
    for (const { start } of Object.values(data.statementMap)) {
      assert(Number.isSafeInteger(start.line) && start.line > 0 && start.line <= lineCount,
        'Statement outside measured source in ' + file);
    }
    for (const [id, branch] of Object.entries(data.branchMap)) {
      assert.equal(branch.locations.length, data.b[id].length, 'Branch counter mismatch in ' + file);
      branch.locations.forEach((location, index) => {
        const count = data.b[id][index];
        assert(Number.isSafeInteger(count), 'Invalid branch counter in ' + file);
        if (count >= 0) return;
        const implicit = branch.type === 'if' && index === 1 && location.start.line === undefined;
        assert(implicit, 'Invalid branch counter at a source location in ' + file);
        diagnostics.push({ runner, id, index, count });
      });
    }
  }
  return diagnostics;
}

function scripts(file, source) {
  if (!file.endsWith('.svelte')) return [source];
  const { ast } = parseForESLint(source, { filePath: file, parser: { ts: typeParser } });
  return ast.body.filter(node => node.type === 'SvelteScriptElement').map(node => {
    const start = node.startTag.range[1];
    const end = node.endTag.range[0];
    return source.slice(0, start).replace(/[^\r\n]/g, ' ') + source.slice(start, end);
  });
}

function expressionStarts(map, record) {
  for (const [id, branch] of Object.entries(map)) {
    if (!expressions.has(branch.type)) continue;
    branch.locations.forEach((location, index) => record(location.start.line, id, index));
  }
}

function executable(file, source) {
  assert.doesNotMatch(source, /\b(?:istanbul|c8|v8)\s+ignore\b/, 'Coverage suppression in ' + file);
  const parserPlugins = ['typescript', 'importAttributes', 'explicitResourceManagement'];
  if (file.endsWith('.tsx')) parserPlugins.push('jsx');
  const starts = new Set();
  for (const script of scripts(file, source)) {
    const tool = instrumentation.createInstrumenter({ esModules: true, parserPlugins });
    tool.instrumentSync(script, file);
    const { statementMap, branchMap } = tool.lastFileCoverage();
    for (const loc of Object.values(statementMap)) starts.add(loc.start.line);
    expressionStarts(branchMap, line => starts.add(line));
  }
  return starts;
}

// Only consult these counters for otherwise unmapped additions. A branch hit
// cannot make an existing zero-hit statement pass. Missing evidence is a
// distinct failure even if adjacent source lines did execute.
export function extraCounters({ file, sha256, unmapped, entries }) {
  if (!unmapped.length) return [];
  const source = readFileSync(file, 'utf8');
  assert.equal(digest(source), sha256, 'Source changed during executable audit ' + file);
  const starts = executable(file, source);
  const needed = new Set(unmapped.filter(line => starts.has(line)));
  const matches = new Map();
  for (const [runner, data] of entries) {
    expressionStarts(data.branchMap, (line, id, index) => {
      if (!needed.has(line)) return;
      const count = data.b[id]?.[index];
      assert(Number.isSafeInteger(count) && count >= 0, 'Invalid branch counter in ' + file);
      if (count > (matches.get(line)?.count ?? -1)) matches.set(line, { line, runner, id, index, count });
    });
  }
  return Array.from(needed, line => matches.get(line) ?? { line, runner: null, count: 0 });
}
