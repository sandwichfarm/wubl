import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runDirectory } from './output.mjs';

const dir = runDirectory(process.argv[2]);
const read = name => readFileSync(join(dir, name));
const sha = value => createHash('sha256').update(value).digest('hex');
const meta = JSON.parse(read('manifest.json'));
const completed = JSON.parse(read('complete.json'));
const rows = read('rows.jsonl').toString().trim().split('\n').map(l => JSON.parse(l));
assert.equal(sha(read('rows.jsonl')), completed.sha256);
assert.equal(rows.length, completed.rows);
assert.equal(rows.length, meta.order.length);
assert.equal(rows.length, meta.repetitions * 6);
assert.equal(new Set(rows.map(r => r.version)).size, 1);
assert.equal(sha(read('web-bundle.js')), meta.digests.web['host.js'].sha256);
for (const [file, digest] of Object.entries(meta.sources)) assert.equal(sha(read(file)), digest);
const publication = JSON.parse(read('publication.json'));
assert(pubMatches(publication));
function pubMatches({ event, html }) {
  return event.tags.some(([k, v]) => k === 'x' && v === sha(html)) &&
    event.tags.filter(([k]) => k === 'R').map(([, v]) => v).join(',') === 'flow';
}

function valid(row, i) {
  for (const [key, value] of Object.entries(meta.order[i])) assert.deepEqual(row[key], value);
  assert(row.ok && !row.error && !row.faults.length);
  const x = row.setup;
  assert.equal(x.refused, 2);
  assert.equal(x.approved, row.count + 1);
  assert.equal(x.helloCount, row.count + 1);
  assert.equal(x.denied, 1);
  for (const key of ['creditLimit', 'cancellation', 'lateReplyRefused', 'singleRetirement',
    'aliasAndBits', 'privatePort', 'replacement']) assert.equal(x[key], true);
  assert.deepEqual(x.creditGuest, { pulls: 3, held: 2, cancels: 1, echoed: 1, pendingAtRetirement: 1,
    refused: 1, lateReplyRefused: true, senderDetached: true, guestDetached: true });
  let outputs = 0;
  for (const phase of [...row.warmup, row.burst, row.paced]) {
    assert.equal(phase.replies, phase.batches * row.count);
    assert.equal(phase.transferred * 2, phase.replies);
    assert.equal(phase.bytesVerified, phase.replies * 4096);
    assert(phase.ms > 0 && phase.perSlot <= 256 && phase.perSlot > 0);
    outputs += phase.replies;
  }
  for (const { mode, batches } of row.phases) {
    const m = row[mode];
    assert.equal(m.batches, batches);
    assert.equal(m.mode, mode);
    assert(m.cpu.main > 0 && m.cpu.ms >= m.ms - 1);
    assert(m.cpu.ps.ms >= m.ms - 1 && m.cpu.cdp.ms >= m.ms - 1);
    assert(m.cpu.ps.seconds > 0);
  }
  assert.deepEqual(row.receipts, { accepted: outputs, cancelled: 0, outputs, inputs: outputs / 2, retired: row.count + 1, frames: 0 });
}
rows.forEach(valid);
const sum = (rs, f) => rs.reduce((acc, r) => acc + f(r), 0);
function median(values) {
  if (!values.length) return null;
  const x = [...values].sort((a, b) => a - b);
  return (x[(x.length - 1) >> 1] + x[x.length >> 1]) / 2;
}
const fmt = x => x == null ? '—' : x.toFixed(Math.abs(x) < 1 ? 4 : 2);
const startup = {
  'Import ms': r => r.loadMs,
  'Mount ms': r => r.setup.mountMs,
  'Configure ms': r => r.setup.configureMs,
};
const cost = {
  'Main %': m => m.cpu.main,
  'Main µs/reply': m => m.cpu.mainUs,
  'Browser %': m => m.cpu.ps.complete ? m.cpu.ps.pct : null,
  'Browser µs/reply': m => m.cpu.ps.complete ? m.cpu.ps.us : null,
  'CDP %': m => m.cpu.cdp.complete ? m.cpu.cdp.pct : null,
  'CDP µs/reply': m => m.cpu.cdp.complete ? m.cpu.cdp.us : null,
  'Task %': m => m.cpu.task, 'Script %': m => m.cpu.script,
  'Other processes %': m => m.cpu.otherPct,
  'End RSS MiB': m => m.cpu.rssEnd,
  'Replies/s': m => m.repliesPerSecond,
  'Source p99 ms': m => m.msStats.source.p99, 'Effect p99 ms': m => m.msStats.effect.p99,
  'Chain p50 ms': m => m.msStats.chain.p50, 'Chain p95 ms': m => m.msStats.chain.p95,
  'Chain p99 ms': m => m.msStats.chain.p99, 'Chain max ms': m => m.msStats.chain.max,
  'Chain >1 block %': m => 100 * m.slow / m.chains,
};
const pace = {
  'Timer p99 ms': m => m.msStats.scheduler.p99,
  'Due → final p95 ms': m => m.msStats.presentation.p95,
  'Due → final p99 ms': m => m.msStats.presentation.p99,
  'Due → final max ms': m => m.msStats.presentation.max,
  '>1 block %': m => m.late * 100 / m.chains, '>40 ms %': m => m.over40 * 100 / m.chains,
};
function compare(pairs, mode, f) {
  const values = pairs.map(({ web, rust }) => {
    const a = f(mode === 'start' ? web : web[mode]), b = f(mode === 'start' ? rust : rust[mode]);
    const both = Number.isFinite(a) && Number.isFinite(b);
    return { pair: web.pair, first: web.trial < rust.trial ? 'web' : 'rust', web: a, rust: b,
      delta: both ? b - a : null, relative: both && a !== 0 ? 100 * (b / a - 1) : null };
  });
  const comparable = values.filter(v => v.delta !== null);
  const medianOf = key => median(comparable.map(v => v[key]).filter(Number.isFinite));
  const orderDelta = first => median(comparable.filter(v => v.first === first).map(v => v.delta));
  return { web: medianOf('web'), rust: medianOf('rust'), delta: medianOf('delta'), relative: medianOf('relative'),
    lower: comparable.filter(v => v.delta < 0).length, total: comparable.length,
    webFirst: orderDelta('web'), rustFirst: orderDelta('rust'), values };
}

