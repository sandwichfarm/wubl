import { originRegistry, resolveShellEnvironment, type ShellAdapter } from '@kehto/shell';
import { prepareGuestDocument } from './guest-document.ts';

type ShellBridge = ReturnType<typeof import('@kehto/shell').createShellBridge>;

export interface DeviceMountFrame {
  frame: HTMLIFrameElement;
  windowId: string;
  unobserve: () => void;
}

interface PrepareFrameOptions {
  container: HTMLElement;
  bridge: ShellBridge;
  adapter: ShellAdapter;
  sequence: number;
  instanceId: string;
  html: string;
  title: string;
  hash: string;
  dTag?: string;
  interactive: boolean;
}

export function prepareDeviceFrame({container, bridge, adapter, sequence, instanceId, html, title, hash, dTag, interactive}: PrepareFrameOptions) {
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
  // Undo can restore a device before its old frame finishes tearing down.
  const windowId = `dev-${instanceId}-${sequence}`;
  // A publication can have several live endpoints, including those with an empty d-tag.
  const identity = { dTag: dTag ?? `wubl-${instanceId}`, aggregateHash: hash };
  const env = resolveShellEnvironment(adapter, identity);
  const srcdoc = prepareGuestDocument(html, env.capabilities.domains);
  container.append(frame);
  const target = frame.contentWindow;
  if (!target) {
    frame.remove();
    throw new Error('device frame has no browsing context');
  }
  try {
    originRegistry.register(target, windowId, identity);
    originRegistry.setEnvironment(target, env);
    const unobserve = bridge.observeFrame(frame, windowId);
    // Install the pending mount first. The bridge can publish a binding from inside handleMessage.
    return { frame, windowId, unobserve, start: () => { frame.srcdoc = srcdoc; } };
  } catch (error) {
    releaseFrame(bridge, { windowId, frame });
    throw error;
  }
}

function releaseFrame(bridge: ShellBridge, mounted: Pick<DeviceMountFrame, 'windowId' | 'frame'>) {
  try { bridge.revokeNapplet(mounted.windowId); }
  catch (error) { console.warn('[wubl] device revocation failed', error); }
  finally { mounted.frame.remove(); }
}

export function cleanupDeviceFrame(bridge: ShellBridge, mounted: DeviceMountFrame): void {
  try { mounted.unobserve(); }
  catch (error) { console.warn('[wubl] device observation cleanup failed', error); }
  finally { releaseFrame(bridge, mounted); }
}
