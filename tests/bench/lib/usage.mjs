// Reading what the studio sent to a provider and what came back, from the raw HTTP bodies the harness sees.
// The usage parsing mirrors apps/studio/src/agent/usage.ts (fromAnthropic / fromChat); a unit test checks they
// agree. `input` is the whole prompt, cached part included, as in usage.ts.

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function fromAnthropic(u) {
  if (!u || typeof u !== 'object') return null;
  if (u.input_tokens === undefined && u.output_tokens === undefined) return null;
  const cacheRead = num(u.cache_read_input_tokens), cacheWrite = num(u.cache_creation_input_tokens);
  return { input: num(u.input_tokens) + cacheRead + cacheWrite, output: num(u.output_tokens), cacheRead, cacheWrite, reasoning: 0 };
}

export function fromChat(u) {
  if (!u || typeof u !== 'object') return null;
  if (u.prompt_tokens === undefined && u.completion_tokens === undefined) return null;
  const pd = u.prompt_tokens_details ?? {}, cd = u.completion_tokens_details ?? {};
  const cacheRead = num(pd.cached_tokens) || num(u.prompt_cache_hit_tokens);
  return {
    input: num(u.prompt_tokens), output: num(u.completion_tokens), cacheRead, cacheWrite: num(pd.cache_write_tokens), reasoning: num(cd.reasoning_tokens),
    ...(typeof u.cost === 'number' ? { cost: u.cost } : {}),
  };
}

/** One model reply: its usage and the tool calls it asked for. */
export function parseReply(api, body) {
  if (api === 'anthropic') {
    const calls = (body?.content ?? []).filter((b) => b.type === 'tool_use').map((b) => ({ name: b.name, input: b.input ?? {} }));
    return { usage: fromAnthropic(body?.usage), calls, stop: body?.stop_reason ?? null, model: body?.model ?? null };
  }
  const c = body?.choices?.[0];
  const calls = (c?.message?.tool_calls ?? []).map((t) => {
    let input;
    try { input = JSON.parse(t.function?.arguments || '{}'); } catch { input = null; }
    return { name: t.function?.name, input };
  });
  return { usage: fromChat(body?.usage), calls, stop: c?.finish_reason ?? null, model: body?.model ?? null };
}

/**
 * What media a request carried to the model. The studio sends a render's media once, with the tool turn that made
 * it: Claude gets images inside the tool_result and a text note instead of audio; chat providers get a user
 * message with image_url / input_audio parts after the tool messages (apps/studio/src/agent/history.ts), or a text
 * note in place of each kind the model does not take.
 */
export function requestMedia(api, body) {
  const out = { images: 0, audio: 0, audioWithheld: 0, imagesWithheld: 0 };
  // Media a model does not take goes as a text note instead (apps/studio/src/agent/media.ts withheldNote).
  const notes = (text) => {
    out.audioWithheld += (String(text ?? '').match(/not sent, this model takes no audio/g) ?? []).length;
    out.imagesWithheld += (String(text ?? '').match(/not sent, this model takes no images/g) ?? []).length;
  };
  const msgs = body?.messages ?? [];
  const last = api === 'anthropic' ? msgs.at(-1) : null;
  if (api === 'anthropic') {
    for (const b of Array.isArray(last?.content) ? last.content : []) {
      if (b.type !== 'tool_result' || !Array.isArray(b.content)) continue;
      for (const x of b.content) {
        if (x.type === 'image') out.images++;
        if (x.type === 'text') notes(x.text);
      }
    }
    return out;
  }
  // Chat: the media message follows the newest tool messages, at the end of the request.
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.role === 'assistant') break;
    if (m.role !== 'user') continue;
    if (typeof m.content === 'string') notes(m.content);
    else if (Array.isArray(m.content)) for (const p of m.content) {
      if (p.type === 'image_url') out.images++;
      if (p.type === 'input_audio') out.audio++;
      if (p.type === 'text') notes(p.text);
    }
  }
  return out;
}

/** Sum the requests of a run. Requests without usage are counted in `unknown` and left out of the token sums. */
export function sumUsage(requests) {
  const t = { requests: 0, unknown: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, reportedCost: null };
  for (const r of requests) {
    t.requests++;
    const u = r.usage;
    if (!u) { t.unknown++; continue; }
    t.input += u.input; t.output += u.output; t.cacheRead += u.cacheRead; t.cacheWrite += u.cacheWrite; t.reasoning += u.reasoning;
    if (typeof u.cost === 'number') t.reportedCost = (t.reportedCost ?? 0) + u.cost;
  }
  return t;
}

/** Tools that only look or listen. Anything else after the last render_preview means the render is out of date. */
export const READ_ONLY = /^(render_preview|analyse_|compare_audio|get_|read_|list_|find_|search_|describe_|inspect_)/;

/** Whether the model followed the variant: rendered at least once, and every render_preview attached exactly what it asked. */
export function variantHonoured(calls, attach) {
  const renders = calls.filter((c) => c.name === 'render_preview');
  if (!renders.length) return false;
  const want = [...attach].sort().join(',');
  return renders.every((c) => [...(Array.isArray(c.input?.attach) ? c.input.attach : [])].sort().join(',') === want);
}

/** Whether something other than reading/listening ran after the last render_preview in this list of calls. */
export function staleAfterRender(calls) {
  const last = calls.map((c) => c.name).lastIndexOf('render_preview');
  if (last < 0) return true;
  return calls.slice(last + 1).some((c) => !READ_ONLY.test(c.name ?? ''));
}
