/**
 * Every in-chat action type, registered. Add a new one by writing its module (see sound-approval.ts) and importing
 * it here; the chat card (ui/ChatAction.svelte) and conversation files need nothing else.
 */
export * from './registry.ts';
export { soundApproval, soundApprovalRef, SOUND_APPROVAL } from './sound-approval.ts';
export { musicalMemoryAction } from './musical-memory.ts';
