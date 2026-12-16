// BENCH_STUB=1 only: scripted model replies in both wire formats the studio speaks, so the harness's plumbing
// (seeding a connection, routing, usage and media accounting, scoring, reports) can be exercised without a key.
// The replies are fixed tool calls, not a model: nothing a stub run records is a measurement.

const n = (start, length, pitch, velocity = 0.8) => ({ start, length, pitch, velocity });

/** Per task: the tool calls of the compose turn and of the refine turn (render_preview's attach is filled per variant). */
export function stubScript(taskId, attach) {
  const render = ['render_preview', { range: { scene: 1 }, ...(attach.length ? { attach } : {}) }];
  if (taskId === 'bass') {
    const line = [n(0, 1, 33), n(1, 0.5, 40), n(1.5, 0.5, 36), n(2, 1, 33), n(4, 1, 41), n(5, 0.5, 36), n(6, 1, 41), n(8, 1, 36), n(9, 0.5, 43), n(10, 1, 36), n(12, 1, 40), n(13, 0.5, 44), n(14, 1, 40)];
    return [[['write_clip', { track: 2, slot: 1, bars: 4, notes: line }], render], [['set_track', { track: 2, volume_db: -14 }], render]];
  }
  if (taskId === 'drums') {
    const hits = (off) => {
      const out = [];
      for (let b = 0; b < 8; b++) out.push(n(b, 0.25, b % 2 ? 37 : 36, 1));
      for (let s = 0; s < 16; s++) out.push(n(s / 2 + (s % 3 === 1 ? off : 0), 0.25, 38, s % 2 ? 0.6 : 0.8));
      return out;
    };
    return [[['write_clip', { track: 1, slot: 1, bars: 2, notes: hits(0.04) }], render], [['write_clip', { track: 1, slot: 1, bars: 2, notes: hits(0) }], render]];
  }
  if (taskId === 'pad') {
    const chords = [[57, 60, 64], [53, 57, 60], [55, 60, 64], [55, 59, 62]];
    const notes = (up) => chords.flatMap((c, i) => c.map((p) => n(i * 4, 4, p + up, 0.7)));
    return [[['write_clip', { track: 4, slot: 1, bars: 4, notes: notes(0) }], render], [['write_clip', { track: 4, slot: 1, bars: 4, notes: notes(12) }], render]];
  }
  throw new Error(`no stub script for ${taskId}`);
}

/**
 * The next reply for a request: one queued tool call, or a closing text when the queue is empty. Usage grows with
 * the request like a cached conversation would (first request writes the prefix, later ones read it), so the
 * cache columns have something to show.
 */
export function stubReply(api, body, queue, state) {
  state.requests = (state.requests ?? 0) + 1;
  const prompt = Math.ceil(JSON.stringify(body).length / 4);
  const first = state.requests === 1;
  const prefix = Math.min(prompt, 3000);
  const next = queue.shift();
  const id = `stub_${state.requests}`;
  if (api === 'anthropic') {
    const usage = { input_tokens: prompt - prefix, output_tokens: 40, cache_creation_input_tokens: first ? prefix : 0, cache_read_input_tokens: first ? 0 : prefix };
    const content = next ? [{ type: 'tool_use', id, name: next[0], input: next[1] }] : [{ type: 'text', text: 'Done (stub).' }];
    return { id: `msg_${id}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: next ? 'tool_use' : 'end_turn', stop_sequence: null, usage };
  }
  const usage = { prompt_tokens: prompt, completion_tokens: 40, prompt_tokens_details: { cached_tokens: first ? 0 : prefix } };
  const message = next
    ? { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: next[0], arguments: JSON.stringify(next[1]) } }] }
    : { role: 'assistant', content: 'Done (stub).' };
  return { id: `chatcmpl_${id}`, object: 'chat.completion', model: body.model, choices: [{ index: 0, message, finish_reason: next ? 'tool_calls' : 'stop' }], usage };
}