const lines = ['# Paired local FLOW hosts', '', meta.quick ? '**Smoke check only.**' : 'All attempts completed.',
  '', 'Chromium ' + rows[0].version + ' · ' + meta.machine.model + ' · ' + meta.repetitions + ' pairs per size.',
  '', 'Each column shows medians of complete pairs. Deltas are Rust minus Web. Lower counts strictly smaller Rust values. Throughput favors higher values. Browser CPU uses all process-tree members and CDP independently cross-checks the total. Main covers the renderer thread, including same-process guest work. Each percentage uses one CPU core as 100%.',
  '', 'The browser verifies every byte before stopping the work clock. A block spans 10.667 ms. Timing overruns are scheduling observations in this synthetic pipeline. No audio device is active.', ''];
const report = { completed, summary: {}, verified: {
  accepted: sum(rows, r => r.receipts.accepted), cancelled: sum(rows, r => r.receipts.cancelled),
  probePulls: sum(rows, r => r.setup.creditGuest.pulls), probeCancels: sum(rows, r => r.setup.creditGuest.cancels),
  probeEchoes: sum(rows, r => r.setup.creditGuest.echoed),
  outputs: sum(rows, r => r.receipts.outputs), inputs: sum(rows, r => r.receipts.inputs),
  bytes: sum(rows, r => r.receipts.outputs) * 4096, retired: sum(rows, r => r.receipts.retired),
} };
for (const count of [16, 64, 128]) {
  const rs = rows.filter(r => r.count === count);
  const pairs = rs.filter(r => r.variant === 'web').map(web => ({
    web, rust: rs.find(r => r.pair === web.pair && r.variant === 'rust'),
  }));
  assert.equal(pairs.length, meta.repetitions);
  for (const { web, rust } of pairs) {
    assert.equal(Math.abs(web.trial - rust.trial), 1);
    assert.deepEqual(web.phases, rust.phases);
    assert.deepEqual(web.receipts, rust.receipts);
    assert.deepEqual(web.setup.creditGuest, rust.setup.creditGuest);
  }
  const group = report.summary[count] = {};
  lines.push('## ' + count + ' frames', '');
  for (const [mode, fields] of Object.entries({ start: startup, paced: { ...cost, ...pace }, burst: cost })) {
    const result = group[mode] = {};
    lines.push('### ' + mode, '',
      '| Metric | Web | Rust | Paired Δ | Paired Δ % | Lower | Δ Web first | Δ Rust first |',
      '|---|---:|---:|---:|---:|---:|---:|---:|');
    for (const [name, f] of Object.entries(fields)) {
      const m = result[name] = compare(pairs, mode, f);
      lines.push('| ' + [name, fmt(m.web), fmt(m.rust), fmt(m.delta), fmt(m.relative),
        m.lower + '/' + m.total, fmt(m.webFirst), fmt(m.rustFirst)].join(' | ') + ' |');
    }
    lines.push('');
  }
  group.totals = {};
  for (const key of ['web', 'rust']) {
    const phases = pairs.map(pair => pair[key].paced);
    const total = group.totals[key] = { chains: sum(phases, p => p.chains),
      late: sum(phases, p => p.late), over40: sum(phases, p => p.over40) };
    lines.push(key + ' completed ' + total.chains + ' paced chains. ' + total.late +
      ' ended over one block after their nominal due time and ' + total.over40 + ' took over 40 ms.', '');
  }
}
lines.push('All ' + report.verified.outputs + ' guest outputs matched byte-for-byte, including warmup. ' +
  report.verified.inputs + ' transferred inputs arrived. ' + report.verified.retired +
  ' sessions retired exactly once, including credit probes.', '',
  'Both hosts reported the same accepted work. Every probe guest attested to three accepted pulls, two held, one cancelled and one buffer returned with the sender detached. The host refused one extra pull, rejected a late result and withdrew one outstanding pull.', '');
writeFileSync(join(dir, 'results.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
writeFileSync(join(dir, 'results.md'), lines.join('\n'), { mode: 0o600 });
