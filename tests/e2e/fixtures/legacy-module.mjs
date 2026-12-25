// A pre-FLOW 0.1 guest. Keep the original artifact bytes for the hash and upgrade checks.
export const swap16 = `<!doctype html><title>SWAP16</title><body><script>
window.napplet.inc.channel.onOpened(channel => {
  const fault = message => channel.emit({ type: 'fault', message });
  let ready = false;
  channel.on(({ payload: m }) => {
    if (m.type === 'configure') {
      ready = m.encoding === 'i16b64' && m.channels === 2;
      if (!ready) return fault('Expected stereo i16b64');
      channel.emit({ type: 'ready' });
    }
    if (m.type !== 'render') return;
    if (!ready || typeof m.input !== 'string') return fault('Expected base64 input');
    const data = Uint8Array.from(atob(m.input), c => c.charCodeAt(0));
    if (data.length !== m.frames * 4) return fault('Wrong block length');
    const pcm = new DataView(data.buffer);
    for (let i = 0; i < data.length; i += 4) {
      const left = pcm.getInt16(i, true);
      pcm.setInt16(i, -pcm.getInt16(i + 2, true), true);
      pcm.setInt16(i + 2, left, true);
    }
    channel.emit({ type: 'block', t0: m.t0, frames: m.frames, pcm: btoa(String.fromCharCode(...data)) });
  });
  channel.emit({ type: 'hello', protocol: '0.1.0', name: 'SWAP16', role: 'effect',
    params: [], pages: [], encodings: ['i16b64'] });
});
</script></body>`;
