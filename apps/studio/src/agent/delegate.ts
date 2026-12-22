/**
 * The chat agent hands parts of a job to sub-agents: other connections, or other models of the same connection (a
 * ChatGPT plan sign-in can run any model of the account's catalog, one per request), and models that make sound.
 *
 * - One `delegate` call starts every task and returns when all have ended, so the chat agent's turn (and its
 *   UNDO THIS TURN) covers what they did. The model requests run in parallel, up to TEAM's AT ONCE.
 * - Sub-agents edit the one song through the same tools, one write at a time (the store's undo transactions are
 *   not built for two at once). With EDIT OWN TRACKS each owns the tracks it was handed: a write naming a track
 *   another running sub-agent owns waits until that one ends. READ ONLY gives them only tools that change nothing.
 * - Sub-agents cannot delegate further, and cannot approve paid sound (no agent can: sound/policy.ts).
 * - A task for a sound model becomes a sound commission (the same approval and budget rules as the GENERATE form).
 * - OpenAI's hosted multi-agent mode is not allowed on ChatGPT plan usage, so all of this runs in wubl.
 */
import type { Store } from '../state.svelte.ts';
import { Conversation, stopHooks, type PlanAuth } from './claude.ts';
import { modelOf, type Connection } from './connections.ts';
import { canAgent, canSound, CAP_LABEL, CAPS, type Caps, type SoundKind } from './capabilities.ts';
import { intIn, opt, str, ToolError, type AgentTool } from './args.ts';
import { setDelegateImpl } from './tools-delegate.ts';

const arr = (v: unknown, what: string): unknown[] => { if (!Array.isArray(v)) throw new ToolError(`${what} must be a list`); return v; };
const obj = (v: unknown, what: string): Record<string, unknown> => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ToolError(`${what} must be an object`); return v as Record<string, unknown>; };
import { runTool, TOOLS, type ToolOutcome } from './tools.ts';
import { SYSTEM_PROMPT } from './prompt.ts';
import { KIND_TYPES } from '../sound/llm.ts';
import { estimate } from './usage.ts';
import { offer, soundApprovalRef, type ChatActionRef } from '../chat-actions/index.ts';

export type TeamMode = 'own' | 'read';
export interface TeamSettings { readonly max: number; readonly mode: TeamMode }
export const TEAM_MAX = [1, 2, 4, 6] as const;
const TEAM_KEY = 'wubl.agent.team';
export function loadTeam(): TeamSettings {
  try { const t = JSON.parse(localStorage.getItem(TEAM_KEY) ?? '{}') as Partial<TeamSettings>; return { max: TEAM_MAX.includes(t.max as 1) ? t.max! : 4, mode: t.mode === 'read' ? 'read' : 'own' }; } catch { return { max: 4, mode: 'own' }; }
}
export function saveTeam(t: TeamSettings): void { try { localStorage.setItem(TEAM_KEY, JSON.stringify(t)); } catch { /* full */ } }

/** Someone the chat agent may hand work to: a connection with one of its models. */
export interface Member {
  readonly conn: Connection;
  readonly model: string;
  readonly caps: Caps;
  /** Set when this member makes sound (it is a sound provider, not a tool-using agent). */
  readonly sound: SoundKind | null;
}
export const memberName = (m: Member): string => (m.model === modelOf(m.conn) || !m.conn.subModels?.length ? m.conn.name : `${m.conn.name} · ${m.model}`);

export interface DelegateHost {
  members(): readonly Member[];
  team(): TeamSettings;
  /** The key (or plan token source) for a connection, opened just before use. */
  open(c: Connection): Promise<string | PlanAuth>;
  /** Something changed: redraw. */
  changed(): void;
}
let host: DelegateHost | null = null;
export function setDelegateHost(h: DelegateHost | null): void { host = h; }

export type SubState = 'queued' | 'working' | 'waiting' | 'done' | 'failed' | 'stopped' | 'paused';

