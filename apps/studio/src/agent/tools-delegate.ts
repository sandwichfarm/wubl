/**
 * The `delegate` tool's schema. Its work is in agent/delegate.ts, plugged in when the agent panel loads (that file
 * runs conversations, which import the tools: importing it here would make a cycle).
 */
import type { Store } from '../state.svelte.ts';
import { ToolError, type AgentTool } from './args.ts';

let impl: ((store: Store, input: Record<string, unknown>) => Promise<unknown>) | null = null;
export function setDelegateImpl(f: typeof impl): void { impl = f; }

const DESCRIPTION = 'Hand parts of the job to sub-agents that work at the same time: other connections the musician put on the TEAM, or other models of one (a ChatGPT plan sign-in can run several of its models). action "team" lists who you may use, each with what it can do (tools, sees, hears, speaks, music) and whether it is an agent or a sound model. action "run" (default) starts tasks [{ to (a team member\'s name, as "team" lists it), task (everything it needs to know: it sees only this, not your conversation), tracks [n] (the tracks it may change; give each sub-agent its own) }] and returns when all have ended, with each one\'s answer, the tools it used and its state (done, failed, paused when a plan\'s usage limit was hit, stopped). A sound model\'s task is a sound commission: describe the sound (it makes music clips, a voice, or speech; see "team"); paid ones wait for the musician\'s approval. Use it for parts that don\'t depend on each other; do the joining up yourself afterwards (listen, then adjust).';

export const DELEGATE_TOOLS: readonly AgentTool[] = [
  {
    name: 'delegate',
    description: DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['team', 'run'] },
        tasks: { type: 'array', maxItems: 8, items: { type: 'object', properties: { to: { type: 'string' }, task: { type: 'string' }, tracks: { type: 'array', items: { type: 'integer' } } }, required: ['to', 'task'] } },
      },
    },
    run(store, input) {
      if (!impl) throw new ToolError('delegation is not available here (only the studio\'s own agent can hand work out)');
      return impl(store, input);
    },
  },
];
