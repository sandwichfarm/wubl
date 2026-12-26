/** Decode the build's embedded bytes to one new, independently owned
 * allocation per admission. The caller still verifies the exact digest. */
export function decodeArtifact(value: string): Uint8Array<ArrayBuffer> {
  if ('fromBase64' in Uint8Array && typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(value);
  const bytes = atob(value);
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = bytes.charCodeAt(i);
  return out;
}
