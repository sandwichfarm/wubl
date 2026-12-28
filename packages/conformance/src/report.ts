import { bad, c, field, ok, section, skip, warn } from '@wubl/sdk/term';
import type { ConformanceReport } from './run.ts';

const bindings = { flow: 'standalone FLOW', napplet: 'over NAP-FLOW' };

/** The conformance report as wubl-branded terminal text. */
export function renderReport(r: ConformanceReport): string {
  const L: string[] = [];
  const m = r.module;
  L.push(section('module'));
  L.push(field('name', m ? c.bold(c.text(m.name)) : c.pink('unknown (no valid hello)')));
  if (m) {
    L.push(field('kind', m.role === 'instrument' ? c.blue('instrument') : c.green('effect')));
    L.push(field('protocol', c.text(m.protocol)));
    const extras = [m.voices ? `${m.voices.length} voices` : '', m.noteFx?.length ? `${m.noteFx.length} note fx` : '', m.sidechain ? 'sidechain' : '', m.samples ? 'samples' : '', m.performance ? 'performance' : '', m.reports ? 'reports' : '', m.surface ? `surface ${m.surface.w}×${m.surface.h}` : ''].filter(Boolean);
    L.push(field('declares', c.text(`${m.params.length} params · ${m.pages.length} pages${extras.length ? ' · ' + extras.join(' · ') : ''}`)));
  }
  L.push(field('artifact', `${c.text(r.artifact.path)} ${c.muted(`${(r.artifact.bytes / 1024).toFixed(1)} KiB · sha256 ${r.artifact.sha256.slice(0, 12)}…`)}`));

  L.push(section('wubl protocol · ' + bindings[r.protocol]));
  for (const k of r.wubl.checks) {
    const d = k.detail ? c.muted(` — ${k.detail}`) : '';
    L.push(k.ok ? ok(c.text(k.name)) : k.severity === 'warning' ? warn(c.text(k.name) + d) : bad(c.text(k.name) + d));
  }
  if (Number.isFinite(r.wubl.msPerBlock) && r.wubl.msPerBlock > 0) L.push(field('render', c.text(`${r.wubl.msPerBlock.toFixed(3)} ms / 512-frame block`) + c.muted(' (headless Chromium)')));

  L.push(section('napplet conformance · upstream'));
  const up = r.upstream;
  if ('skipped' in up) L.push(skip(`skipped: ${up.skipped}`));
  else if ('error' in up) L.push(bad(c.text('napplet-conformance did not run') + c.muted(` — ${up.error}`)));
  else {
    for (const k of up.checks) {
      if (k.status === 'pass') L.push(ok(c.text(k.title)));
      else if (k.status === 'skip') L.push(skip(`${k.title} (${k.detail ?? 'skipped'})`));
      else if (k.status === 'warn' || k.severity === 'warning') L.push(warn(c.text(k.title) + c.muted(k.detail ? ` — ${k.detail}` : '')));
      else L.push(bad(c.text(k.title) + c.muted(k.detail ? ` — ${k.detail}` : '')));
    }
    L.push(field('summary', c.muted(`${up.summary.passed} passed · ${up.summary.failed} failed · ${up.summary.skipped} skipped`)));
  }

  const wf = r.wubl.checks.filter((k) => !k.ok && k.severity === 'error').length;
  const ww = r.wubl.checks.filter((k) => !k.ok && k.severity === 'warning').length;
  L.push('');
  L.push(r.ok
    ? ` ${c.onOrange(' PASS ')} ${c.bold(c.text(`${m?.name ?? 'module'} is a wubl module`))}${ww ? c.muted(` · ${ww} warning${ww > 1 ? 's' : ''}`) : ''} ${c.muted(`· ${(r.ms / 1000).toFixed(1)} s`)}`
    : ` ${c.pink('■ FAIL')} ${c.bold(c.text(`not a wubl module yet`))} ${c.muted(`· ${wf} protocol failure${wf === 1 ? '' : 's'} · ${(r.ms / 1000).toFixed(1)} s`)}`);
  L.push('');
  return L.join('\n');
}
