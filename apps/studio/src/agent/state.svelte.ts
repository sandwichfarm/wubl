/** The agent panel's state, kept outside the panel so a conversation survives switching sidebar views. */
import type { Store } from '../state.svelte.ts';
import { AgentSession, loadSettings, saveSettings, type AgentSettings } from './claude.ts';
import { desktopAgent, mcpWanted, setMcp } from './desktop.ts';
import { modelContext, setWebMcp, webMcpWanted } from './webmcp.ts';

export class AgentPanel {
  settings = $state<AgentSettings>(loadSettings());
  /** Bumped whenever the conversation changes. */
  version = $state(0);
  readonly session: AgentSession;
  /** WebMCP: whether the browser has it, and whether the tools are registered. */
  readonly webMcpAvailable = modelContext() !== null;
  webMcp = $state(false);
  /** Desktop: the local MCP endpoint, when on. */
  readonly desktop = desktopAgent() !== null;
  mcp = $state<{ url: string; token: string } | null>(null);
  connectError = $state('');

  constructor(private readonly store: Store) {
    this.session = new AgentSession(store, () => this.version++);
  }

  save(patch: Partial<AgentSettings>): void { this.settings = { ...this.settings, ...patch }; saveSettings(this.settings); }

  async toggleWebMcp(on: boolean): Promise<void> {
    this.connectError = '';
    try { this.webMcp = await setWebMcp(this.store, on); } catch (e) { this.webMcp = false; this.connectError = e instanceof Error ? e.message : String(e); }
  }

  async toggleMcp(on: boolean): Promise<void> {
    this.connectError = '';
    try { this.mcp = await setMcp(this.store, on); } catch (e) { this.mcp = null; this.connectError = e instanceof Error ? e.message : String(e); }
  }

  /** Restore what the user had turned on last time. */
  async restore(): Promise<void> {
    if (this.webMcpAvailable && webMcpWanted()) await this.toggleWebMcp(true);
    if (this.desktop && mcpWanted()) await this.toggleMcp(true);
  }
}

let panel: AgentPanel | null = null;
export function agentPanel(store: Store): AgentPanel { return (panel ??= new AgentPanel(store)); }
