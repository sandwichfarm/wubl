import { unmappedChanges } from './source-identity.mjs';

// LLVM's summary counts source lines per function. A closure can share a line
// with its caller, and native and Wasm can compile different alternatives.
// Reconstruct the line view in llvm-cov show for a distinct source-line union.
export function hit(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function sourceLines(segments, tests) {
  const lines = new Map();
  if (!segments.length) return lines;
  let index = 0;
  let previous;
  for (let number = segments[0][0]; number <= segments.at(-1)[0]; number++) {
    const start = index;
    while (segments[index]?.[0] === number) index++;
    const entries = segments.slice(start, index);
    const skipped = entries[0] && !entries[0][3] && entries[0][4];
    const starts = entries.filter(row => row[3] && row[4]);
    const inherited = previous?.[3] && !skipped;
    const excluded = tests.some(([a, b]) => a <= number && number <= b);
    if (!excluded && (inherited || starts.length)) {
      const covered = hit(previous?.[2]) || starts.some(row => !row[5] && hit(row[2]));
      lines.set(number, covered);
    }
    previous = entries.at(-1) ?? previous;
  }
  return lines;
}

export function ranges(numbers) {
  const spans = [];
  for (const n of numbers) {
    const last = spans.at(-1);
    if (last && last[1] + 1 === n) last[1] = n;
    else spans.push([n, n]);
  }
  return spans;
}

export function lineView(segments, tests, independent) {
  const lines = sourceLines(segments, tests);
  if (independent) {
    for (const [number, covered] of sourceLines(independent, tests)) {
      if (covered || !lines.has(number)) lines.set(number, covered);
    }
  }
  const ordered = [...lines.keys()].sort((a, b) => a - b);
  return { mapped: ranges(ordered), covered: ranges(ordered.filter(line => lines.get(line))) };
}

function addIntervals(lines, spans, covered) {
  for (const [start, end] of spans) {
    for (let number = start; number <= end; number++) {
      if (covered || !lines.has(number)) lines.set(number, covered);
    }
  }
}

function counts(lines) {
  const missing = [...lines].filter(([, hit]) => !hit).map(([line]) => line).sort((a, b) => a - b);
  return { count: lines.size, covered: lines.size - missing.length, missing: ranges(missing) };
}

function sum(files) {
  const count = files.reduce((total, file) => total + file.count, 0);
  const covered = files.reduce((total, file) => total + file.covered, 0);
  return { count, covered };
}

function fileCounts({ file, crate, lines }, change) {
  const data = { file, crate, ...counts(lines) };
  if (!change) return data;
  if (change === 'new') return { ...data, change };
  const added = new Map([...lines].filter(([line]) => change.has(line)));
  return { ...data, change: 'modified', added: counts(added) };
}

function lineMaps(results) {
  const bySource = new Map();
  for (const { files } of results) {
    for (const { file, crate, sourceLines } of files) {
      if (!bySource.has(file)) bySource.set(file, { file, crate, lines: new Map() });
      if (!sourceLines) continue;
      const { lines } = bySource.get(file);
      addIntervals(lines, sourceLines.mapped, false);
      addIntervals(lines, sourceLines.covered, true);
    }
  }
  return bySource;
}

export function unmappedSources(results, identity, changes) {
  const mapped = lineMaps(results);
  return Object.fromEntries(Object.entries(identity.files).map(([file, info]) => {
    const lines = mapped.get(file)?.lines ?? new Map();
    return [file, unmappedChanges(info, changes.get(file), lines)];
  }));
}

function summarize(bySource, changes) {
  const sources = [...bySource.values()].map(source => fileCounts(source, changes.get(source.file)));
  const files = sources.sort((a, b) => a.file.localeCompare(b.file));
  const names = new Set(files.map(f => f.crate));
  const crates = Object.fromEntries([...names].map(name => [name, sum(files.filter(f => f.crate === name))]));
  const changed = files.filter(f => f.change);
  return {
    ...sum(files), crates, files, changedFiles: sum(changed),
    newFiles: sum(changed.filter(f => f.change === 'new')),
    addedLines: sum(changed.map(f => f.added ?? f)),
  };
}

export function lineUnion(results, changes = new Map()) {
  return summarize(lineMaps(results), changes);
}

// Missing instrumentation and an instrumented line with zero hits are
// different observations. Never infer that a line is unreachable on a target.
function classify(native, wasm) {
  if (native === undefined) return 'mappedOnlyWasm';
  if (wasm === undefined) return 'mappedOnlyNative';
  if (native && wasm) return 'hitBoth';
  if (native) return 'hitOnlyNative';
  if (wasm) return 'hitOnlyWasm';
  return 'missedBoth';
}

function compareTargets(union, native, wasm) {
  const totals = { mappedOnlyNative: 0, mappedOnlyWasm: 0, hitBoth: 0, hitOnlyNative: 0, hitOnlyWasm: 0, missedBoth: 0 };
  const files = union.files.map(({ file, crate }) => {
    const n = native.get(file)?.lines ?? new Map();
    const w = wasm.get(file)?.lines ?? new Map();
    const keys = [...new Set([...n.keys(), ...w.keys()])].sort((a, b) => a - b);
    const positions = Object.fromEntries(Object.keys(totals).map(key => [key, []]));
    for (const line of keys) {
      const key = classify(n.get(line), w.get(line));
      totals[key]++;
      positions[key].push(line);
    }
    const result = Object.entries(positions).map(([key, lines]) => [key, { count: lines.length, lines: ranges(lines) }]);
    return { file, crate, ...Object.fromEntries(result) };
  });
  if (Object.values(totals).reduce((a, b) => a + b) !== union.count) {
    throw Error('Target comparison does not account for the complete mapped line inventory');
  }
  return { totals, files };
}

export function sourceCoverage(results, changes = new Map()) {
  const native = lineMaps(results.filter(r => r.mode.startsWith('native-')));
  const wasm = lineMaps(results.filter(r => r.mode === 'wasm'));
  const union = lineUnion(results, changes);
  return {
    ...union,
    native: native.size ? summarize(native, changes) : undefined,
    wasm: wasm.size ? summarize(wasm, changes) : undefined,
    comparison: native.size && wasm.size ? compareTargets(union, native, wasm) : undefined,
  };
}

// Keep the studio/worklet report unchanged. Only source locations have a
// common identity across the studio build and standalone test binaries.
export function supplementalCoverage(results, standalone, changes) {
  if (!standalone?.length) return undefined;
  const studio = results.find(r => r.mode === 'wasm');
  return {
    results: standalone.map(run => ({ ...run, sourceLines: lineUnion([run], changes) })),
    sourceLines: lineUnion(standalone, changes),
    withStudio: studio && lineUnion([studio, ...standalone], changes),
  };
}
