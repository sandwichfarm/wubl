// These probes belong only to staged comparison builds. Ordinary sweeps and
// the worker fault fixture must still run against an unmodified application.
export async function observePlayback(session, options, adapter) {
  const sink = adapter ?? await import('../standalone/capacity-session.mjs');
  await sink.setupObservation(session, options);
  let armed = false, ended = false;
  return {
    // Keep the optional loading grace wait out of the admission interval.
    admitted:() => session.mark('admitted'),
    async play() {
      await sink.startObservation(session);
      await sink.boundary(session, 'play');
      armed = true;
    },
    steadyStart:() => sink.boundary(session, 'steady-start'),
    steadyEnd:() => sink.boundary(session, 'steady-end'),
    async drain() {
      await sink.boundary(session, 'drain-end');
      ended = true;
      await sink.endObservation(session);
    },
    active:() => armed && !ended,
    end:() => sink.endObservation(session),
    finish:reason => armed ? sink.finishObservation(session) : sink.abandonedObservation(session,reason),
  };
}

// A closed native process supplies the terminal callback and CPU receipts.
// Preserve a phase failure even when a later teardown also fails.
export async function closePlayback(session, observation, row) {
  async function attempt(phase, action) {
    try {
      return await action();
    } catch (error) {
      row.failed = true;
      (row.recorderFailures ??= []).push({ phase, message:String(error) });
    }
  }
  if (observation?.active()) await attempt('unfinished', observation.end);
  if (session) await attempt('close', () => session.close());
  if (observation) row.observation = await attempt('observation', () => observation.finish(row.error));
}

// The resource bracket covers the whole renderer call including its checks.
// The in-page product timer stops on the original, fully drained WAV.
export async function markedExport(session, pass, capture) {
  await session.mark?.('export-' + pass + '-start');
  try {
    return await capture(session.page);
  } finally {
    await session.mark?.('export-' + pass + '-end');
  }
}
