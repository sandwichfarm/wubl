/**
 * Connect to a napplet CVM over ContextVM (MCP over Nostr), as napplet/cvm's
 * docs/implementers/connect.md describes. The ContextVM packages are optional
 * peers, loaded only here: `pnpm add @contextvm/sdk@0.13.10 @contextvm/mcp-sdk@1.30.0 zod@4`.
 */
import type { CvmCaller } from './client.ts';

export interface CvmConfig {
  /** From the CVM's public cvm.json. */
  readonly relayUrl: string;
  readonly servicePubkey: string;
  /** The client identity (hex secret key). Owns the account and projects. */
  readonly clientSecretHex: string;
}

const load = (name: string) => import(/* @vite-ignore */ name).catch(() => {
  throw new Error(`${name} is not installed: pnpm add @contextvm/sdk@0.13.10 @contextvm/mcp-sdk@1.30.0 zod@4`);
});

export async function connectCvm(cfg: CvmConfig): Promise<{ call: CvmCaller; close(): Promise<void> }> {
  const [{ Client }, transportMod, coreMod, signerMod, { z }] = await Promise.all([
    load('@contextvm/mcp-sdk/client'), load('@contextvm/sdk/transport'), load('@contextvm/sdk/core'), load('@contextvm/sdk/signer'), load('zod'),
  ]);
  const client = new Client({ name: 'wubl', version: '0.1.0' });
  const transport = new transportMod.NostrClientTransport({
    signer: new signerMod.PrivateKeySigner(cfg.clientSecretHex),
    relayHandler: [cfg.relayUrl],
    serverPubkey: cfg.servicePubkey,
    encryptionMode: coreMod.EncryptionMode.REQUIRED,
    logLevel: 'silent',
  });
  await client.connect(transport);
  const call: CvmCaller = async (name, args, opts) =>
    client.request({ method: 'tools/call', params: { name, arguments: args } }, z.object({}).passthrough(), { timeout: opts?.timeoutMs ?? 30_000 });
  return { call, close: () => client.close() };
}
