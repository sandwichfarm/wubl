import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { chromium, _electron as electron } from 'playwright';
import { driverClock } from './process-exposure.mjs';
import { processLink } from './process-link.mjs';
import { marks, counters } from './process-marks.mjs';
import { writeProcess } from './process-report.mjs';
import { effectiveFlags, publicFlags } from './process-flags.mjs';

export function trackResources(mode) {
  return process.env.FLOW_MATRIX === '1' && mode !== 'off';
}

function launchSettings({ options, link }) {
  return {
    ...options,
    chromiumSandbox:true,
    executablePath:join(import.meta.dirname, 'process-launch.py'),
    env:{ ...process.env, ...options.env, ...link.env },
  };
}

function launchRecord({ host, resourceMode, options, steadyMs }) {
  return {
    type:'session', host, mode:resourceMode, nativeCheck:true, node:process.version, steadyMs,
    flags:publicFlags(options.args),
  };
}

// A dedicated parent inherits the existing Playwright pipes, starts the actual
// binary and owns its wait4 receipt. The observer never runs inside the app.
export async function openMeasuredBrowser({
  host, options, dir = process.env.TEST_RUN_DIR, resourceMode = 'full',
  steadyMs = Number(process.env.FLOW_STEADY_MS) || null,
}) {
  assert.equal(process.platform, 'darwin');
  assert.ok(isAbsolute(dir) && ['full','boundary'].includes(resourceMode));
  assert.ok(['web','desktop'].includes(host) && options.args.includes('--mute-audio'));
  assert.ok(!options.args.some(arg => /^--(?:no-sandbox|disable-web-security)(=|$)/.test(arg)));
  const desktop = host === 'desktop';
  const binary = desktop ? options.executablePath : chromium.executablePath();
  const clock = driverClock();
  const driver = {start:clock()};
  const link = await processLink({dir, mode:resourceMode, binary, host});
  const file = join(dir, 'process/marks.jsonl');
  const append = row => {
    if (row.name) row.driver = clock();
    appendFileSync(file, JSON.stringify(row)+'\n', {mode:0o600});
  };
  let controller, measurements, runtime = null, flags = null, closing;
  async function finish() {
    driver.closing = clock();
    const stopped = await Promise.allSettled([measurements?.close()]);
    const exited = await Promise.allSettled([controller?.close()]);
    const linked = await link.close().catch(() => false);
    const clean = [...stopped,...exited].every(record => record.status === 'fulfilled');
    driver.closed = clock();
    append({type:'close', linked, clean, runtime, flags, driver});
    return writeProcess(dir);
  }
  const close = () => (closing ??= finish());
  try {
    append(launchRecord({host, resourceMode, options, steadyMs}));
    driver.launching = clock();
    controller = await (desktop ? electron : chromium).launch(launchSettings({options,link}));
    driver.connected = clock();
    const {pid,args} = await link.connect();
    driver.enrolled = clock();
    const handles = desktop ? {app:controller} : {browser:controller};
    flags = effectiveFlags(args);
    runtime = desktop
      ? await controller.evaluate(() => process.versions.electron+' / '+process.versions.chrome)
      : controller.version();
    return {
      ...handles, pid, version:runtime, close,
      async attach(page) {
        assert.ok(!measurements, 'Only one measured page per fresh launch');
        const clocks = await counters({...handles, page});
        measurements = marks({link, clocks, append});
        await measurements.mark('launch');
      },
      mark:(...args) => measurements.mark(...args),
      processRoles:() => measurements.processRoles(),
    };
  } catch (error) {
    await close().catch(() => { /* Preserve the original launch failure and any partial files. */ });
    throw error;
  }
}
