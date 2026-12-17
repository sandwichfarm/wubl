/**
 * Which relays a module address (naddr / nevent) is looked up on besides its own hints: the signed-in account's
 * relays from Nostr settings, else (nobody signed in, or none set) the host's public defaults. Kept apart from the
 * account module so the audio studio can read it without loading nostr.
 */
let source: (() => readonly string[] | undefined) | null = null;

export function setAddressRelays(fn: (() => readonly string[] | undefined) | null): void { source = fn; }

export function addressRelays(): readonly string[] | undefined {
  const r = source?.();
  return r && r.length ? [...r] : undefined;
}
