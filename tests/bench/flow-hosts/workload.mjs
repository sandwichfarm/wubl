const size = 512;
const period = 1000 * size / 48000;

function stats(values) {
  values.sort();
  const at = p => values[Math.max(0, Math.ceil(values.length * p / 100) - 1)];
  return { p50: at(50), p95: at(95), p99: at(99), max: at(100) };
}

// Recompute every sample independently. A lossy conversion, stale block or
// incorrect routing fails the round even when the frame count is unchanged.
function verify(data, slot, t0, check) {
  const pcm = data?.pcm;
  check(data?.type === 'block' && data.t0 === t0 && data.frames === size &&
    pcm instanceof Float32Array && pcm.length === size * 2 && pcm.byteOffset === 0 &&
    pcm.buffer.byteLength === 4096, 'invalid block');
  const words = new Uint32Array(pcm.buffer);
  const k = slot.index * 104729 + t0 * 13;
  const prefix = slot.effect ? 0xbe000000 : 0x3e000000;
  for (let i = 0; i < words.length; ++i) {
    if (words[i] !== prefix + ((k + i * 19) & 0x007fffff)) {
      throw new Error('sample mismatch ' + [slot.id, t0, i].join('/'));
    }
  }
  return pcm;
}

function series(chains, batches, paced) {
  const times = () => new Float64Array(chains);
  return { source: times(), effect: times(), chain: times(),
    ...(paced ? { scheduler: new Float64Array(batches), presentation: times() } : {}) };
}

export function workload(slots, check, fail) {
  const lanes = slots.length / 2;
  let sequence = 0;
  let last;
  async function measure({ mode, batches }) {
    const paced = mode === 'paced';
    check((paced || mode === 'burst') && Number.isSafeInteger(batches) && batches > 0, 'bad mode');
    const first = sequence;
    sequence += batches;
    const chains = batches * lanes;
    const samples = series(chains, batches, paced);
    const completion = Promise.withResolvers();
    let received = 0, dispatched = 0, transferred = 0, late = 0, over40 = 0, slow = 0, peak = 0;
    let perSlot = 0;
    function request(slot, block, input) {
      const { batch, t0 } = block;
      const events = input || batch % 8 ? [] : [{ kind: 'on', t: t0, note: 60, vel: 0.75 }];
      const payload = { type: 'render', t0, frames: size, events, bpm: 120, playing: true };
      if (input) payload.input = input;
      const { handle, pending } = slot;
      block.sent = performance.now();
      if (!input) block.began = block.sent;
      const id = handle.pull(t0, size, payload, input ? { transfer: [input.buffer] } : undefined);
      check(id && !pending.has(id), 'reservation refused or duplicate ID');
      pending.set(id, block);
      if (input) {
        check(input.buffer.byteLength === 0, 'input not transferred');
        ++transferred;
      }
      ++slot.expected;
      peak = Math.max(peak, ++dispatched - received);
      perSlot = Math.max(perSlot, pending.size);
    }
    function source(index, batch, due) {
      request(slots[2 * index], { t0: (batch + first) * size, batch, due });
    }
    function receive(slot, result) {
      const { pending, index } = slot;
      const block = pending.get(result.id);
      check(block && pending.delete(result.id), 'unsolicited or duplicate result');
      const pcm = verify(result.payload, slot, block.t0, check);
      const now = performance.now();
      const ordinal = block.batch * lanes + index;
      ++received;
      if (!slot.effect) {
        samples.source[ordinal] = now - block.sent;
        request(slots[index * 2 + 1], block, pcm);
        return;
      }
      samples.effect[ordinal] = now - block.sent;
      samples.chain[ordinal] = now - block.began;
      if (now - block.began > period) ++slow;
      if (paced) {
        const elapsed = samples.presentation[ordinal] = now - block.due;
        if (elapsed > period) ++late;
        if (elapsed > 40) ++over40;
      } else if (block.batch + 1 < batches) {
        source(index, block.batch + 1);
      }
      if (received === chains * 2) completion.resolve(performance.now());
    }
    function offer(batch) {
      const due = started + period * batch;
      if (paced) samples.scheduler[batch] = performance.now() - due;
      for (let i = 0; i < lanes; ++i) source(i, batch, due);
      if (paced && batch + 1 < batches) {
        setTimeout(() => {
          try { offer(batch + 1); } catch (error) { fail(error); }
        }, Math.max(0, due + period - performance.now()));
      }
    }
    for (const slot of slots) slot.receive = r => receive(slot, r);
    const started = performance.now();
    offer(0);
    const end = await completion.promise;
    check(received === dispatched && received === 2 * chains && transferred === chains, 'incorrect totals');
    for (const slot of slots) {
      check(!slot.pending.size, 'pending work');
      slot.receive = () => fail('late delivery');
    }
    const ms = end - started;
    last = { mode, ms, batches, lanes, chains, replies: received, transferred,
      bytesVerified: received * 4096, repliesPerSecond: received * 1000 / ms,
      peak, perSlot, slow, late: paced ? late : null, over40: paced ? over40 : null, samples };
  }
  function summary() {
    // The application does not read the credit getter per operation.
    // Summary runs after all CPU samples. Check every exposed handle here.
    for (const slot of slots) check(slot.handle.outstanding === 0, 'unreleased credit');
    const { samples, ...result } = last;
    last = null;
    return { ...result, msStats: Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, stats(v)])) };
  }
  return { measure, summary };
}
