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
import { chat, provider, ProviderError } from './providers.ts';
import { modelOf, type Connection } from './connections.ts';
import { settle, toAnthropic, toChat, type Call, type Result, type Turn } from './history.ts';
import type { ConvBody, ConvMeta, Entry } from './conversations.ts';

export const DEFAULT_MODEL = 'claude-opus-5-5';
export type { Entry as AgentEntry } from './conversations.ts';

const tools: Anthropic.Beta.BetaTool[] = TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema }));
const MAX_STEPS = 40;

/** One conversation. `send` runs the tool loop until the model ends its turn, reporting each step through `onChange`. */
export class Conversation {
  entries: Entry[];
  history: Turn[];
  meta: ConvMeta;
  /** Where this session's entries start, when the conversation was resumed from storage. */
  readonly resumedAt: number | null;
  /** When it was last written before this session (for the RESUMED line). */
  readonly resumedFrom: number | null;
  private abort: AbortController | null = null;
  /**
   * The latest turn of this session: the first entry it wrote, and how many undo steps were applied before it
   * began and when it ended (`after` is null while it runs). Never restored: undo positions don't outlive a reload.
   */
  turn: { readonly start: number; readonly before: number; after: number | null } | null = null;

  constructor(private readonly store: Store, meta: ConvMeta, body: ConvBody | null, private readonly onChange: (c: Conversation) => void) {
    this.meta = meta;
    this.entries = [...(body?.entries ?? [])];
    this.history = [...(body?.history ?? [])];
    this.resumedAt = this.entries.length ? this.entries.length : null;
    this.resumedFrom = this.entries.length ? meta.updated : null;
  }

  get id(): string { return this.meta.id; }
  get busy(): boolean { return this.abort !== null; }
  stop(): void { this.abort?.abort(); }
  body(): ConvBody { return { id: this.meta.id, entries: this.entries, history: this.history }; }

  /** Send a message with a connection; `key` is opened by the caller just before. */
  async send(text: string, conn: Connection, key: string): Promise<void> {
    if (this.abort || !text.trim()) return;
    // Moving to another connection mid-conversation: say so in the log; the history carries over as it is.
    const last = [...this.entries].reverse().find((e) => e.kind === 'user');
    if (last && this.meta.sentWith && this.meta.sentWith !== conn.id) this.push({ kind: 'note', text: `switched to ${conn.name} · context carried over` });
    this.meta = { ...this.meta, connection: conn.id, sentWith: conn.id };
    this.turn = { start: this.entries.length, before: this.store.undoCount, after: null };
    this.abort = new AbortController();
    this.push({ kind: 'user', text });
    this.history.push({ role: 'user', text });
    const p = provider(conn.provider);
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        const reply = conn.provider === 'anthropic' ? await this.askClaude(conn, key, this.abort.signal) : await this.askChat(conn, key, this.abort.signal);
        this.history.push({ role: 'assistant', text: reply.text, calls: reply.calls, ...(reply.native ? { native: reply.native } : {}) });
        if (reply.text.trim()) this.push({ kind: 'text', text: reply.text });
        if (reply.stop === 'refusal') { this.push({ kind: 'error', text: `${p.label} declined this request.` }); return; }
        if (reply.stop === 'length') { this.push({ kind: 'error', text: 'The reply was cut off (output limit). Ask again with a smaller step.' }); return; }
        if (!reply.calls.length) return;
        const results: Result[] = [];
        for (const call of reply.calls) {
          const at = this.entries.length;
          this.push({ kind: 'tool', name: call.name, input: call.input, done: false });
          const r = call.input === undefined ? { ok: false as const, error: 'arguments were not valid JSON' } : await runTool(this.store, call.name, call.input);
          // A new object, so the panel sees the call finish.
          this.entries[at] = { kind: 'tool', name: call.name, input: call.input, done: true, ...(r.ok ? { result: r.result } : { error: r.error }) };
          this.onChange(this);
          results.push({ id: call.id, content: JSON.stringify(r.ok ? r.result : { error: r.error }), ...(r.ok ? {} : { error: true }) });
        }
        this.history.push({ role: 'tool', results });
      }
      this.push({ kind: 'error', text: `Stopped after ${MAX_STEPS} steps. Ask again to continue.` });
    } catch (e) {
      this.push({ kind: 'error', text: describe(e, p.label) });
      // Keep the history valid: a turn that ended mid-loop must not leave dangling tool calls.
      settle(this.history);
    } finally {
      this.abort = null;
      if (this.turn) this.turn.after = this.store.undoCount;
      this.onChange(this);
    }
  }

  private async askClaude(conn: Connection, key: string, signal: AbortSignal): Promise<Reply> {
    const client = new Anthropic({
      apiKey: key || 'none',
      baseURL: conn.baseURL || undefined,
      // The key is the user's own, typed into their own studio, and the request goes from their machine.
      dangerouslyAllowBrowser: true,
    });
    const res = await client.beta.messages.create({
      model: modelOf(conn),
      max_tokens: 16000,
      system: SYSTEM_PROMPT,
      tools,
      messages: toAnthropic(this.history),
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
    return { text, calls: stop === 'tools' ? calls : [], native: native as unknown[], stop };
  }

  private async askChat(conn: Connection, key: string, signal: AbortSignal): Promise<Reply> {
    const c = await chat(provider(conn.provider), key, conn.baseURL, modelOf(conn), [{ role: 'system', content: SYSTEM_PROMPT }, ...toChat(this.history)], TOOLS, signal);
    const calls: Call[] = (c.message.tool_calls ?? []).map((t) => {
      let input: unknown;
      try { input = JSON.parse(t.function.arguments || '{}'); } catch { input = undefined; }
      return { id: t.id, name: t.function.name, input };
    });
    const stop = c.finish_reason === 'content_filter' ? 'refusal' : c.finish_reason === 'length' ? 'length' : calls.length ? 'tools' : 'end';
    return { text: c.message.content ?? '', calls, stop };
  }

  private push(e: Entry): void { this.entries.push(e); this.onChange(this); }
}

interface Reply { text: string; calls: Call[]; native?: unknown[]; stop: 'end' | 'tools' | 'refusal' | 'length' }

function describe(e: unknown, label: string): string {
  if (e instanceof Anthropic.APIUserAbortError || (e instanceof DOMException && e.name === 'AbortError')) return 'Stopped.';
  if (e instanceof Anthropic.AuthenticationError) return 'The API key was refused.';
  if (e instanceof Anthropic.RateLimitError || (e instanceof ProviderError && e.status === 429)) return 'Rate limited: try again in a moment.';
  if (e instanceof Anthropic.APIError) return `API error ${e.status ?? ''}: ${e.message}`;
  if (e instanceof ProviderError && (e.status === 401 || e.status === 403)) return `${label} refused the API key (${e.message}).`;
  return `${label}: ${e instanceof Error ? e.message : String(e)}`;
}
