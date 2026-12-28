// Playwright serializes this function into the shipped Studio. Only public Wubl commands
// and replies cross the test boundary. All guest parsing and admission stay in packages.
export async function openPair({ rate, projections }) {
  const app = window.__wubl;
  const handles = [];
  const close = () => handles.forEach(handle => handle.close());

  async function attach(name, role, projection) {
    const pin = app.builtinPin(name, projection);
    const src = await app.moduleBytes(name, pin);
    const label = [rate, name, projection].join('/');
    if (pin?.protocol !== 'flow' || pin.projection !== projection || src?.address !== name
        || src.hash !== pin.hash || src.projection !== projection || src.protocol !== pin.protocol)
      throw Error(label + ' source and registry disagree');
    const handle = await app.studio.host.mount('replay-' + name, src.wasm ?? src.html, {
      title: src.title, hash: src.hash, protocol: src.protocol, applicationPin: pin.hash, rate,
    });
    handles.push(handle);
    if (handle.hash !== pin.hash || handle.protocol !== pin.protocol || handle.projection !== projection
        || Boolean(handle.frame) !== (projection === 'iframe') || handle.processingWorkerHash)
      throw Error(label + ' incorrect binding');

    let pending, failure, sequence = 0;
    function fail(reason) {
      failure ??= Error(label + ' ' + reason);
      pending?.reject(failure);
    }
    function receive(message) {
      if (message.type !== pending?.type) return fail(message.message ?? ('unexpected ' + message.type));
      pending.resolve(message);
      pending = undefined;
    }
    handle.onClosed(fail);
    async function ask(type, request) {
      if (failure) throw failure;
      let timer;
      try {
        return await new Promise((resolve, reject) => {
          pending = { type, resolve, reject };
          timer = setTimeout(() => fail('missing ' + type), 10000);
          if (request) handle.send(request, !!request.input);
          else handle.onMessage(receive);
        });
      } finally { clearTimeout(timer); }
    }

    const hello = await ask('hello');
    if (hello.role !== role || hello.transport !== 'flow' || !hello.encodings.includes('f32'))
      throw Error(label + ' wrong processor description');
    return {
      ask, hash: handle.hash, spans: hello.offlineSpans === true,
      async reset(state) {
        await ask('ready', { type: 'configure', protocol: hello.protocol, sampleRate: rate,
          blockFrames: 512, channels: 2, encoding: 'f32' });
        handle.send({ type: 'state.set', state });
      },
      async snapshot() {
        const id = 'snapshot-' + sequence++;
        const reply = await ask('state', { type: 'state.get', id });
        if (reply.id !== id || !reply.state?.params) throw Error(label + ' stale or missing state');
        return reply.state;
      },
    };
  }

  try {
    const source = await attach('acid', 'instrument', projections[0]);
    const effect = await attach('fx-saturate', 'effect', projections[1]);
    if (source.spans || !effect.spans) throw Error('Acid fallback or Saturate span coverage lost');
    return { peers: [source, effect], close };
  } catch (error) {
    close();
    throw error;
  }
}

// The caller holds a JSHandle to this generation. Keep the two PCM taps inside the
// page until the last reader takes ownership. Copy only the test evidence and grouped input.
export async function play({ pair, score, patches, origin, mode }) {
  const block = 512;
  const stages = [];
  for (const [index, peer] of pair.peers.entries()) {
    await peer.reset(patches[index]);
    stages.push({ hash: peer.hash, spans: peer.spans, states: [await peer.snapshot()],
      intervals: [], sent: [], pcm: new Float32Array(7 * block * 2) });
  }

  async function pull(index, b, count, input) {
    const peer = pair.peers[index], stage = stages[index];
    const frames = count * block, t0 = origin + b * block;
    const events = score[index].filter(e => e.t >= b * block && e.t < b * block + frames)
      .map(e => ({ ...e, t: origin + e.t }));
    const work = { type: 'render', t0, frames, events, bpm: 120, playing: true };
    if (mode !== 'live') work.offline = true;
    if (input) work.input = input;
    if (count > 1) {
      if (!peer.spans || !work.offline || events.length) throw Error('attempted ineligible span');
      work.offlineBlockFrames = block;
    }
    const reply = await peer.ask('block', work);
    if (reply.t0 !== t0 || reply.frames !== frames || !(reply.pcm instanceof Float32Array)
        || reply.pcm.length !== frames * 2 || !reply.pcm.every(Number.isFinite))
      throw Error('invalid stage ' + index + ' interval or PCM at ' + t0);
    if (input?.byteLength) throw Error('last reader retained its input at ' + t0);
    stage.intervals.push([reply.t0, reply.frames]);
    stage.sent.push(...events);
    stage.pcm.set(reply.pcm, b * block * 2);
    if ([1, 2, 7].includes(b + count)) stage.states.push(await peer.snapshot());
    return reply.pcm;
  }

  for (let b = 0; b < 7;) {
    const count = mode === 'grouped' && b === 2 && stages[1].spans ? 4 : 1;
    if (count === 1) await pull(1, b, 1, await pull(0, b, 1));
    else {
      const input = new Float32Array(count * block * 2);
      for (let j = 0; j < count; j++) input.set(await pull(0, b + j, 1), j * block * 2);
      await pull(1, b, count, input);
    }
    b += count;
  }
  return stages.map(({ pcm, ...stage }, index) => {
    if (!pcm.some(x => x !== 0)) throw Error('silent stage ' + index);
    const bytes = btoa(String.fromCharCode(...new Uint8Array(pcm.buffer)));
    return { ...stage, bytes };
  });
}
