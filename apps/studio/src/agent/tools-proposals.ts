/**
 * The agent's view of its proposals (COLLABORATE mode): which of its changes wait for the musician, and which they
 * accepted or rejected. Accepting and rejecting are the musician's alone, so there is no tool for them.
 */
import { obj, type AgentTool } from './args.ts';
import { proposalView } from './proposals.ts';

export const PROPOSAL_TOOLS: readonly AgentTool[] = [
  {
    name: 'proposals',
    description: 'In COLLABORATE mode every change you make is a proposal: it plays at once, and the musician accepts or rejects each one in the AGENT panel (a rejected change is taken back out of the project). This lists your proposals with their status (pending, accepted, rejected), the tracks and parts each touched, and how many may wait before you must stop and ask. Check it before building on an earlier change, and never redo a rejected one unless asked.',
    inputSchema: obj({}),
    readOnly: true,
    run(store) {
      const names = new Map(store.project.tracks.map((t, i) => [t.id, `${i + 1} ${t.name}`]));
      store.takeDecisionsNote();
      return { mode: store.agentMode, ...(proposalView(store.proposals, names) as object) };
    },
  },
];
