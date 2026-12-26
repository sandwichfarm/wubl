import { originRegistry, resolveShellEnvironment, type ShellAdapter } from '@kehto/shell';
import { prepareGuestDocument } from './guest-document.ts';
import type { Presentation } from './device-registration.ts';

type ShellBridge = ReturnType<typeof import('@kehto/shell').createShellBridge>;

interface DeviceMountFrame {
  frame: HTMLIFrameElement;
  windowId: string;
  unobserve: () => void;
}

interface PrepareFrameOptions {
  container: HTMLElement;
  bridge: ShellBridge;
  adapter: ShellAdapter;
  windowId: string;
  windows: WeakSet<Window>;
  instanceId: string;
  html: string;
  title: string;
  hash: string;
  dTag?: string;
  interactive: boolean;
}

export function prepareDeviceFrame({container, bridge, adapter, windowId, windows, instanceId, html, title, hash, dTag, interactive}: PrepareFrameOptions): Presentation {
  const frame = document.createElement('iframe');
  frame.title = title;
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.sandbox.value = 'allow-scripts';
  frame.dataset.instance = instanceId;
  // Only the verified historical Torus bundle uses its original in-frame consent UI.
  if (interactive) {
    frame.dataset.interactive = 'true';
    frame.allow = 'fullscreen *; accelerometer *; gyroscope *';
  }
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
    windows.add(target);
    return {
      protocol: 'napplet', projection: 'iframe', frame, surface: frame,
      start: () => { frame.srcdoc = srcdoc; },
      dispose() {
        windows.delete(target);
        cleanupDeviceFrame(bridge, { frame, windowId, unobserve });
      },
    };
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

function cleanupDeviceFrame(bridge: ShellBridge, mounted: DeviceMountFrame): void {
  try { mounted.unobserve(); }
  catch (error) { console.warn('[wubl] device observation cleanup failed', error); }
  finally { releaseFrame(bridge, mounted); }
}
