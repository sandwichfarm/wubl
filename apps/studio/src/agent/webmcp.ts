/**
 * Experimental: offer the studio's tools to an agent in the browser through WebMCP
 * (`document.modelContext.registerTool`, Chrome; `navigator.modelContext` before Chrome 152).
 * Browser only: the desktop app offers the same tools over its local MCP endpoint instead. Off until the user
 * turns it on; turning it off aborts every registration.
 */
import type { Store } from '../state.svelte.ts';
import { runTool, TOOLS } from './tools.ts';

interface ModelContext {
  registerTool(tool: {
    name: string; description: string; inputSchema: object;
    annotations?: { readOnlyHint?: boolean; consequentialHint?: boolean; untrustedContentHint?: boolean };
    execute(input: Record<string, unknown>, ctx?: { signal?: AbortSignal }): Promise<string>;
  }, opts?: { signal?: AbortSignal }): Promise<unknown> | unknown;
}

const PREF = 'wubl.webmcp';

/** The page's model context, if the browser has one. Never on the desktop app. */
export function modelContext(): ModelContext | null {
  if ((window as { wublAudio?: unknown }).wublAudio) return null;
  const d = (document as unknown as { modelContext?: ModelContext }).modelContext;
  const n = (navigator as unknown as { modelContext?: ModelContext }).modelContext;
  const mc = d ?? n;
  return mc && typeof mc.registerTool === 'function' ? mc : null;
}

export const webMcpWanted = (): boolean => localStorage.getItem(PREF) === '1';

let controller: AbortController | null = null;

export function webMcpOn(): boolean { return controller !== null; }

/** Register (true) or withdraw (false) every tool. Returns whether they are registered afterwards. */
export async function setWebMcp(store: Store, on: boolean): Promise<boolean> {
  localStorage.setItem(PREF, on ? '1' : '0');
  controller?.abort();
  controller = null;
  const mc = modelContext();
  if (!on || !mc) return false;
  const ac = new AbortController();
  controller = ac;
  await Promise.all(TOOLS.map((t) => mc.registerTool({
    name: `wubl_${t.name}`,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: { readOnlyHint: !!t.readOnly, consequentialHint: !!t.consequential },
    async execute(input, ctx) {
      store.flash(`agent · ${t.name.replace(/_/g, ' ')}`);
      const r = await runTool(store, t.name, input, ctx?.signal);
      return JSON.stringify(r.ok ? r.result : { error: r.error });
    },
  }, { signal: ac.signal })));
  return true;
}
