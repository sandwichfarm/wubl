/**
 * The studio's own agent: one conversation's tool loop. Claude goes through the Anthropic SDK (Messages API);
 * every other provider through the OpenAI chat-completions loop in providers.ts. The history is kept in the
 * neutral form of history.ts, so a conversation can be saved, resumed later and continued on another connection.
 * The same code runs in the browser and in the desktop app's window. Requests go straight from the page to the
 * connection's endpoint, with the key opened from the vault just before each one.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { Store } from '../state.svelte.ts';
import { SYSTEM_PROMPT } from './prompt.ts';
import { runTool, TOOLS } from './tools.ts';
import { chat, failureOf, provider, ProviderError } from './providers.ts';
import { parseRetryAfter, withRetry, type Failure, type Waiting } from './retry.ts';
import { estimate, fromAnthropic, type RequestRecord, type Usage } from './usage.ts';
import { modelOf, type Connection } from './connections.ts';
import { pendingMedia, settle, toAnthropic, toChat, type Call, type Result, type Turn } from './history.ts';
import { accepts, refusedKinds, rememberRefused, type Accepts, type MediaKind } from './media.ts';
import type { ConvBody, ConvMeta, Entry } from './conversations.ts';
import { autopilotNudge, stepBudget } from './modes.ts';

export const DEFAULT_MODEL = 'claude-opus-5-5';
export type { Entry as AgentEntry } from './conversations.ts';

const tools: Anthropic.Beta.BetaTool[] = TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema }));
const READS = new Set(TOOLS.filter((t) => t.readOnly).map((t) => t.name));

/** One conversation. `send` runs the tool loop until the model ends its turn, reporting each step through `onChange`. */
export class Conversation {
  entries: Entry[];
  history: Turn[];
  meta: ConvMeta;
  /** Where this session's entries start, when the conversation was resumed from storage. */
  readonly resumedAt: number | null;
  /** When it was last written before this session (for the RESUMED line). */
  readonly resumedFrom: number | null;
  /** Every model request, with the entry its reply starts at: what the token meters read. */
  requests: RequestRecord[];
  /** Set while a request waits to be retried, so the panel can say why. */
  waiting: Waiting | null = null;
  /** The history length when withheld media was last noted in the log. */
  private heldNoted = -1;
  private abort: AbortController | null = null;
  /**
   * The latest turn of this session: the first entry it wrote, and how many undo steps were applied before it
   * began and when it ended (`after` is null while it runs), and when it began. Never restored: undo positions don't outlive a reload.
   */
  turn: { readonly start: number; readonly before: number; after: number | null; readonly t0: number } | null = null;

  constructor(private readonly store: Store, meta: ConvMeta, body: ConvBody | null, private readonly onChange: (c: Conversation) => void) {
    this.meta = meta;
    this.entries = [...(body?.entries ?? [])];
    this.history = [...(body?.history ?? [])];
    this.requests = [...(body?.requests ?? [])];
    this.resumedAt = this.entries.length ? this.entries.length : null;
    this.resumedFrom = this.entries.length ? meta.updated : null;
  }

  get id(): string { return this.meta.id; }
  get busy(): boolean { return this.abort !== null; }
  stop(): void { this.abort?.abort(); }
  /** What is saved: media (renders, spectrograms) is left out, it was for the model's eyes once. */
  body(): ConvBody {
    const history = this.history.map((t) => (t.role === 'tool' && t.results.some((r) => r.media) ? { ...t, results: t.results.map(({ media: _m, ...r }) => r) } : t));
    return { id: this.meta.id, entries: this.entries, history, requests: this.requests };
  }