/** One task and the sub-agent doing it, as the panel shows it. */
export class Sub {
  state: SubState = 'queued';
  steps = 0;
  tools: string[] = [];
  tokens = 0;
  ms = 0;
  answer = '';
  error = '';
  /** What it waits for (a track another sub-agent owns, the musician's approval). */
  waiting = '';
  commission: string | null = null;
  conv: Conversation | null = null;
  private t0 = 0;
  constructor(readonly index: number, readonly member: Member, readonly task: string, readonly tracks: readonly number[]) {}
  get name(): string { return memberName(this.member); }
  get color(): string { return this.member.conn.color; }
  get running(): boolean { return this.state === 'working' || this.state === 'waiting'; }
  start(): void { this.t0 = performance.now(); this.state = 'working'; }
  end(state: SubState): void { this.state = state; this.ms = Math.round(performance.now() - this.t0); }
  stop(): void { if (this.state === 'queued') this.end('stopped'); this.conv?.stop(); }
  /** What the chat agent reads back. */
  out() {
    return {
      to: this.name, model: this.member.model, task: this.task, ...(this.tracks.length ? { tracks: this.tracks } : {}), state: this.state,
      ...(this.answer ? { answer: this.answer } : {}), ...(this.error ? { error: this.error } : {}), ...(this.commission ? { commission: this.commission } : {}),
      steps: this.steps, tools: this.tools, seconds: Math.round(this.ms / 100) / 10, color: this.color,
    };
  }
}

/** One `delegate` call: its tasks, run together. */
export class DelegateRun {
  readonly subs: Sub[];
  done = false;
  private writing: Promise<void> = Promise.resolve();
  /** In-chat actions the sub-agents' work offered, for the delegate call's result. */
  readonly offers: (ChatActionRef | null)[] = [];
  constructor(private readonly store: Store, private readonly h: DelegateHost, tasks: readonly { member: Member; task: string; tracks: readonly number[] }[]) {
    this.subs = tasks.map((t, i) => new Sub(i, t.member, t.task, t.tracks));
  }
  stopAll(): void { for (const s of this.subs) s.stop(); }

  async run(): Promise<void> {
    const max = Math.max(1, this.h.team().max);
    let next = 0;
    const lane = async () => { while (next < this.subs.length) { const s = this.subs[next++]!; if (s.state === 'queued') await this.one(s); } };
    await Promise.all(Array.from({ length: Math.min(max, this.subs.length) }, lane));
    this.done = true;
    this.h.changed();
  }

  /** The tracks a tool call names (from 1), for ownership. */
  static tracksIn(input: unknown): number[] {
    const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const out: number[] = [];
    for (const k of ['track', 'into_track', 'to', 'tracks']) {
      const v = o[k];
      for (const x of Array.isArray(v) ? v : [v]) if (typeof x === 'number' && Number.isInteger(x)) out.push(x);
    }
    return out;
  }

  /** A write waits while another running sub-agent owns a track it names, then waits its turn to write. */
  private async gated(s: Sub, tool: AgentTool | undefined, input: unknown, signal: AbortSignal): Promise<ToolOutcome> {
    if (!tool) return { ok: false, error: 'This tool is unavailable to this sub-agent.' };
    if (tool.readOnly) return runTool(this.store, tool.name, input, signal);
    if (this.h.team().mode === 'own') {
      for (;;) {
        const owner = this.subs.find((o) => o !== s && o.running && o.waiting === '' && DelegateRun.tracksIn(input).some((t) => o.tracks.includes(t)));
        if (!owner) break;
        s.state = 'waiting';
        s.waiting = `wants track ${DelegateRun.tracksIn(input).find((t) => owner.tracks.includes(t))} · after ${owner.name}`;
        this.h.changed();
        await new Promise((r) => setTimeout(r, 250));
        signal.throwIfAborted();
      }
      s.state = 'working'; s.waiting = '';
    }
    const turn = this.writing.then(async (): Promise<ToolOutcome> => {
      // The musician can revoke write access while another task owns the track.
      if (this.h.team().mode !== 'own') return { ok: false, error: 'The team is read-only.' };
      const out = await runTool(this.store, tool.name, input, signal);
      if (out.ok && out.actions) this.offers.push(...out.actions);
      return out;
    });
    this.writing = turn.then(() => {}, () => {});
    return turn;
  }

