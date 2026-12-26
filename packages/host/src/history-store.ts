import { decodeArtifact } from './artifact.ts';
import { sha256Hex } from './device-registration.ts';
import { releases } from './history-releases.ts';
import type { ArchivePin } from './archive.ts';

const approved = new Map(releases.map(entry => [entry.hash, entry]));
type Release = (typeof releases)[number];

/** Load only named data pieces from this build. No path is formed from a project field. */
async function restore(name: string, target: Uint8Array, offset: number): Promise<number> {
  const payload: { default: unknown } = await import(`../history/history-${name}.json`, { with: { type: 'json' } });
  const text = payload.default;
  if (typeof text !== 'string' || text.length > 4 * Math.ceil((target.length - offset) / 3))
    throw new Error('invalid historical module data');
  const gzip = decodeArtifact(text);
  const stream = new Blob([gzip]).stream().pipeThrough(new DecompressionStream('gzip'));
  await stream.pipeTo(new WritableStream({
    write(chunk) {
      if (chunk.length > target.length - offset) throw new RangeError('oversized historical module');
      target.set(chunk, offset);
      offset += chunk.length;
    },
  }));
  return offset;
}

async function verifiedBytes(permit: Release) {
  const bytes = new Uint8Array(permit.bytes);
  let offset = 0;
  for (const piece of permit.pieces) offset = await restore(piece, bytes, offset);
  if (offset !== permit.bytes || await sha256Hex(bytes) !== permit.hash)
    throw new Error('historical module integrity check failed');
  return bytes;
}

// Reopening many slots can request one large immutable document at once.
// Share only concurrent reads and retire failures as well as successes.
const opening = new Map<Release, Promise<string>>();
function readDocument(permit: Release): Promise<string> {
  const active = opening.get(permit);
  if (active) return active;
  const pending = verifiedBytes(permit)
    .then(bytes => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes))
    .finally(() => opening.delete(permit));
  opening.set(permit, pending);
  return pending;
}

/** The immutable application registry selects the exact projection, size, bytes and privileges. */
export async function openRelease(address: string, pin: ArchivePin) {
  const permit = approved.get(pin.hash);
  if (!permit || permit.address !== address || pin.protocol !== 'flow' || pin.projection !== permit.projection
    || pin.eventId !== undefined) throw new Error('saved module pin differs from available versions or is no longer approved');

  const common = { address, title: permit.title, hash: permit.hash, protocol: 'flow' as const };
  const source = permit.projection === 'iframe'
    ? Object.freeze({ ...common, projection: 'iframe' as const, html: await readDocument(permit) })
    : Object.freeze({ ...common, projection: 'wasm' as const, wasm: await verifiedBytes(permit) });
  return { source, permit };
}
