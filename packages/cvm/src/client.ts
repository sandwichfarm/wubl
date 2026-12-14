import { createHash, randomUUID } from 'node:crypto';
import { frameIdea } from './contract.ts';

/** One CVM tool call. Results are domain objects (napplet-cvm returns them directly in JSON-RPC `result`). */
export type CvmCaller = (tool: string, args: Record<string, unknown>, opts?: { timeoutMs?: number }) => Promise<Record<string, unknown>>;

export interface MakeOptions {
  readonly idea: string;
  readonly role: 'instrument' | 'effect';
  /** Spend cap in sats for this generation; default: the service's action ceiling. */
  readonly maximum?: number;
  readonly onStage?: (stage: string, detail?: string) => void;
  /** Fetch the artifact bytes (default: global fetch). */
  readonly fetch?: (url: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;
  /** Idempotency key prefix (tests). */
  readonly keyPrefix?: string;
}

export interface MadeModule {
  readonly html: string;
  readonly sha256: string;
  readonly sessionId: string;
  readonly artifactId: string;
  readonly spend?: string;
  readonly idea: string;
}

export class CvmError extends Error {
  readonly status?: string;
  readonly code?: string;
  constructor(message: string, status?: string, code?: string) { super(message); this.status = status; this.code = code; }
}

const str = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? undefined : String(v));

/**
 * idea → verified wubl module HTML, through a napplet CVM:
 * service_info → funded_admission → start_session (blocks until the build is
 * verified) → development_publication {action:"preview"} → fetch index.html
 * from Blossom and check its sha256. The account must already be funded
 * (applet.broker, or the dev faucet); wubl never moves money.
 */
export async function makeModule(call: CvmCaller, o: MakeOptions): Promise<MadeModule> {
  const stage = o.onStage ?? (() => {});
  const key = (what: string) => `${o.keyPrefix ?? 'wubl'}:${what}:${randomUUID()}`;
  const idea = frameIdea(o.idea, o.role);

  stage('service');
  const info = await call('service_info', {});
  if (info.available === false) throw new CvmError('the CVM is not accepting work right now', 'unavailable');
  const ceiling = Number(info.actionCeilingSat ?? 0);
  const maximum = o.maximum ?? ceiling;
  if (!(maximum > 0)) throw new CvmError('no spend cap: pass --max <sats>');
  if (ceiling && maximum < ceiling) throw new CvmError(`--max ${maximum} is below this CVM's action ceiling (${ceiling} sats)`);

  stage('admission', `${maximum} sats cap`);
  const adm = await call('funded_admission', { idempotencyKey: key('admission'), requestedCap: String(maximum), unit: 'sat' });
  if (adm.status !== 'accepted') {
    throw new CvmError(adm.status === 'capacity_unavailable' ? 'the CVM is busy; try again shortly' : `admission ${str(adm.status)}: fund the account first`, str(adm.status), str(adm.code));
  }

  stage('generating', 'the CVM writes, builds and verifies the module');
  const run = await call('start_session', { admissionReference: adm.admissionReference, idempotencyKey: key('generation'), maximum: String(maximum), idea }, { timeoutMs: 540_000 });
  if (run.status !== 'completed' || !run.artifactId || !run.sessionId) {
    throw new CvmError(`generation ${str(run.status) ?? 'failed'}${run.code ? ` (${str(run.code)})` : ''}`, str(run.status), str(run.code));
  }
  const sessionId = String(run.sessionId); const artifactId = String(run.artifactId);

  stage('fetching', artifactId);
  const prev = await call('development_publication', { action: 'preview', sessionId, artifactId });
  const files = (prev.files ?? (prev.preview as Record<string, unknown> | undefined)?.files) as { path?: string; sha256?: string; url?: string }[] | undefined;
  const index = files?.find((f) => f.path === 'index.html' || f.path === '/index.html');
  if (!index?.url || !index.sha256) throw new CvmError('the CVM returned no index.html for this build', str(prev.status));
  const res = await (o.fetch ?? fetch)(index.url);
  if (!res.ok) throw new CvmError(`fetching the module failed: HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== index.sha256) throw new CvmError(`the fetched module does not match its hash (${sha256.slice(0, 12)}… ≠ ${index.sha256.slice(0, 12)}…)`);

  return { html: bytes.toString('utf8'), sha256, sessionId, artifactId, spend: str(run.confirmedSpend), idea };
}
