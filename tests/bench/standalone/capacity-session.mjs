import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { GraphRecorder } from './capacity-graph.mjs';
import { packGraph } from './capacity-columns.mjs';
import { createSink } from './capacity-sink.mjs';
import { replayObservation } from './capacity-observation.mjs';
import { armWeb, markWeb, readWeb } from './web/web-reader.mjs';
import { readNative, removeNative } from './native/read.mjs';
import { phases } from './capacity-windows.mjs';

const sessions = new WeakMap();

// Installed before replacing the project. Count the new handles independently
// of their guest messages. Keep the treatment fixed for the entire page.
function configure(config) {
  const { count, seconds, relay, workerMode } = config;
  // Policy runs must execute the exact production threshold. The replay
  // separately checks that the result matches the approved placement rule.
  const alternate = { main:Infinity, 'force-four':16 }[workerMode];
  const st = window.__wubl.studio, old = new Set(st.devices.values());
  const began = performance.now(), reports = new Map(), generations = new Map();
  let selected = [], ready, stopped = false;
  function observe() {
    let streaming = 0;
    for (const [id, session] of st.devices) {
      const reused = old.has(session);
      if (reused && ['chains','markers'].includes(config.fixture)) continue;
      const { status } = session.info;
      let report = reports.get(id);
      if (!report || generations.get(id) !== session) {
        report = { reused, mounted:performance.now()-began, attempts:(report?.attempts ?? 0)+1 };
        reports.set(id, report);
        generations.set(id, session);
      }
      report.status = status;
      if (status === 'streaming') {
        report.streaming ??= performance.now()-began;
        streaming++;
      }
    }
    if (streaming === count && st.devices.size === count) ready ??= performance.now()-began;
  }
  const unsubscribe = st.subscribe(observe);
  function seal() {
    if (stopped) throw Error('Double admission');
    stopped = true;
    unsubscribe();
    observe();
    const pins = [];
    for (const [id, { handle }] of st.devices) {
      if (handle.processingWorkerHash) {
        pins.push({ id, index:selected.indexOf(id), hash:handle.hash, script:handle.processingWorkerHash });
      }
    }
    const records = [...st.devices.keys()].map(id => reports.get(id) ?? { reused:true });
    return { selected, pins:pins.sort((a,b) => a.index-b.index), records,
      readyMs:ready ?? null, elapsedMs:performance.now()-began, timeOrigin:performance.timeOrigin };
  }
  const trial = Object.freeze({ count, seconds, active:true, alternate, relay, seal,
    planned(ids) { if (!stopped) selected = ids.slice(); },
  });
  Object.defineProperty(window,'__flowTrial',{ value:trial });
  return performance.timeOrigin;
}

function treatment(options) {
  const { arm, count, seconds, fixture } = options;
  const workerMode = options.workerMode ?? process.env.FLOW_WORKER_MODE ?? 'main';
  assert.match(workerMode,/^(main|policy|force-four)$/);
  assert.match(fixture,/^(chains|workload|input|markers)$/);
  assert.match(arm,/^[ABCDEFIWMPR]$/);
  const relay = process.env.FLOW_MATRIX === '1' && process.env.ARM === 'R' && process.env.FLOW_RELAY === '1';
  assert.equal(arm === 'R', relay, 'Relay requires the dedicated R treatment');
  const native = process.env.TARGET === 'desktop';
  return { arm, count, seconds, fixture, relay, workerMode, native };
}

export async function setupObservation(session, options) {
  assert(!sessions.has(session));
  const config = treatment(options);
  const dir = options.dir ?? process.env.TEST_RUN_DIR;
  const timeOrigin = await session.page.evaluate(configure, config);
  sessions.set(session, { config, options, dir, timeOrigin, marks:{} });
}

export async function sealAdmission(session) {
  const s = sessions.get(session);
  s.admission ??= await session.page.evaluate(() => globalThis.__flowTrial.seal());
  return s.admission;
}

export async function startObservation(session) {
  const s = sessions.get(session);
  const { page } = session;
  // Only the fixed local recorder source is evaluated. Runtime values cross
  // Playwright's structured value boundary, never a generated script literal.
  await sealAdmission(session);
  await page.evaluate(`void (globalThis.__flowGraph = new (${GraphRecorder})())`);
  if (!s.config.native) {
    await armWeb(page, { seconds:Math.max(32, Math.ceil(s.config.seconds+20)), lanes:73,
      captureFrames:s.options.captureFrames ?? 240000 });
  }
}

