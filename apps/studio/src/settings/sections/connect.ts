import { flag } from '../storage.ts';
import { defineSection, toggle } from '../types.ts';

/** Agents from outside the studio. Opening the studio to them is the musician's decision. */
export const CONNECT = defineSection({
  id: 'connect', title: 'Connect', order: 50,
  help: 'let an agent outside the studio use its tools',
  settings: {
    webmcp: toggle({
      label: 'WebMCP', help: 'offer the studio\'s tools to an agent in this browser', default: false, labels: ['OFF', 'ON'],
      store: flag('wubl.webmcp'), agent: 'read', context: 'AGENT › CONNECT AN AGENT',
    }),
    mcp: toggle({
      label: 'Local MCP endpoint', help: 'serve the studio\'s tools on 127.0.0.1 for agents on this machine (desktop app)', default: false, labels: ['OFF', 'ON'],
      store: flag('wubl.mcp'), agent: 'read', context: 'AGENT › CONNECT AN AGENT', keywords: ['claude code', 'desktop'],
    }),
  },
});
