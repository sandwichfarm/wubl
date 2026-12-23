import { fileURLToPath } from 'node:url';
import { preview } from 'vite';

const host = '127.0.0.1';
const studio = fileURLToPath(new URL('../', import.meta.url));

function fixedPort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('WUBL_PORT must be a fixed TCP port between 1 and 65535');
  }
  return port;
}

export const previewPort = fixedPort(process.env.WUBL_PORT ?? 4317);
export const previewOrigin = `http://${host}:${previewPort}`;

/** Wait for this worktree's server to bind. A busy port must fail before the test can visit a different build. */
export function startPreview({ port = previewPort, root = studio, outDir } = {}) {
  return preview({
    root,
    build: { outDir },
    preview: { host, port: fixedPort(port), strictPort: true },
    logLevel: 'error',
  });
}
