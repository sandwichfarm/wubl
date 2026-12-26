import { verdict, type Verified } from './artifact-verdict.ts';

type Verify = typeof import('./generated/verification.js').verifyPublication;
export type ReadBlob = Parameters<Verify>[1];

/** Load the local Rust library only when the first signed publication needs it. */
export async function verifyInWasm(wire: string, read: ReadBlob): Promise<Verified> {
  const { verifyPublication } = await import('./generated/verification.js');
  return verdict(JSON.parse(await verifyPublication(wire, read)));
}
