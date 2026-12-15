/**
 * Desktop only: the local MCP endpoint (apps/desktop/mcp.cjs) lets an agent outside the app, such as Claude Code
 * or any MCP client, drive this studio with the same tools as its own agent. Off until the user turns it on.
 */
import type { Store } from '../state.svelte.ts';
import { runTool, TOOLS } from './tools.ts';

interface AgentBridge {
  mcp(on: boolean, tools?: unknown): Promise<{ url: string; token: string } | null>;
  copy?(text: string): Promise<void>;
  serve(run: (name: string, input: unknown) => Promise<{ ok: boolean; result?: unknown; error?: string; media?: readonly unknown[] }>): void;
}
declare global { interface Window { wublAgent?: AgentBridge } }

const PREF = 'wubl.mcp';
let serving = false;

export const desktopAgent = (): AgentBridge | null => window.wublAgent ?? null;
export const mcpWanted = (): boolean => localStorage.getItem(PREF) === '1';

export async function setMcp(store: Store, on: boolean): Promise<{ url: string; token: string } | null> {
  const bridge = desktopAgent();
  if (!bridge) return null;
  localStorage.setItem(PREF, on ? '1' : '0');
  if (on && !serving) {
    serving = true;
    bridge.serve(async (name, input) => {
      store.flash(`agent · ${name.replace(/_/g, ' ')}`);
      return runTool(store, name, input);
    });
  }
  return bridge.mcp(on, on ? TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, readOnly: !!t.readOnly })) : undefined);
}
