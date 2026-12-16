// The bench report: one JSON object (every run, as recorded) and a markdown rendering of it. Pure.

export const STUB_LABEL = 'STUB SELF-TEST: scripted replies from a local stub, not a model. These numbers measure the plumbing, not any model. Not a measurement.';

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Per provider · model · variant: how the runs went on average. */
export function summarise(runs) {
  const groups = new Map();
  for (const r of runs) {
    const k = `${r.provider}\u0000${r.model}\u0000${r.variant}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  return [...groups.values()].map((rs) => {
    const done = rs.filter((r) => r.ok);
    const input = done.reduce((n, r) => n + r.tokens.input, 0), cacheRead = done.reduce((n, r) => n + r.tokens.cacheRead, 0);
    const costs = done.map((r) => r.cost?.usd).filter((c) => typeof c === 'number');
    return {
      provider: rs[0].provider, model: rs[0].model, variant: rs[0].variant,
      runs: rs.length, failed: rs.length - done.length,
      meanScore: mean(done.map((r) => r.score?.score ?? 0)),
      meanInput: mean(done.map((r) => r.tokens.input)), meanOutput: mean(done.map((r) => r.tokens.output)),
      cacheReadShare: input ? cacheRead / input : null,
      meanCostUsd: costs.length === done.length && costs.length ? mean(costs) : null,
      meanToolCalls: mean(done.map((r) => r.toolCalls)),
      meanSeconds: mean(done.map((r) => r.ms / 1000)),
      honoured: done.filter((r) => r.variantHonoured).length,
      mediaDelivered: done.filter((r) => r.media.images + r.media.audio > 0).length,
      audioWithheld: done.filter((r) => r.media.audioWithheld > 0).length,
    };
  });
}

/** The report object written as <timestamp>.json. `skipped` is a reason string when nothing ran. */
export function buildReport({ startedAt, finishedAt, stub = false, skipped = null, targets = [], tasks = [], variants = [], repeats = 1, runs = [], prices = {}, notes = [] }) {
  return {
    kind: 'wubl-real-model-bench',
    version: 1,
    startedAt, finishedAt,
    stub,
    ...(stub ? { label: STUB_LABEL } : {}),
    skipped,
    ran: runs.length > 0,
    config: { targets: targets.map(({ provider, model }) => ({ provider, model })), tasks, variants, repeats },
    prices,
    notes,
    summary: summarise(runs),
    runs,
  };
}

const f = (x, d = 0) => (x === null || x === undefined || Number.isNaN(x) ? '–' : Number(x).toFixed(d));
const usd = (x) => (x === null || x === undefined ? 'unpriced' : `$${x < 0.01 ? x.toFixed(4) : x.toFixed(3)}`);
const pct = (x) => (x === null || x === undefined ? '–' : `${Math.round(x * 100)}%`);
const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function renderMarkdown(rep) {
  const L = [];
  L.push(`# wubl real-model bench · ${rep.startedAt}`, '');
  if (rep.stub) L.push(`> **${STUB_LABEL}**`, '');
  if (rep.skipped) {
    L.push(`**No run happened.** ${rep.skipped}`, '', 'There are no results in this report.', '');
    return L.join('\n');
  }
  L.push(`Targets: ${rep.config.targets.map((t) => `${t.provider}:${t.model}`).join(', ') || 'none'} · tasks: ${rep.config.tasks.join(', ')} · variants: ${rep.config.variants.join(', ')} · repeats: ${rep.config.repeats}`, '');
  for (const n of rep.notes ?? []) L.push(`- ${n}`);
  if (rep.notes?.length) L.push('');
  L.push('## Summary', '', '| provider | model | variant | runs | failed | score | in tok | out tok | cache read | cost/run | tools | s | variant followed | media reached model | audio withheld |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const s of rep.summary) {
    L.push(`| ${esc(s.provider)} | ${esc(s.model)} | ${s.variant} | ${s.runs} | ${s.failed} | ${f(s.meanScore, 2)} | ${f(s.meanInput)} | ${f(s.meanOutput)} | ${pct(s.cacheReadShare)} | ${usd(s.meanCostUsd)} | ${f(s.meanToolCalls, 1)} | ${f(s.meanSeconds, 1)} | ${s.honoured}/${s.runs - s.failed} | ${s.mediaDelivered}/${s.runs - s.failed} | ${s.audioWithheld}/${s.runs - s.failed} |`);
  }
  L.push('', '## Runs', '', '| # | task | provider:model | variant | ok | score | in | out | cache r/w | cost | calls | renders | images | audio | s | notes |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rep.runs) {
    const served = (r.servedModels ?? []).filter((m) => m !== r.model);
    const notes = [r.error, served.length ? `served by ${served.join(', ')}` : '', r.media.rejected ? `${r.media.rejected} media refused` : '', r.score?.stale ? 'stale render' : '', r.variantHonoured ? '' : 'variant not followed', ...(r.providerErrors ?? []).map((e) => `${e.status}: ${e.message}`)].filter(Boolean).join('; ');
    L.push(`| ${r.order} | ${r.task} | ${esc(`${r.provider}:${r.model}`)} | ${r.variant} | ${r.ok ? 'yes' : 'no'} | ${r.score ? `${f(r.score.score, 2)} (${r.score.met}/${r.score.of})` : '–'} | ${r.tokens.input} | ${r.tokens.output} | ${r.tokens.cacheRead}/${r.tokens.cacheWrite} | ${r.cost ? `${usd(r.cost.usd)}${r.cost.source === 'reported' ? ' (reported)' : ''}` : '–'} | ${r.toolCalls} | ${r.renders} | ${r.media.images}${r.media.imagesWithheld ? ` (+${r.media.imagesWithheld} withheld)` : ''} | ${r.media.audio}${r.media.audioWithheld ? ` (+${r.media.audioWithheld} withheld)` : ''} | ${f(r.ms / 1000, 1)} | ${esc(notes)} |`);
  }
  L.push('', '## Criteria', '');
  for (const r of rep.runs) {
    if (!r.score) continue;
    L.push(`- **#${r.order} ${r.task} · ${esc(`${r.provider}:${r.model}`)} · ${r.variant}**: ${r.score.criteria.map((c) => `${c.ok ? 'met' : 'missed'} ${c.id} = ${c.value ?? 'n/a'} (${c.target})${c.note ? ` [${c.note}]` : ''}`).join('; ')}`);
  }
  L.push('', 'Costs are estimates from the price table in the JSON (approximate; "reported" means the provider stated the charge). Runs share a cache within the prompt-cache lifetime: later runs of the same model can read what earlier ones wrote, so `order` matters.', '');
  return L.join('\n');
}
