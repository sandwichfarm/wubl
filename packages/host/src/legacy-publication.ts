import type { Event } from 'nostr-tools';
import type { Verified } from './artifact-verdict.ts';
import { sha256Hex } from './artifact-digest.ts';

export interface LegacyIdentity {
  /** In-memory authentication for the original signed historical document. */
  legacyProof?: object;
  eventId?: string;
  dTag?: string;
}

type Publication = Extract<Verified, { protocol: 'napplet' }>;
const checked = new WeakMap<object, Publication>();

/** Issue only after the verifier has checked the event, every blob and the
 * saved pin. A legacy aggregate hash can differ from its decoded index page. */
export function attestPublication(artifact: Publication, event: Event, blobs: ReadonlyMap<string, Uint8Array>): object {
  const aggregate = event.tags.some(([name, hash, marker]) => name === 'x' && hash === artifact.hash && marker === 'aggregate');
  const files = aggregate ? event.tags.filter(([name, path, hash]) => name === 'path' && path && hash) : [];
  const index = files.find(([, path]) => path === '/' || path === 'index.html' || path === '/index.html');
  const hash = aggregate ? index?.[2] : artifact.hash;
  const bytes = hash && blobs.get(hash);
  if (!bytes || files.some(tag => !blobs.has(tag[2]!))) throw new Error('verified module bytes missing');
  // Match the historical Rust text decoder exactly. Only the original stored
  // bytes, including any BOM and non-UTF-8 values, belong in a saved project.
  if (new TextDecoder().decode(bytes) !== artifact.html) throw new Error('publication verifier changed the signed HTML');
  const proof = Object.freeze({});
  checked.set(proof, { ...artifact });
  return proof;
}

/** Preserve the public signed digest. Authenticate the separate execution
 * copy even for old aggregates and HTML decoded with the historical BOM rule. */
export async function legacyDocumentHash(source: string, hash: string, options: LegacyIdentity) {
  const { legacyProof, eventId, dTag } = options;
  if (legacyProof === undefined && eventId === undefined && dTag === undefined) return hash;
  const publication = legacyProof && checked.get(legacyProof);
  if (!publication || publication.eventId !== eventId || publication.dTag !== dTag ||
      publication.hash !== hash || publication.html !== source) {
    throw new Error('historical document differs from its verified publication');
  }
  return sha256Hex(source);
}
