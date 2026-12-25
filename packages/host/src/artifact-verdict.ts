/** A reply identifies the exact signed bytes retained by the shell. */
interface Identity {
  readonly title: string;
  readonly hash: string;
  readonly dTag: string;
  readonly eventId: string;
}
export type Verified = Identity & (
  | { readonly protocol: 'napplet'; readonly projection: 'iframe'; readonly html: string }
  | { readonly protocol: 'flow'; readonly projection: 'iframe'; readonly version: 1; readonly html: string }
  | { readonly protocol: 'flow'; readonly projection: 'wasm'; readonly version: 1; readonly html?: never }
);

export const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function identity(value: Record<string, unknown>): Identity {
  const { title, hash, dTag, eventId } = value;
  if (typeof title === 'string' && isHash(hash) && typeof dTag === 'string' && isHash(eventId)) {
    return { title, hash, dTag, eventId };
  }
  throw new Error('invalid publication verifier response');
}

/** Use the same discriminated record for local Wasm, a worker and a native helper. */
export function verdict(value: Record<string, unknown>): Verified {
  const fields = identity(value);
  const { protocol, projection, version, html } = value;
  if (projection === 'iframe' && typeof html === 'string') {
    if (protocol === 'napplet' && version === undefined) return { ...fields, protocol, projection, html };
    if (protocol === 'flow' && version === 1) return { ...fields, protocol, projection, version, html };
  }
  if (projection === 'wasm' && protocol === 'flow' && version === 1 && html === undefined && fields.dTag === '') {
    return { ...fields, protocol, projection, version };
  }
  throw new Error('invalid publication verifier response');
}
