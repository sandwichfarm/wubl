import { AGENT_MODES } from '../../agent/guard.ts';
import { field, raw } from '../storage.ts';
import { choice, defineSection, link } from '../types.ts';

/** What an agent may do, spend and hand on. All of it is the musician's to set: agents may read it. */
export const AGENT = defineSection({
  id: 'agent', title: 'Agent', order: 40,
  help: 'what an agent may do, spend and hand on',
  settings: {
    mode: choice({
      label: 'Mode', help: 'how far the agent may go without you', options: AGENT_MODES, default: 'collaborate',
      labels: { suggest: 'SUGGEST', assist: 'ASSIST', collaborate: 'COLLAB', autopilot: 'AUTOPILOT' },
      store: raw('wubl.agentMode'), agent: 'read', context: 'AGENT panel',
    }),
    budget: choice({
      label: 'Budget per request', help: 'tool rounds before the agent stops and reports', options: [10, 50, 200, 'auto'], default: 50,
      labels: { auto: 'AUTO' }, store: raw('wubl.agent.budget', (s) => (s === 'auto' ? 'auto' : Number(s))), agent: 'read', context: 'chat BUDGET',
    }),
    team_max: choice({
      label: 'Team at once', help: 'sub-agents the agent may run in parallel', options: [1, 2, 4, 6], default: 4,
      store: field('wubl.agent.team', 'max'), agent: 'read', context: '⑂ TEAM', keywords: ['delegate', 'parallel'],
    }),
    team_mode: choice({
      label: 'Sub-agents may', help: 'change the tracks they are given, or only read', options: ['own', 'read'], default: 'own',
      labels: { own: 'OWN TRACKS', read: 'READ ONLY' }, store: field('wubl.agent.team', 'mode'), agent: 'read', context: '⑂ TEAM',
    }),
    keys: link({ label: 'Key vault', help: 'API keys, sign-ins and a nostr key, sealed by this computer’s keystore or a passphrase', button: 'KEYS', keywords: ['passphrase', 'api key', 'keystore', 'keychain', 'secrets'] }),
    connections: link({ label: 'Connections', help: 'providers, models and keys the agent can use', button: 'MANAGE', keywords: ['model', 'provider', 'openrouter', 'claude', 'chatgpt'] }),
  },
});
