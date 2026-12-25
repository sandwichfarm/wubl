// QEMU's WAV backend writes signed 16-bit PCM after a 44-byte header.
// Ignore boot sounds and the focus click before the transport starts.
export function playback(wav, before) {
  const start = Math.max(44, Math.ceil(before / 2) * 2);
  let peak = 0;
  for (let i = start; i + 1 < wav.length; i += 2) {
    peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
  }
  return {
    bytes: Math.max(0, wav.length - start),
    peak_dbfs: peak ? +(20 * Math.log10(peak / 32768)).toFixed(1) : null,
  };
}
