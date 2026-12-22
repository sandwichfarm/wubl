import { originRegistry, prepareNappletSrcdoc, resolveShellEnvironment } from '@kehto/shell';

type ShellBridge = ReturnType<typeof import('@kehto/shell').createShellBridge>;

export interface DeviceMountFrame {
  frame: HTMLIFrameElement;
  windowId: string;
  unobserve: () => void;
}

interface PrepareFrameOptions {
  container: HTMLElement;
  bridge: ShellBridge;
  adapter: unknown;
  sequence: number;
  instanceId: string;
  html: string;
  title: string;
  hash: string;
  dTag?: string;
  interactive: boolean;
}

export function prepareDeviceFrame({container, bridge, adapter, sequence, instanceId, html, title, hash, dTag, interactive}: PrepareFrameOptions): DeviceMountFrame {
  const frame = document.createElement('iframe');
  frame.title = title;
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.sandbox.value = 'allow-scripts';
  frame.dataset.instance = instanceId;
  // Opt-in from the bundled registry only, never from untrusted device HTML.
  if (interactive) {
    frame.dataset.interactive = 'true';
    frame.allow = 'fullscreen *; accelerometer *; gyroscope *';
  }
  container.append(frame);
  // Undo can restore a device before its old frame finishes tearing down.
  const windowId = `dev-${instanceId}-${sequence}`;
  // A publication can have several live endpoints, including those with an empty d-tag.
  const identity = { dTag: dTag ?? `wubl-${instanceId}`, aggregateHash: hash };
  originRegistry.register(frame.contentWindow as Window, windowId, identity);
  const env = resolveShellEnvironment(adapter as never, identity);
  originRegistry.setEnvironment(frame.contentWindow as Window, env);
  const unobserve = bridge.observeFrame(frame, windowId);
  frame.srcdoc = prepareNappletSrcdoc(html, { domains:[...env.capabilities.domains] });
  return { frame, windowId, unobserve };
}

export function cleanupDeviceFrame(bridge: ShellBridge, mounted: DeviceMountFrame): void {
  mounted.unobserve();
  bridge.revokeNapplet(mounted.windowId);
  mounted.frame.remove();
}
