import { verifyInWasm } from './verification-wasm.ts';

// Each resolution owns a private port. Kehto asks for one hash at a time,
// after the signature check and before checking the bytes it receives.
function requestBlob(port: MessagePort, get: string, servers: string[]): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    port.onmessage = ({ data }: MessageEvent<Uint8Array | { error: string }>) => {
      if (data instanceof Uint8Array) resolve(data);
      else reject(new Error(data.error));
    };
    port.postMessage({ get, servers });
  });
}

self.onmessage = ({ ports }: MessageEvent) => {
  const port = ports[0]!;
  port.onmessage = async ({ data }: MessageEvent<string>) => {
    try {
      const result = await verifyInWasm(data, (hash, servers) => requestBlob(port, hash, servers));
      port.postMessage(result);
    } catch (error) {
      port.postMessage({ error: error instanceof Error ? error.message : String(error) });
    } finally {
      port.close();
    }
  };
};
