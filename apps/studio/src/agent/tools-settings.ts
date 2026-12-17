/**
 * The agent's `settings` tool, generated from the registry. The built-in agent, WebMCP and the desktop MCP endpoint
 * all get it through TOOLS, so an agent in any of them sees the same settings with the same rules: hidden ones don't
 * exist for it, read ones say whose they are, write ones change and show the musician what changed.
 */
import { obj, str, ToolError, type AgentTool } from './args.ts';
import { SettingError } from '../settings/registry.ts';
import { settings } from '../settings/instance.ts';
import type { Value } from '../settings/types.ts';

const show = (v: Value): string => (v === null ? 'default' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export const SETTINGS_TOOLS: readonly AgentTool[] = [
  {
    name: 'settings',
    description: 'The musician\'s settings for this browser profile (SETTINGS window, ⌘,): recording defaults, keyboard, the agent\'s own limits, outside connections. '
      + 'list: every setting you may see, by section, with id, value, default, what it accepts and access ("write": you may set it; "read": the musician\'s to set). '
      + 'get {id}: one setting. set {id, value}: change a "write" setting; the musician sees the change and can put it back. '
      + 'Settings marked "read" (the agent mode, budget, team, connections) are the musician\'s decision: ask them instead. Song values (tempo, swing, launch quantise) are not settings: use transport and set_studio.',
    inputSchema: obj({
      action: { type: 'string', enum: ['list', 'get', 'set'] },
      id: { type: 'string', description: 'a setting id from list, e.g. audio.count_in' },
      value: { description: 'set: the new value, of the kind list shows (number, string, true/false, null, or an object of amounts per unit)' },
    }, ['action']),
    run(store, a) {
      try {
        if (a.action === 'list') {
          const view = settings.agentView();
          const sections = settings.registry.sections().map((s) => ({ id: s.id, title: s.title, help: s.help, settings: view.filter((v) => v.id.startsWith(`${s.id}.`)) })).filter((s) => s.settings.length);
          return { sections };
        }
        const id = str(a.id, 'id', 80);
        const one = settings.agentView().find((v) => v.id === id);
        if (a.action === 'get') {
          if (!one) throw new ToolError(`there is no setting "${id}": the list action shows the ones you can see`);
          return one;
        }
        if (a.action === 'set') {
          if (!('value' in a)) throw new ToolError('set needs a value');
          const c = settings.set(id, a.value, 'agent');
          const label = settings.registry.get(id)!.def.label;
          if (JSON.stringify(c.was) !== JSON.stringify(c.now)) store.flash(`agent · ${label.toLowerCase()} ${show(c.was)} → ${show(c.now)} (⌘, to put it back)`);
          return { ok: true, id, was: c.was, now: c.now };
        }
        throw new ToolError('action must be list, get or set');
      } catch (e) {
        if (e instanceof SettingError) throw new ToolError(e.message);
        throw e;
      }
    },
  },
];

