import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseStrictDocument } from '@sandwichfarm/flow/strict';
import { runWubl } from '@wubl/conformance';
import { SimplePool } from 'nostr-tools/pool';
import { validateEvent, verifyEvent, type Event, type EventTemplate } from 'nostr-tools/pure';
import { defaultDescription, withWublTopic } from './deploy.ts';
import { slug } from './make.ts';

interface FlowDeployment {
  file: string;
  signed?: string;
  dryRun: boolean;
  relays: string[];
  servers: string[];
}

function endpoints(values: string[], scheme: 'https:' | 'wss:') {
  if (!values.length) throw new Error('Provide --server https://… and --relay wss://…');
  return [...new Set(values.map(value => {
    const url = new URL(value);
    if (url.protocol !== scheme || url.username || url.password || url.search || url.hash) {
      throw new Error('Expected a ' + scheme + ' endpoint without credentials, query or fragment');
    }
    return url.href.replace(/\/$/, '');
  }))];
}

/** No pin is accepted from a publisher. Check precisely the bytes the signer will identify. */
async function inspect(file: string) {
  const wasm = /\.wasm$/i.test(file);
  if (!wasm && !/\.html$/i.test(file)) throw new Error('Expected a FLOW .html or .wasm file');
  const bytes = readFileSync(file);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const source = wasm ? bytes : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const document = typeof source === 'string' ? parseStrictDocument(source) : undefined;
  const { hello, checks } = await runWubl(source, { protocol: 'flow' });
  const errors = checks.filter(check => !check.ok && check.severity === 'error');
  if (!hello || errors.length) throw new Error('FLOW conformance failed. ' + errors.map(check => check.name).join(', '));
  return { digest, wasm, size: bytes.length, title: document?.title || hello.name, role: hello.role };
}

type Artifact = Awaited<ReturnType<typeof inspect>>;

function manifest(artifact: Artifact, servers: string[], createdAt: number) {
  const { title, role, wasm, digest } = artifact;
  const target = wasm ? digest : `flow-${slug(title)}-${digest.slice(0, 16)}`;
  const kind = wasm ? 1063 : 35129;
  const selector = wasm
    ? [['flow', 'wasm/1'], ['m', 'application/wasm'], ['url', servers[0] + '/' + digest]]
    : [['d', target], ['T', 'flow'], ...servers.map(server => ['server', server])];
  const topics = withWublTopic([], role).map(topic => ['t', topic]);
  const template: EventTemplate = {
    kind, created_at: createdAt, content: defaultDescription(artifact),
    tags: [...selector, ['x', digest], ['title', title], ...topics],
  };
  return { item: { kind, target }, artifactHash: digest, template };
}

function readSignature(file: string): Event {
  const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!validateEvent(data) || !('id' in data) || !('sig' in data) || typeof data.id !== 'string' || typeof data.sig !== 'string') throw new Error('Expected a signed event');
  const { id, pubkey, sig, created_at, kind, tags, content } = data;
  return { id, pubkey, sig, created_at, kind, tags, content };
}

/** A host signs the exact dry-run template. Changing even one selector or topic invalidates this plan. */
function verifySignature(event: Event, template: EventTemplate) {
  if (!Number.isSafeInteger(event.created_at) || event.created_at < 0 ||
      event.kind !== template.kind || event.content !== template.content ||
      JSON.stringify(event.tags) !== JSON.stringify(template.tags) || !verifyEvent(event)) {
    throw new Error('Signed event does not match the FLOW publication or has an invalid signature');
  }
}

/** A host stages the blob before publication. Verify all bytes before contacting any relay. */
async function verifyBlob(server: string, { digest, size }: Artifact) {
  const response = await fetch(server + '/' + digest, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  if (!response.ok || !response.body) throw new Error('Stage the artifact at ' + server + '/' + digest);
  const reader = response.body.getReader();
  const hash = createHash('sha256');
  let count = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      count += value.length;
      if (count > size) throw new Error('Staged artifact exceeds the signed size');
      hash.update(value);
    }
  } finally {
    await reader.cancel();
  }
  if (hash.digest('hex') !== digest) throw new Error('Staged artifact digest mismatch');
}

async function publish(event: Event, relays: string[]) {
  const pool = new SimplePool({ enableReconnect: false });
  try {
    await Promise.all(pool.publish(relays, event, { maxWait: 15_000 }));
  } finally {
    pool.destroy();
  }
}

export async function deployFlow(options: FlowDeployment) {
  const { signed, file, dryRun } = options;
  if (!dryRun && !signed) throw new Error('Use --dry-run to prepare a template or --signed <event.json> to publish it');
  const relays = endpoints(options.relays, 'wss:');
  const blossomServers = endpoints(options.servers, 'https:');
  const artifact = await inspect(file);
  if (artifact.wasm && blossomServers.length !== 1) throw new Error('A Wasm descriptor identifies one --server');
  const signedEvent = signed ? readSignature(signed) : undefined;
  const plan = manifest(artifact, blossomServers, signedEvent?.created_at ?? Math.floor(Date.now() / 1000));
  if (signedEvent) {
    verifySignature(signedEvent, plan.template);
    if (!dryRun) {
      await Promise.all(blossomServers.map(server => verifyBlob(server, artifact)));
      await publish(signedEvent, relays);
    }
  }
  return { dryRun, manifests: [{ ...plan, signedEvent }], relays, blossomServers };
}
