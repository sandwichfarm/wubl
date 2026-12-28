/** Only unavailability permits the editor to try an independently verified saved copy. */
export class DeviceUnavailableError extends Error {}

const MiB = 1024 * 1024;
export const artifactLimit = (projection: 'iframe' | 'wasm') => projection === 'wasm' ? 4 * MiB : MiB;
const request = { credentials: 'omit', referrerPolicy: 'no-referrer' } as const;

async function boundedBody(response: Response, limit: number): Promise<Uint8Array> {
  const size = Number(response.headers.get('Content-Length'));
  if (!response.body || size > limit) throw new RangeError('missing or oversized module body');
  const reader = response.body.getReader();
  const result = new Uint8Array(limit);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return result.slice(0, length);
      if (value.length > limit - length) throw new RangeError('oversized module body');
      result.set(value, length);
      length += value.length;
    }
  } finally {
    await reader.cancel();
  }
}

function fileUrl(server: string, hash: string, projection: 'iframe' | 'wasm'): string {
  const url = new URL(server);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new Error('module publication requires HTTPS');
  }
  if (projection === 'wasm') return server;
  if (url.search) throw new Error('invalid module server');
  return server.replace(/\/+$/, '') + '/' + hash;
}

/** Web uses Blossom server hints. A signed Wasm URL denotes the complete file. */
export async function fetchArtifact(hash: string, servers: readonly string[], flow?: 'iframe' | 'wasm'): Promise<Uint8Array> {
  const errors: string[] = [];
  for (const server of servers) {
    const url = flow ? fileUrl(server, hash, flow) : server.replace(/\/+$/, '') + '/' + hash;
    try {
      const options = flow ? { ...request, redirect: 'error' as const, signal: AbortSignal.timeout(15_000) } : request;
      const response = await fetch(url, options);
      if (!response.ok) errors.push(`${server}: ${response.status}`);
      else if (flow) return await boundedBody(response, artifactLimit(flow));
      else return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (error instanceof RangeError) throw error;
      errors.push(`${server}: ${String(error)}`);
    }
  }
  throw new DeviceUnavailableError(`blob ${hash.slice(0, 12)}… unavailable (${errors.join('; ') || 'no servers'})`);
}
