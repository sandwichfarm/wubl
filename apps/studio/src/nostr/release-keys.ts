/** Ledger keys of a song's mix and stems: light, so the Publish window can name them without the nostr builders. */
export const mixKey = (projectId: string) => 'mix:' + projectId;
export const stemsKey = (projectId: string) => 'stems:' + projectId;
