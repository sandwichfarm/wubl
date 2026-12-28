import assert from 'node:assert/strict';

// Acid alternates channels at 120 BPM. Each Saturate insert changes its
// output gain by 18 dB between notes, in opposite directions. A demo song,
// a missing channel or a dry bypass must not pass as mixed FLOW playback.
function pulses(samples, rate) {
  const width = Math.round(rate / 40); // 25 ms windows
  const events = [];
  for (let frame = 0; frame + width <= samples.length / 2; frame += width) {
    let left = 0;
    let right = 0;
    for (let i = frame * 2; i < (frame + width) * 2; i += 2) {
      left += samples[i] ** 2;
      right += samples[i + 1] ** 2;
    }
    const level = Math.max(left, right);
    // At least -50 dBFS and 30 dB of separation from the other channel.
    if (level < width * 1e-5 || level < Math.min(left, right) * 1000) continue;
    const side = left > right ? 'L' : 'R';
    const previous = events.at(-1);
    if (!previous || previous.side !== side || frame > previous.last + 2 * width) {
      events.push({ side, frame, last: frame, windows: 0, peak: 0 });
    }
    const event = events.at(-1);
    event.last = frame;
    event.windows++;
    event.peak = Math.max(event.peak, level / width);
  }
  // Ignore isolated clicks. Require at least 100 ms of sound per note.
  return events.filter(event => event.windows >= 4).slice(0, 4);
}

export function flowSignal(samples, rate) {
  assert.ok(rate === 44100 || rate === 48000, 'expected a 44.1 or 48 kHz capture');
  assert.ok(samples.length % 2 === 0 && samples.every(Number.isFinite), 'expected finite stereo PCM');
  const notes = pulses(samples, rate);
  assert.deepEqual(notes.map(note => note.side), ['L', 'R', 'L', 'R'], 'missing FLOW channel sequence');
  const starts = notes.map(note => Math.round(note.frame * 1000 / rate));
  for (let i = 1; i < starts.length; i++) {
    const gap = starts[i] - starts[i - 1];
    assert.ok(gap >= 425 && gap <= 575, `expected a beat between FLOW notes, got ${gap} ms`);
  }
  const gain = (loud, quiet) => +(10 * Math.log10(notes[loud].peak / notes[quiet].peak)).toFixed(1);
  const changes = [gain(0, 2), gain(3, 1)];
  for (const db of changes) assert.ok(db >= 15 && db <= 21, `expected an 18 dB Saturate change, got ${db} dB`);
  return { rate, starts_ms: starts, left_drop_db: changes[0], right_rise_db: changes[1] };
}

// The QEMU WAV backend writes a fixed header but finalizes its length on
// shutdown. Only consume complete stereo frames recorded after Space.
export function flowPlayback(wav, before) {
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 2);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.toString('ascii', 36, 40), 'data');
  const start = Math.max(44, Math.ceil(before / 4) * 4);
  const samples = new Float32Array(Math.max(0, Math.floor((wav.length - start) / 4) * 2));
  for (let i = 0; i < samples.length; i++) samples[i] = wav.readInt16LE(start + i * 2) / 32768;
  return flowSignal(samples, wav.readUInt32LE(24));
}
