/* This exact signed artifact runs on both hosts. It has no transport access. */
export function guest() {
  const keys = Object.keys(window.napplet).sort();
  window.napplet.flow.onOpened(handle => {
    let index = 0;
    let effect = false;
    let returned = 0;
    let receivedInput = 0;
    let sent = 0;
    let pulls = 0;
    let held = 0;
    let echoed = 0;
    let cancels = 0;
    let cancelled;
    let privateEvent = false;
    const inspect = () => { privateEvent ||= window.event?.currentTarget instanceof MessagePort; };
    inspect();
    handle.onCancel(({ pullId }) => {
      inspect();
      cancelled = pullId;
      ++cancels;
    });
    handle.onSignal(value => {
      inspect();
      if (value.op === 'configure') {
        index = value.index;
        effect = value.effect;
        handle.signal({ op: 'bound', index, effect, keys, privateEvent, origin: window.origin, referrer: document.referrer });
      } else if (value.op === 'report') {
        handle.signal({ op: 'report', index, effect, privateEvent, returned, sent, receivedInput, cancels, pulls, held, echoed });
      } else if (value.op === 'cancel') {
        const accepted = handle.reply(cancelled, null);
        handle.signal({ op: 'cancel', cancelled, cancels, accepted });
      }
    });
    function echo(id, payload) {
      const accepted = handle.reply(id, payload, { transfer: [payload.raw] });
      if (accepted && !payload.raw.byteLength) ++echoed;
      handle.signal({ op: 'moved', accepted, bytes: payload.raw.byteLength });
    }
    handle.onPull(({ id, start, length, payload }) => {
      inspect();
      ++pulls;
      if (payload.hold) { ++held; return; }
      if (payload.raw) return echo(id, payload);
      const { input, events, t0, frames } = payload;
      if (payload.type !== 'render' || t0 !== start || frames !== length || length !== 512 ||
          payload.bpm !== 120 || payload.playing !== true || !Array.isArray(events) ||
          Boolean(input) !== effect || (effect && (!(input instanceof Float32Array) || input.length !== 1024))) {
        handle.fail(id, 'unexpected render');
        return;
      }
      const pcm = new Float32Array(1024);
      const words = new Uint32Array(pcm.buffer);
      if (effect) {
        ++receivedInput;
        const source = new Uint32Array(input.buffer, input.byteOffset, input.length);
        for (let i = 0; i < 1024; ++i) words[i] = source[i] ^ 0x80000000;
      } else {
        const base = (index * 104729 + t0 * 13) & 0x007fffff;
        for (let i = 0; i < 1024; ++i) words[i] = 0x3e000000 | ((base + i * 19) & 0x007fffff);
      }
      ++sent;
      const accepted = handle.reply(id, { type: 'block', t0, frames, pcm }, { transfer: [pcm.buffer] });
      if (accepted && pcm.buffer.byteLength === 0) ++returned;
    });
  });
}