  private async one(s: Sub): Promise<void> {
    s.start();
    this.h.changed();
    try {
      if (s.member.sound) return await this.sound(s);
      const key = await this.h.open(s.member.conn);
      const mode = this.h.team().mode;
      const tools = TOOLS.filter((t) => t.name !== 'delegate' && (mode === 'own' || t.readOnly));
      const t = Date.now();
      const conv = new Conversation(this.store, { id: `sub-${t}-${s.index}`, title: s.task.slice(0, 60), connection: s.member.conn.id, connectionName: s.member.conn.name, project: null, projectName: '', created: t, updated: t, used: t, pinned: false, messages: 0, bytes: 0, search: '' }, null,
        (c) => { s.steps = c.requests.length; s.tools = c.entries.filter((e) => e.kind === 'tool' && e.done).map((e) => (e.kind === 'tool' ? e.name : '')); this.h.changed(); },
        { tools, system: subPrompt(s, mode), run: (name, input, signal) => this.gated(s, tools.find(t => t.name === name), input, signal) });
      s.conv = conv;
      await conv.send(s.task, { ...s.member.conn, model: s.member.model }, key);
      s.tokens = conv.requests.reduce((n, r) => n + (r.usage ? r.usage.input + r.usage.output : 0), 0) || estimate(JSON.stringify(conv.history));
      const last = conv.entries.at(-1);
      s.answer = conv.entries.filter((e) => e.kind === 'text').map((e) => (e.kind === 'text' ? e.text : '')).join('\n').slice(-1200);
      if (last?.kind === 'error') {
        s.error = last.text;
        s.end(last.plan === 'limit' ? 'paused' : /^Stopped\./.test(last.text) ? 'stopped' : 'failed');
      } else s.end('done');
    } catch (e) {
      s.error = e instanceof Error ? e.message : String(e);
      s.end('failed');
    } finally {
      this.h.changed();
    }
  }

  /** A sound model's task: a commission, from the task's words. It waits for approval like any paid request. */
  private async sound(s: Sub): Promise<void> {
    const sw = this.store.sound;
    if (!sw) throw new Error('sound generation is not available here');
    const kind = s.member.sound!;
    const type = KIND_TYPES[kind].find((t) => new RegExp(`\\b${t}`, 'i').test(s.task)) ?? KIND_TYPES[kind][0]!;
    const { commission } = await sw.commission({ type, description: s.task, name: s.task.slice(0, 40), candidates: 2 }, { actor: 'agent', provider: `conn:${s.member.conn.id}` });
    s.commission = commission.id;
    s.tools = ['sound.commission'];
    this.offers.push(soundApprovalRef(commission));
    s.answer = `commission ${commission.id}: ${commission.status}${commission.status === 'awaiting_approval' ? ' (the musician approves it in the chat or in SAMPLES › COMMISSIONS)' : ''}`;
    if (commission.status === 'awaiting_approval') s.waiting = 'needs your approval';
    s.end(commission.status === 'failed' ? 'failed' : 'done');
  }
}

function subPrompt(s: Sub, mode: TeamMode): string {
  return `${SYSTEM_PROMPT}

You are a SUB-AGENT. The chat agent handed you one part of a larger job and runs other sub-agents at the same time on the same song.
- Do only your part.${s.tracks.length ? ` Change only track${s.tracks.length > 1 ? 's' : ''} ${s.tracks.join(', ')}: they are yours; other tracks belong to other sub-agents.` : ''}${mode === 'read' ? ' You may only read, listen and analyse: report what you find and what you would change.' : ''}
- Don't ask questions: nobody answers. Choose sensibly and say what you chose.
- End with two or three sentences on what you did (or found), for the chat agent.`;
}

