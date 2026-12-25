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
      bin[key] = (bin[key] ?? 0) + bytes;
    }
  }
}

function collection(event, id) {
  const bytes = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
  return {
    id, kind:event.name, durationMs:event.dur / 1000,
    before:bytes(event.args?.usedHeapSizeBefore), after:bytes(event.args?.usedHeapSizeAfter),
  };
}

export function accumulator(roles) {
  const allocations = new Map(), gc = [], pending = new Map();
  let truncated = false;
  function collect(event, id) {
    if (gc.length >= 100_000) { truncated = true; return; }
    if (!Number.isFinite(event.dur) || event.dur < 0) return;
    gc.push(collection(event, id));
  }
  function consume(event) {
    const process = roles.get(Number(event.pid));
    if (!process) return;
    const { id } = process;
    if (event.args?.dumps) {
      const allocators = allocations.get(id) ?? {};
      readAllocs(allocators, event.args.dumps);
      if (Object.keys(allocators).length) allocations.set(id, allocators);
      return;
    }
    const key = id + '-' + event.tid;
    const named = event.name === 'MinorGC' || event.name === 'MajorGC';
    if (event.ph === 'X' && named) return collect(event, id);
    if (event.ph === 'B' && named) pending.set(key, { name:event.name, ts:event.ts, args:event.args });
    if (event.ph === 'E' && pending.has(key) && (named || event.args?.usedHeapSizeAfter !== undefined)) {
      const start = pending.get(key);
      pending.delete(key);
      collect({ name:start.name, dur:event.ts-start.ts, args:{ ...start.args, ...event.args } }, id);
    }
  }
  function result() {
    const counters = Object.fromEntries(allocations);
    return {
      counters:Object.keys(counters).length ? counters : null,
      observedGC:gc.length ? gc : null, gcDurationMs:distribution(gc.map(g => g.durationMs)),
      truncated, unmatched:pending.size,
    };
  }
  return { consume, result };
}

export async function beginTrace(cdp, roles) {
  const { consume, result } = accumulator(roles);
  const onData = batch => batch.value.forEach(consume);
  cdp.on('Tracing.dataCollected', onData);
  const done = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
  const ok = await cdp.send('Tracing.start', {
    transferMode:'ReportEvents',
    traceConfig:{ includedCategories:['v8','disabled-by-default-memory-infra'], excludedCategories:['*'],
      traceBufferSizeInKb:65_536, memoryDumpConfig:{ triggers:[] } },
  }).then(() => true, () => false);
  return async () => {
    let timeout;
    try {
      if (!ok) return null;
      const dump = await cdp.send('Tracing.requestMemoryDump', {
        deterministic:false, levelOfDetail:'detailed',
      }).catch(() => null);
      await cdp.send('Tracing.end');
      const end = await Promise.race([done, new Promise(r => { timeout = setTimeout(() => r(null), 8000); })]);
      const trace = result();
      return {
        ...trace, memoryDump:dump?.success ?? null, lost:end?.dataLossOccurred ?? null,
        complete:!!end && !end.dataLossOccurred && !trace.truncated && !trace.unmatched,
      };
    } finally {
      clearTimeout(timeout);
      cdp.off('Tracing.dataCollected', onData);
    }
  };
}