  /** Send a message with a connection; `key` is opened by the caller just before. */
  async send(text: string, conn: Connection, key: string): Promise<void> {
    if (this.abort || !text.trim()) return;
    // Moving to another connection mid-conversation: say so in the log; the history carries over as it is.
    const last = [...this.entries].reverse().find((e) => e.kind === 'user');
    if (last && this.meta.sentWith && this.meta.sentWith !== conn.id) this.push({ kind: 'note', text: `switched to ${conn.name} · context carried over` });
    this.meta = { ...this.meta, connection: conn.id, sentWith: conn.id };
    this.turn = { start: this.entries.length, before: this.store.undoCount, after: null, t0: Date.now() };
    this.abort = new AbortController();
    this.push({ kind: 'user', text });
    // What the musician decided on the agent's proposals since its last turn goes with the message (COLLABORATE).
    const decided = this.store.takeDecisionsNote();
    this.history.push({ role: 'user', text: decided ? `${decided}\n\n${text}` : text });
    if (decided) this.push({ kind: 'note', text: 'told the agent which proposals you accepted and rejected' });
    const p = provider(conn.provider);
    try {
      const budget = stepBudget(this.store.agentMode);
      let nudged = false;
      for (let step = 0; step < budget; step++) {
        // Transient failures (OpenRouter's in-flight credit hold, rate limits, overload) are waited out here, so the
        // turn goes on instead of ending; the panel shows the wait and STOP ends it.
        const t0 = performance.now();
        let retries = 0;
        const signal = this.abort.signal;
        const reply = await withRetry(
          () => this.ask(conn, key, signal),
          { signal, toFailure: (e) => anthropicFailure(e) ?? failureOf(e), onWait: (w) => { if (w) retries++; this.waiting = w; this.onChange(this); } },
        );
        this.requests.push({ at: this.entries.length, usage: reply.usage, model: reply.model || modelOf(conn), ms: Math.round(performance.now() - t0), retries });
        this.history.push({ role: 'assistant', text: reply.text, calls: reply.calls, ...(reply.native ? { native: reply.native } : {}) });
        if (reply.text.trim()) this.push({ kind: 'text', text: reply.text });
        if (reply.stop === 'refusal') { this.push({ kind: 'error', text: `${p.label} declined this request.` }); return; }
        if (reply.stop === 'length') { this.push({ kind: 'error', text: 'The reply was cut off (output limit). Ask again with a smaller step.' }); return; }
        if (!reply.calls.length) {
          // AUTOPILOT keeps going: a turn that changed the song but never listened after its last change is sent back once.
          const nudge = !nudged && step + 1 < budget ? autopilotNudge(this.store.agentMode, this.history, READS) : null;
          if (!nudge) return;
          nudged = true;
          this.push({ kind: 'note', text: 'autopilot: listening back before finishing' });
          this.history.push({ role: 'user', text: nudge });
          continue;
        }
        const results: Result[] = [];
        for (const call of reply.calls) {
          const at = this.entries.length;
          this.push({ kind: 'tool', name: call.name, input: call.input, done: false });
          const r = call.input === undefined ? { ok: false as const, error: 'arguments were not valid JSON' } : await runTool(this.store, call.name, call.input);
          // A new object, so the panel sees the call finish.
          const content = JSON.stringify(r.ok ? r.result : { error: r.error });
          const tokens = estimate(JSON.stringify(call.input ?? {})) + estimate(content);
          this.entries[at] = { kind: 'tool', name: call.name, input: call.input, done: true, tokens, ...(r.ok ? { result: r.result } : { error: r.error }) };
          this.onChange(this);
          results.push({ id: call.id, content, ...(r.ok ? {} : { error: true }), ...(r.ok && r.media?.length ? { media: r.media } : {}) });
        }
        this.history.push({ role: 'tool', results });
      }
      this.push({ kind: 'error', text: `Stopped after ${budget} steps. Ask again to continue.` });
    } catch (e) {
      this.push({ kind: 'error', text: describe(e, p.label) + this.resumable() });
      // Keep the history valid: a turn that ended mid-loop must not leave dangling tool calls.
      settle(this.history);
    } finally {
      this.abort = null;
      if (this.turn) this.turn.after = this.store.undoCount;
      this.onChange(this);
    }
  }

  /**
   * One request, with only the media this model takes. When the provider refuses the media it was sent (Ollama:
   * "model does not support multimodal requests"), the same request goes once more with a text note in its place,
   * and the model is not sent that kind again this session.
   */
  private async ask(conn: Connection, key: string, signal: AbortSignal): Promise<Reply> {
    const model = modelOf(conn);
    const once = (ok: Accepts) => (conn.provider === 'anthropic' ? this.askClaude(conn, key, signal, ok) : this.askChat(conn, key, signal, ok));
    const ok = accepts(conn.provider, conn.baseURL, model, conn.media);
    const pending = pendingMedia(this.history);
    const carried = new Set([...pending].filter((k) => ok[k]));
    const held = [...pending].filter((k) => !ok[k]);
    // Said once per tool turn, not again on a retried request.
    if (held.length && this.heldNoted !== this.history.length) this.push({ kind: 'note', text: `${kindsText(held)} not sent: ${model} takes none · described in text instead` });
    if (held.length) this.heldNoted = this.history.length;
    try {
      return await once(ok);
    } catch (e) {
      const f = anthropicFailure(e) ?? failureOf(e);
      const kinds = f ? refusedKinds(f, carried) : null;
      if (!kinds) throw e;
      // Remembered only when the request without media went through: an error that merely looked like a media
      // refusal must not switch media off for this model.
      const reply = await once({ image: ok.image && !kinds.has('image'), audio: ok.audio && !kinds.has('audio') });
      rememberRefused(conn.provider, conn.baseURL, model, kinds);
      this.heldNoted = this.history.length;
      this.push({ kind: 'note', text: `${model} refused ${kindsText([...kinds])} · sent again with a text note in place` });
      return reply;
    }
  }

