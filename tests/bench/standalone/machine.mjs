import { spawnSync } from 'node:child_process';
import { cpus, freemem, loadavg, uptime } from 'node:os';

function probe(key, run) {
  const r = run('/usr/bin/pmset', ['-g', key], {
    encoding:'utf8', timeout:1200, maxBuffer:8192, env:{ LC_ALL:'C' },
  });
  return r.status === 0 ? r.stdout : null;
}

// Keep pmset output out of public results. Battery serials and process
// details are irrelevant to the comparison. Unavailable data stays null.
export function powerSnapshot(read) {
  const source = read('batt')?.match(/drawing from '([^']+)'/)?.[1];
  const thermal = read('therm');
  const limits = thermal?.match(/(?:CPU|GPU|IO)_\w+\s*=\s*\d+/g) ?? [];
  const warnings = thermal?.split('\n').filter(line => /warning/i.test(line) && !/no .*warning/i.test(line));
  return {
    power:source === 'AC Power' ? 'ac' : source === 'Battery Power' ? 'battery' : null,
    thermalWarnings:thermal ? warnings.length : null,
    limits:thermal ? limits : null,
  };
}

export function machine({ platform = process.platform, run = spawnSync } = {}) {
  const cpu = { totalMs:0, busyMs:0 };
  for (const { times } of cpus()) {
    const total = Object.values(times).reduce((a,b) => a+b, 0);
    cpu.totalMs += total;
    cpu.busyMs += total-times.idle;
  }
  return {
    at:new Date().toISOString(), uptimeSec:uptime(), load:loadavg(), freeBytes:freemem(), cpu,
    ...powerSnapshot(platform === 'darwin' ? key => probe(key,run) : () => null),
  };
}

export function busyPct(before, after) {
  const total = after.cpu.totalMs-before.cpu.totalMs;
  const busy = after.cpu.busyMs-before.cpu.busyMs;
  return total > 0 && busy >= 0 && busy <= total ? 100*busy/total : null;
}
