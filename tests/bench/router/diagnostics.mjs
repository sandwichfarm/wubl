// Summarize the two diagnostic runs. Timing hooks mark these trials as
// profiled, so they cannot enter the uninstrumented capacity tables.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

function read(path) {
  const bytes = readFileSync(path);
  return (path.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString().trim();
}

function median(values, places) {
  assert(values.length && values.every(Number.isFinite));
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return ((sorted[mid] + sorted[Math.floor((values.length - 1) / 2)]) / 2).toFixed(places);
}

function line(values) {
  console.log('| ' + values.join(' | ') + ' |');
}

function paired(rows, key, arms) {
  const groups = arms.map(label => rows.filter(row => row[key] === label).sort((a, b) => a.trial - b.trial));
  const n = groups[0].length;
  assert(n && rows.length === n * arms.length);
  for (const group of groups) {
    assert.equal(group.length, n);
    group.forEach((row, i) => assert.equal(row.trial, i + 1, 'Missing or repeated trial'));
  }
  return groups;
}

function isolated(rows) {
  const arms = ['web', 'return-js', 'return-wasm', 'sized', 'full', 'alternate'];
  const groups = Map.groupBy(rows, r => [r.engine, r.version, r.kind, r.links].join(' / '));
  line(['Engine / version / message / links', 'Rounds', ...arms, 'Δ full vs web', 'Δ alternate vs full']);
  line(['---', ...Array(9).fill('---:')]);
  for (const [label, items] of groups) {
    assert.equal(new Set(items.map(item => item.iterations)).size, 1);
    const runs = paired(items, 'mode', arms).map(group => group.map(row => row.us));
    const delta = (a, b) => median(a.map((us, i) => us - b[i]), 3);
    const [web, , , , full, alternate] = runs;
    line([label, web.length, ...runs.map(run => median(run, 3)), delta(full, web), delta(alternate, full)]);
  }
}

function sample(row) {
  const { render, block } = row.routerTiming;
  const dispatch = packet => packet.totalMs - packet.sendMs;
  const perSecond = sum => 1000 * sum / row.elapsed;
  return {
    clean: row.cleanFromStart && !row.failed && !row.invalid.length,
    messages: render.messages + block.messages,
    render: dispatch(render) * 1000 / render.messages,
    block: dispatch(block) * 1000 / block.messages,
    dispatch: perSecond(dispatch(render) + dispatch(block)),
    prepare: perSecond(render.prepareMs + block.prepareMs),
    send: perSecond(render.sendMs + block.sendMs),
    cpu: row.cpu.pct,
  };
}

function playback(rows) {
  const groups = Map.groupBy(rows, r => [r.channel, r.version, r.N, r.secs].join(' / '));
  const arms = ['web', 'wasm', 'direct'];
  line(['Host / version / modules / seconds', 'Router', 'Clean', 'Messages', 'Request µs', 'Reply µs',
    'Dispatch ms/s', 'Prepare ms/s', 'Send ms/s', 'Δ dispatch ms/s', 'CPU %', 'Δ CPU pp']);
  line(['---', '---', ...Array(10).fill('---:')]);
  for (const [label, items] of groups) {
    const runs = paired(items, 'arm', arms).map(group => group.map(sample));
    runs.forEach((run, index) => {
      const med = key => median(run.map(r => r[key]), 2);
      const delta = key => index ? median(run.map((r, i) => r[key] - runs[0][i][key]), 2) : '—';
      const valid = run.filter(r => r.clean).length;
      line([label, arms[index], valid + '/' + run.length, run.reduce((n, r) => n + r.messages, 0),
        med('render'), med('block'), med('dispatch'), med('prepare'), med('send'),
        delta('dispatch'), med('cpu'), delta('cpu')]);
    });
  }
}

const [cost, profile] = process.argv.slice(2);
const { results } = JSON.parse(read(cost));
const rows = read(profile).split('\n').map(line => JSON.parse(line));
assert(results.length > 0 && rows.length > 0);
for (const row of rows) {
  assert(row.placement === 'main' && row.mode === 'lock' && row.throttle === 1 && row.experiment.PROFILE === '1');
  assert(row.cpu.complete && row.elapsed > 0);
  for (const packet of [row.routerTiming.render, row.routerTiming.block]) {
    assert(packet.messages > 0 && packet.messages === packet.deliveries);
  }
}
isolated(results);
console.log();
playback(rows);