  private async askClaude(conn: Connection, key: string, signal: AbortSignal, ok: Accepts): Promise<Reply> {
    const client = new Anthropic({
      apiKey: key || 'none',
      baseURL: conn.baseURL || undefined,
      // The key is the user's own, typed into their own studio, and the request goes from their machine.
      dangerouslyAllowBrowser: true,
      // Retries happen in send (withRetry), where the panel shows them and STOP ends the wait.
      maxRetries: 0,
    });
    const res = await client.beta.messages.create({
      model: modelOf(conn),
      max_tokens: 16000,
      system: SYSTEM_PROMPT,
      tools,
      messages: toAnthropic(this.history, ok),
      cache_control: { type: 'ephemeral' },
      output_config: { effort: conn.effort },
      // On a policy decline, the API retries on a fallback model it picks by category.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }, { signal });
    const text = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('\n\n');
    const calls: Call[] = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, input: b.input }));
    const stop = res.stop_reason === 'refusal' ? 'refusal' : res.stop_reason === 'max_tokens' ? 'length' : res.stop_reason === 'tool_use' ? 'tools' : 'end';
    // A reply that stopped early may hold a tool call that will never get a result: keep it out of the history.
    const native = stop === 'tools' ? res.content : res.content.filter((b) => b.type !== 'tool_use');
    return { text, calls: stop === 'tools' ? calls : [], native: native as unknown[], stop, usage: fromAnthropic(res.usage), model: res.model };
  }

  private async askChat(conn: Connection, key: string, signal: AbortSignal, ok: Accepts): Promise<Reply> {
    const c = await chat(provider(conn.provider), key, conn.baseURL, modelOf(conn), [{ role: 'system', content: SYSTEM_PROMPT }, ...toChat(this.history, ok)], TOOLS, signal);
    const calls: Call[] = (c.message.tool_calls ?? []).map((t) => {
      let input: unknown;
      try { input = JSON.parse(t.function.arguments || '{}'); } catch { input = undefined; }
      return { id: t.id, name: t.function.name, input };
    });
    const stop = c.finish_reason === 'content_filter' ? 'refusal' : c.finish_reason === 'length' ? 'length' : calls.length ? 'tools' : 'end';
    // A reply cut off (output cap) or filtered may hold a half-written tool call that will never get a result:
    // keep it out of the history, or every later request would carry an unanswered call and be refused.
    return { text: c.message.content ?? '', calls: stop === 'tools' ? calls : [], stop, usage: c.usage, model: modelOf(conn) };
  }

  /** When a failed turn already ran tools, say that asking again picks up from there. */
  private resumable(): string {
    const ran = this.turn ? this.entries.slice(this.turn.start).some((e) => e.kind === 'tool' && e.done) : false;
    return ran ? ' What already ran is kept: ask again (or say "continue") to carry on.' : '';
  }

  private push(e: Entry): void { this.entries.push(e); this.onChange(this); }
}

const kindsText = (kinds: readonly MediaKind[]): string => kinds.map((k) => (k === 'image' ? 'images' : 'audio')).join(' and ');

interface Reply { text: string; calls: Call[]; native?: unknown[]; stop: 'end' | 'tools' | 'refusal' | 'length'; usage: Usage | null; model: string }

function describe(e: unknown, label: string): string {
  if (e instanceof Anthropic.APIUserAbortError || (e instanceof DOMException && e.name === 'AbortError')) return 'Stopped.';
  if (e instanceof Anthropic.AuthenticationError) return 'The API key was refused.';
  if (e instanceof Anthropic.RateLimitError || (e instanceof ProviderError && e.status === 429)) return 'Still rate limited after retrying.';
  if (e instanceof ProviderError && e.status === 402) return `${label}: ${e.message}${e.detail.reason === 'weight_exceeds_budget' ? ' (this one request is larger than the credit budget)' : ''}`;
  if (e instanceof Anthropic.APIError) return `API error ${e.status ?? ''}: ${e.message}`;
  if (e instanceof ProviderError && (e.status === 401 || e.status === 403)) return `${label} refused the API key (${e.message}).`;
  return `${label}: ${e instanceof Error ? e.message : String(e)}`;
}

/** The Anthropic SDK's errors, in the shape the retry logic reads. */
function anthropicFailure(e: unknown): Failure | null {
  if (e instanceof Anthropic.APIUserAbortError) return null;
  if (e instanceof Anthropic.APIConnectionError) return { message: `network: ${e.message}` };
  if (e instanceof Anthropic.APIError) {
    const after = parseRetryAfter(e.headers?.get?.('retry-after') ?? null);
    return { status: e.status, message: e.message, ...(after !== undefined ? { retryAfter: after } : {}) };
  }
  return null;
}
