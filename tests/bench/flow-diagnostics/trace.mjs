import { distribution } from './plan.mjs';

// Chromium's nested memory counters overlap. Preserve each counter without summing the tree.
const allow = /^(gpu|iosurface|ioaccelerator|skia|malloc|shared_memory|partition_alloc|discardable|gpu\/(?:angle\/metal|dawn|buffers|shared_images|gl|gl\/textures|command_buffer|webgpu)|skia\/(?:gpu_resources|gpu|glyph_cache|resource_cache))$/;
const keys = ['size','allocated_objects_size','resident_size','effective_size','virtual_size',
  'nonpurgeable_size','purgeable_size','dirty_size','resident_swapped','swapped_out_size'];

function hex(value) {
  if (Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value !== 'string' || !/^(?:0x)?[0-9a-f]+$/i.test(value)) return null;
  const n = parseInt(value, 16);
  return Number.isSafeInteger(n) ? n : null;
}

function readAllocs(target, dump) {
  for (const [path, node] of Object.entries(dump.allocators ?? {})) {
    if (!allow.test(path)) continue;
    for (const key of keys) {
      const attr = node.attrs?.[key];
      const bytes = attr?.units === 'bytes' ? hex(attr.value) : null;
      if (bytes === null) continue;
      const bin = target[path] ??= {};
      // One requested dump. Contradictory duplicate values cannot be added.
      bin[key] = key in bin && bin[key] !== bytes ? null : bytes;
    }
  }
}

function collection(event, id, thread) {
  const bytes = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
  return {
    id, thread, kind:event.name, startUs:bytes(event.ts), durationMs:event.dur / 1000,
    before:bytes(event.args?.usedHeapSizeBefore), after:bytes(event.args?.usedHeapSizeAfter),
  };
}

// Roles come from the same PID and birth identities as the enclosing resource
// observation. An observed PID reuse makes the segment ambiguous, even if the
// renderer type happens to match. Never preserve raw process or thread IDs.
export function roleHistory() {
  const roles = new Map(), reused = new Set();
  function observe(current) {
    for (const [pid, row] of current) {
      if (roles.has(pid) && roles.get(pid).id !== row.id) reused.add(pid);
      roles.set(pid, row);
    }
    for (const pid of reused) roles.delete(pid);
    return { rows:[...current.values()], reused:reused.size };
  }
  return { roles, observe };
}

export function accumulator(roles) {
  const allocations = new Map(), gc = [], pending = new Map(), threads = new Map(), unknown = new Map();
  let truncated = false, malformed = 0;
  function collect(event, id, key) {
    if (gc.length >= 4096) { truncated = true; return; }
    if (!Number.isFinite(event.dur) || event.dur < 0) { malformed++; return; }
    if (!threads.has(key)) threads.set(key, 't'+(threads.size+1));
    gc.push(collection(event, id, threads.get(key)));
  }
  function label(pid) {
    if (!roles.has(pid) && !unknown.has(pid)) unknown.set(pid, 'unknown'+(unknown.size+1));
    return roles.get(pid)?.id ?? unknown.get(pid);
  }
  function consume(event) {
    const pid = Number(event.pid), key = pid + '-' + event.tid;
    const named = event.name === 'MinorGC' || event.name === 'MajorGC';
    if (!named && !event.args?.dumps && !pending.has(key)) return;
    const id = label(pid);
    if (event.args?.dumps) {
      const allocators = allocations.get(id) ?? {};
      readAllocs(allocators, event.args.dumps);
      if (Object.keys(allocators).length) allocations.set(id, allocators);
      return;
    }
    if (event.ph === 'X' && named) return collect(event, id, key);
    const stack = pending.get(key) ?? [];
    if (event.ph === 'B') {
      stack.push(named ? { name:event.name, ts:event.ts, args:event.args } : null);
      pending.set(key, stack);
    }
    if (event.ph !== 'E') return;
    const start = stack.pop();
    if (!stack.length) pending.delete(key);
    if (start) {
      collect({ ...start, dur:event.ts-start.ts, args:{ ...start.args, ...event.args } }, id, key);
    } else if (named) malformed++;
  }
  function result() {
    return {
      counters:allocations.size ? Object.fromEntries(allocations) : null,
      observedGC:gc.length ? gc : null, gcDurationMs:distribution(gc.map(g => g.durationMs)),
      truncated, unmatched:pending.size, malformed, unknown:unknown.size,
    };
  }
  return { consume, result };
}

export async function beginTrace(cdp, roles) {
  const { consume, result } = accumulator(roles);
  const onData = batch => batch.value.forEach(consume);
  cdp.on('Tracing.dataCollected', onData);
  let onDone;
  const done = new Promise(resolve => { onDone = resolve; });
  cdp.once('Tracing.tracingComplete', onDone);
  const ok = await cdp.send('Tracing.start', {
    transferMode:'ReportEvents',
    traceConfig:{ includedCategories:['v8','disabled-by-default-memory-infra'], excludedCategories:['*'],
      traceBufferSizeInKb:65_536, memoryDumpConfig:{ triggers:[] } },
  }).then(() => true, () => false);
  return async requestDump => {
    let timeout;
    try {
      if (!ok) return { complete:false, enabled:false };
      const dump = requestDump ? await cdp.send('Tracing.requestMemoryDump', {
        deterministic:false, levelOfDetail:'detailed',
      }).catch(() => null) : null;
      await cdp.send('Tracing.end');
      const end = await Promise.race([done, new Promise(r => { timeout = setTimeout(() => r(null), 8000); })]);
      const trace = result();
      return {
        ...trace, memoryDump:dump?.success ?? null, lost:end?.dataLossOccurred ?? null,
        complete:end?.dataLossOccurred === false && !trace.truncated && !trace.unmatched &&
          !trace.unknown && !trace.malformed,
      };
    } finally {
      clearTimeout(timeout);
      cdp.off('Tracing.dataCollected', onData);
      cdp.off('Tracing.tracingComplete', onDone);
    }
  };
}

// Close a short trace before Chromium can overwrite the original 34 s buffer.
// Report exact observed windows and collection gaps. No extrapolation to a GC
// rate or imputation of unseen collections between these segments.
export function summarizeTrace(segments, reused) {
  const last = segments.at(-1), durations = [];
  for (const part of segments) for (const gc of part.observedGC ?? []) durations.push(gc.durationMs);
  return {
    segments, counters:last?.counters ?? null, memoryDump:last?.memoryDump ?? null,
    complete:segments.length === 4 && !reused && segments.every(s => s.complete && s.endMs > s.startMs),
    observedMs:segments.reduce((n,s) => n+s.endMs-s.startMs, 0), gcDurationMs:distribution(durations),
  };
}