/** The runs this page has made, the last one first (the panel draws the running one live). */
export const runs: DelegateRun[] = [];
stopHooks.add(() => { for (const r of runs) if (!r.done) r.stopAll(); });

/** The `delegate` tool's work (agent/tools-delegate.ts holds its schema, so tools.ts needs no import of this file). */
export async function delegate(store: Store, input: Record<string, unknown>): Promise<unknown> {
    const h = host;
    if (!h) throw new ToolError('delegation is not available here (no agent panel)');
    const members = h.members();
    const action = opt(input.action, (v) => str(v, 'action')) ?? (input.tasks ? 'run' : 'team');
    const team = h.team();
    if (action === 'team') {
      return {
        at_once: team.max, sub_agents: team.mode === 'own' ? 'edit the tracks you give them, one write at a time' : 'read only',
        members: members.map((m) => ({ name: memberName(m), model: m.model, role: m.sound ? `sound: ${m.sound} (${KIND_TYPES[m.sound].join(', ')})` : 'agent', can: CAPS.filter((k) => m.caps[k] === 'yes').map((k) => CAP_LABEL[k].toLowerCase()), unknown: CAPS.filter((k) => m.caps[k] === 'unknown').map((k) => CAP_LABEL[k].toLowerCase()) })),
        ...(members.length ? {} : { note: 'nobody is on the TEAM: the musician ticks connections in the ⑂ popover next to the connection picker' }),
      };
    }
    if (action !== 'run') throw new ToolError('action must be "team" or "run"');
    if (!members.length) throw new ToolError('nobody is on the TEAM: ask the musician to tick connections in the ⑂ popover next to the connection picker');
    const list = arr(input.tasks, 'tasks');
    if (!list.length || list.length > 8) throw new ToolError('tasks: 1 to 8');
    const tasks = list.map((raw, i) => {
      const t = obj(raw, `tasks[${i}]`);
      const to = str(t.to, `tasks[${i}].to`).trim().toLowerCase();
      const member = members.find((m) => memberName(m).toLowerCase() === to) ?? members.find((m) => m.conn.name.toLowerCase() === to) ?? members.find((m) => m.model.toLowerCase() === to);
      if (!member) throw new ToolError(`tasks[${i}].to: no team member "${t.to}" (the team: ${members.map(memberName).join(', ')})`);
      const tracks = (opt(t.tracks, (v) => arr(v, 'tracks')) ?? []).map((x) => intIn(x, 1, 64, 'track'));
      return { member, task: str(t.task, `tasks[${i}].task`).slice(0, 4000), tracks };
    });
    const r = new DelegateRun(store, h, tasks);
    runs.unshift(r);
    runs.length = Math.min(runs.length, 20);
    h.changed();
    await r.run();
    // Actions the sub-agents' calls offered (a sound approval) show in the chat that asked for the work.
    return offer({ tasks: r.subs.map((s) => s.out()) }, r.offers);
  }
setDelegateImpl(delegate);

/** Members from connections: each one on the TEAM, with its own model and its extra models. */
export function membersOf(conns: readonly Connection[], capsFor: (c: Connection, model: string) => Caps, soundOf: (c: Connection, model: string) => SoundKind | null): Member[] {
  const out: Member[] = [];
  for (const c of conns) {
    if (!c.roles?.sub) continue;
    for (const model of [...new Set([modelOf(c), ...(c.subModels ?? [])].filter(Boolean))]) {
      const caps = capsFor(c, model);
      const sound = soundOf(c, model);
      // A model that makes sound is always a sound commission: as a text agent it is never asked for audio (a 400 from
      // gpt-audio, which refuses requests with no audio in or out).
      if (sound ? canSound(caps) : canAgent(caps)) out.push({ conn: c, model, caps, sound });
    }
  }
  return out;
}
