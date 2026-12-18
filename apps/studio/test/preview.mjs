import { fileURLToPath } from 'node:url';
import { preview } from 'vite';

const host = '127.0.0.1';
export const previewPort = Number(process.env.WUBL_PORT ?? 4317);
if (!Number.isInteger(previewPort) || previewPort < 1 || previewPort > 65535) {
  throw new Error('WUBL_PORT must be a fixed TCP port between 1 and 65535');
}
export const previewOrigin = `http://${host}:${previewPort}`;

/** Wait for this worktree's server to bind. A busy port must fail before the test can visit a different build. */
export function startPreview() {
  return preview({
    root: fileURLToPath(new URL('../', import.meta.url)),
    preview: { host, port: previewPort, strictPort: true },
    logLevel: 'error',
  });
}
