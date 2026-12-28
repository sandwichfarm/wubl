import { afterEach, beforeEach, vi } from 'vitest';
import type { createRuntimeDeviceFlows } from '../src/runtime-device-flows.ts';

type Options = { experimental?: { runtimeWorker?: { createWorker(): unknown } } };

/** Stub shell placement only. FLOW admission, credit, ordering and PCM use real sessions. */
export const fixture = {
  destroy: vi.fn(),
  attach: vi.fn<(target: string, name: string, port: MessagePort) => void>(),
  native: undefined as ReturnType<typeof createRuntimeDeviceFlows> | undefined,
  worker: false,
};

function bridge(_adapter: unknown, options?: Options) {
  return {
    handleMessage: vi.fn(),
    attachMediaPort: fixture.attach,
    runtimePlacement: fixture.worker && options?.experimental ? 'worker' : 'main',
    destroy: fixture.destroy,
  };
}

export const createBridge = vi.fn(bridge);
vi.mock('@kehto/shell', async original => ({
  ...await original<typeof import('@kehto/shell')>(),
  createShellBridge: (...args: Parameters<typeof bridge>) => createBridge(...args),
}));

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', {
    createElement: (tag: string) => tag === 'iframe' ? { dataset: {}, contentWindow: {} } : { append: vi.fn() },
  });
});

afterEach(() => {
  fixture.native?.closeAll();
  fixture.native = undefined;
  fixture.worker = false;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
