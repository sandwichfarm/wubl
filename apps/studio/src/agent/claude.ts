/**
 * The studio's own agent: Claude over the Messages API, driving the studio through the shared tools.
 * The same code runs in the browser and in the desktop app's window (both are the studio page). The key stays in
 * this browser profile and requests go straight from the page to the API (or to the endpoint the user set).
 */
import Anthropic from '@anthropic-ai/sdk';
import type { Store } from '../state.svelte.ts';
import { SYSTEM_PROMPT } from './prompt.ts';
import { runTool, TOOLS } from './tools.ts';

export const DEFAULT_MODEL = 'claude-opus-5-5';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AgentSettings {
  readonly apiKey: string;
  readonly model: string;
  readonly effort: Effort;
  /** Empty for the Anthropic API; set it for a proxy or gateway that speaks the same API. */
  readonly baseURL: string;
}

export type AgentEntry =
  | { readonly kind: 'user'; readonly text: string }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'tool'; readonly name: string; readonly input: unknown; readonly result?: unknown; readonly error?: string; readonly done: boolean }
  | { readonly kind: 'error'; readonly text: string };

const SETTINGS_KEY = 'wubl.agent';

export function loadSettings(): AgentSettings {
  const base: AgentSettings = { apiKey: '', model: DEFAULT_MODEL, effort: 'medium', baseURL: '' };
  try { return { ...base, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<AgentSettings>) }; } catch { return base; }
}
export function saveSettings(s: AgentSettings): void { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); }

const tools: Anthropic.Beta.BetaTool[] = TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema }));

/** One conversation. `send` runs the tool loop until Claude ends its turn, reporting each step through `onChange`. */
export class AgentSession {
  readonly entries: AgentEntry[] = [];
  private readonly history: Anthropic.Beta.BetaMessageParam[] = [];
  private abort: AbortController | null = null;

  constructor(private readonly store: Store, private readonly onChange: () => void) {}

  get busy(): boolean { return this.abort !== null; }
  stop(): void { this.abort?.abort(); }

  async send(text: string, settings: AgentSettings): Promise<void> {
    if (this.abort || !text.trim()) return;
    if (!settings.apiKey && !settings.baseURL) { this.push({ kind: 'error', text: 'Add an API key first.' }); return; }
    const client = new Anthropic({
      apiKey: settings.apiKey || 'none',
      baseURL: settings.baseURL || undefined,
      // The key is the user's own, typed into their own studio, and the request goes from their machine.
      dangerouslyAllowBrowser: true,
    });
    this.abort = new AbortController();
    this.push({ kind: 'user', text });
    this.history.push({ role: 'user', content: text });
    try {
      for (let turn = 0; turn < 40; turn++) {
        const res = await client.beta.messages.create({
          model: settings.model || DEFAULT_MODEL,
          max_tokens: 16000,
          system: SYSTEM_PROMPT,
          tools,
          messages: this.history,
          cache_control: { type: 'ephemeral' },
          output_config: { effort: settings.effort },
          // On a policy decline, the API retries on a fallback model it picks by category.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        }, { signal: this.abort.signal });
        this.history.push({ role: 'assistant', content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
        for (const b of res.content) if (b.type === 'text' && b.text.trim()) this.push({ kind: 'text', text: b.text });
        if (res.stop_reason === 'refusal') { this.push({ kind: 'error', text: 'Claude declined this request.' }); return; }
        if (res.stop_reason === 'max_tokens') { this.push({ kind: 'error', text: 'The reply was cut off (output limit). Ask again with a smaller step.' }); return; }
        const calls = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
        if (res.stop_reason !== 'tool_use' || !calls.length) return;
        const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        for (const call of calls) {
          const at = this.entries.length;
          this.push({ kind: 'tool', name: call.name, input: call.input, done: false });
          const r = await runTool(this.store, call.name, call.input);
          // A new object, so the panel sees the call finish.
          this.entries[at] = { kind: 'tool', name: call.name, input: call.input, done: true, ...(r.ok ? { result: r.result } : { error: r.error }) };
          this.onChange();
          results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(r.ok ? r.result : { error: r.error }), ...(r.ok ? {} : { is_error: true }) });
        }
        this.history.push({ role: 'user', content: results });
      }
      this.push({ kind: 'error', text: 'Stopped after 40 steps. Ask again to continue.' });
    } catch (e) {
      if (e instanceof Anthropic.APIUserAbortError) this.push({ kind: 'error', text: 'Stopped.' });
      else if (e instanceof Anthropic.AuthenticationError) this.push({ kind: 'error', text: 'The API key was refused.' });
      else if (e instanceof Anthropic.RateLimitError) this.push({ kind: 'error', text: 'Rate limited: try again in a moment.' });
      else if (e instanceof Anthropic.APIError) this.push({ kind: 'error', text: `API error ${e.status ?? ''}: ${e.message}` });
      else this.push({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
      // Keep the history valid: a turn that ended mid-tool-loop must not leave dangling tool calls.
      this.trimDangling();
    } finally {
      this.abort = null;
      this.onChange();
    }
  }

  private trimDangling(): void {
    const last = this.history.at(-1);
    if (last?.role === 'assistant' && Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_use')) this.history.pop();
    if (this.history.at(-1)?.role === 'user' && this.history.length && typeof this.history.at(-1)!.content === 'string') this.history.pop();
  }

  private push(e: AgentEntry): void { this.entries.push(e); this.onChange(); }
}