export async function boundary(session, name) {
  const { config, marks, options } = sessions.get(session);
  assert.equal(name, phases[Object.keys(marks).length], 'Invalid playback phase');
  const nodeMs = performance.now();
  const [stamp, web] = await Promise.all([
    session.page.evaluate(name => globalThis.__flowGraph.mark(name), name),
    config.native ? null : markWeb(session.page, name),
  ]);
  const context = { nodeMs, pageMs:stamp.pageMs, frame:web?.frame ?? stamp.frame };
  if (name === (options.t15On ?? 'steady-start') && options.t15) context.t15 = true;
  const before = performance.now();
  await session.mark?.(name, context);
  return marks[name] = { ...stamp, web, nodeMs, before, after:performance.now() };
}

export async function endObservation(session) {
  const s = sessions.get(session);
  const snapshot = await session.page.evaluate(() => globalThis.__flowGraph.freeze());
  s.graph = packGraph({ ...snapshot, marks:s.marks });
  s.sink = createSink({ graph:s.graph, native:s.config.native, onQuantum:s.options.onQuantum });
  if (!s.config.native) s.receipt = await readWeb(session.page, s.sink);
}

async function persist(dir, file, value) {
  await mkdir(dir, {recursive:true});
  await writeFile(join(dir, file), JSON.stringify(value) + '\n', {flag:'wx',flush:true});
}

async function retainFailure(s, reason) {
  const files = [];
  if (s.config.native) {
    const base = process.env.FLOW_NATIVE_OBSERVER;
    const prefix = basename(base) + '.';
    for (const entry of await readdir(dirname(base), {withFileTypes:true})) {
      if (!entry.isFile() || !entry.name.startsWith(prefix) || !/^\d+\.bin$/.test(entry.name.slice(prefix.length))) continue;
      const hash = createHash('sha256');
      let bytes = 0;
      for await (const chunk of createReadStream(join(dirname(base),entry.name))) {
        hash.update(chunk);
        bytes += chunk.length;
      }
      files.push({bytes, sha256:hash.digest('hex')});
    }
  }
  await persist(s.dir, 'graph-failed.json', {reason, files, config:s.config,
    marks:s.marks, admission:s.admission, graph:s.graph, receipt:s.receipt});
}

async function reduce(s) {
  const { config, admission, graph, sink, dir } = s;
  if (!graph || !sink) throw Error('Playback did not reach observation drain');
  if (config.native) s.receipt = readNative(process.env.FLOW_NATIVE_OBSERVER, sink, s);
  const record = { version:2, config, admission, graph, sink:sink.result(), receipt:s.receipt };
  const observation = replayObservation(record);
  await persist(dir, 'graph.json', record);
  if (config.native) removeNative(s.receipt);
  return observation;
}

export async function finishObservation(session) {
  const s = sessions.get(session);
  sessions.delete(session);
  try {
    return await reduce(s);
  } catch (error) {
    await retainFailure(s, String(error.message));
    throw error;
  }
}

// A launch that never reached Play has no graph exposure. Preserve its native
// census, timing and signal evidence without admitting an empty playback row.
export async function abandonedObservation(session, reason) {
  const s = sessions.get(session);
  if (!s) return;
  sessions.delete(session);
  if (!s.config.native || Object.hasOwn(s.marks, 'play')) return retainFailure(s,reason);
  let admitted = 0, rejected = 0, signal = 0, clips = 0, gainEvents = 0;
  const counters = {
    admit({status}) { if (status === 'accepted') admitted++; else rejected++; },
    gains() { gainEvents++; },
    quantum(q) { signal += q.frames - q.silent; clips += q.clips; },
  };
  try {
    const receipt = readNative(process.env.FLOW_NATIVE_OBSERVER, counters, s);
    await persist(s.dir, 'native-aborted.json', {
      reason, ranPlayback:false, admission:s.admission, receipt, admitted, rejected, signal, clips, gainEvents,
    });
    removeNative(receipt);
  } catch (error) {
    await retainFailure(s, String(error.message));
    throw error;
  }
}
