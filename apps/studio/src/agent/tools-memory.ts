import { offer } from '../chat-actions/registry.ts';
import { suggestMusicalMemory } from '../chat-actions/musical-memory.ts';
import { obj, str, type AgentTool } from './args.ts';

export const MEMORY_TOOLS: readonly AgentTool[] = [
  {
    name: 'suggest_musical_memory',
    description: 'Offer a musician-confirmed musical memory in chat. Use when the musician asks you to remember an aesthetic preference, feedback or a technique across projects. Propose a short reusable note without private project details. Only the musician can save and share it with the selected model by pressing the card button.',
    inputSchema: obj({ note: { type: 'string', maxLength: 400 } }, ['note']),
    readOnly: true,
    run(_store, args) {
      const note = str(args.note, 'note', 400).replace(/\s+/g, ' ').trim();
      return offer({ ok: true, status: 'awaiting_musician' }, [suggestMusicalMemory(note)]);
    },
  },
];
