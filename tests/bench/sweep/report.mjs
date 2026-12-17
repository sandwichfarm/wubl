// Markdown table from a sweep jsonl: node tests/bench/sweep/report.mjs test-results/sweep/sweep.jsonl
import { readFileSync } from 'node:fs';
const rows = readFileSync(process.argv[2] ?? 'test-results/sweep/sweep.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const med = (v) => { const s = v.filter((x) => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const f = (x, d = 1) => (x == null ? '–' : x.toFixed(d));
const Ns = [...new Set(rows.map((r) => r.N))].sort((a, b) => a - b);
console.log('| modules | arm | n | shell main thread ms/s | renderer total ms/s | runtime worker ms/s (msg/s) | reply p99 ms | xruns | bad s | streaming |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const N of Ns) for (const arm of ['A', 'B', 'C']) {
  const g = rows.filter((r) => r.N === N && r.arm === arm);
  if (!g.length) continue;
  const w = g.map((r) => r.worker).filter(Boolean);
  console.log(`| ${N} | ${arm} | ${g.length} | ${f(med(g.map((r) => r.renderer.mainMsPerSec)), 0)} | ${f(med(g.map((r) => r.renderer.allMsPerSec)), 0)} | ${w.length ? `${f(med(w.map((x) => x.busyMsPerSec)))} (${med(w.map((x) => x.msgPerSec))})` : '–'} | ${f(med(g.map((r) => r.reply.p99)))} | ${g.map((r) => r.xruns).join('/')} | ${g.map((r) => r.badSeconds).join('/')} | ${g.map((r) => r.streaming).join('/')} |`);
}
const bad = rows.filter((r) => r.arm === 'C' && r.placement !== 'worker');
if (bad.length) console.log('\nWARNING: C rows not in worker placement:', bad.length);
const builtOff = rows.filter((r) => r.built.modules !== r.N || r.readyErr);
if (builtOff.length) console.log('\nNote: rows whose build differs from N or failed ready:', builtOff.map((r) => `${r.arm}/${r.N}/t${r.trial}:${r.built.modules}${r.readyErr ? ' READYERR' : ''}`).join(', '));
