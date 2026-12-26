import { isReplaceable } from 'applesauce-core/helpers';
import { isUnlisted } from './files.ts';
import { readDirectory, readGit, readTorrent } from './directory.ts';
import { readItem } from './items.ts';
import { modulePublicationKinds, readManifest } from './module-publication.ts';
import { readAvailability, readRelease } from './releases.ts';
import { readPreferences } from './preferences.ts';
import { readSocial } from './social.ts';
import {
  check, checkTime, coordinate, copyUnsigned, InvalidEvent, kinds, nowSeconds, verifyEnvelope,
  type UnsignedEvent,
} from './wire.ts';

function decode(e: UnsignedEvent, writing: boolean) {
  if (e.kind >= kinds.module && e.kind <= kinds.asset) return readItem(e, writing);
  if (modulePublicationKinds.includes(e.kind)) return readManifest(e);
  switch (e.kind) {
    case kinds.track: case kinds.album: return readRelease(e, writing);
    case kinds.availability: return readAvailability(e);
    case kinds.torrent: return readTorrent(e);
    case kinds.repository: case kinds.state: case kinds.patch: case kinds.pullRequest: return readGit(e);
    case kinds.profile: case kinds.follows: case kinds.relays: case kinds.relaySet:
    case kinds.searchRelays: case kinds.servers: case kinds.auth: case kinds.upload: return readDirectory(e, writing);
    case kinds.preferences: case kinds.draft: case kinds.storage: return readPreferences(e, writing);
    case kinds.quote: case kinds.deletion: case kinds.reaction: case kinds.externalReaction: case kinds.repost: case kinds.comment:
    case kinds.zapRequest: case kinds.receipt: case kinds.label: case kinds.report: case kinds.bookmarks:
    case kinds.interests: case kinds.crate: case kinds.handler: case kinds.recommendation:
      return readSocial(e, writing);
    default: throw new InvalidEvent('Unsupported kind');
  }
}

export function validateUnsigned(input: UnsignedEvent, now = nowSeconds()): void {
  const event = copyUnsigned(input);
  checkTime(event, now);
  // Signed and sent, but never parsed as an item: `parseEvent` refuses it, so nothing can list it.
  if (isUnlisted(event)) return;
  decode(event, true);
}

export function parseEvent(raw: unknown, now = nowSeconds()) {
  const event = verifyEnvelope(raw, now);
  const data = decode(event, false);
  const key = isReplaceable(event.kind) ? coordinate(event) : event.id;
  return { event, key, data };
}

export type ParsedEvent = ReturnType<typeof parseEvent>;

/** Offline bundles and relay queries use exactly the same integrity checks. */
export function parseSidecar(json: string, expected?: { coordinate?: string; id?: string }) {
  check(json.length < 65536, 'Sidecar too large');
  const parsed = parseEvent(JSON.parse(json));
  check((!expected?.coordinate || expected.coordinate === parsed.key)
    && (!expected?.id || expected.id === parsed.event.id), 'Unexpected item version');
  return parsed;
}
