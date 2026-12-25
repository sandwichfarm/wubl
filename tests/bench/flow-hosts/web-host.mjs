// Bundle this entry against Kehto's pinned release packages.
import {
  createShellBridge, denyNappletControllerAccess, denyNappletReferrer,
  installNappletFramePolicy, originRegistry, prepareNappletSrcdoc,
} from './packages/shell/dist/index.js';
import { createFlowService } from './packages/runtime/dist/index.js';
import { resolveNapplet, verifyManifestSignature } from './packages/nip/dist/5d/index.js';

const domains = ['flow'];
const denied = () => { throw new Error('ungranted host operation'); };

export function createHost(options) {
  const flow = createFlowService(options);
  const owners = new Map();
  const hooks = {
    services: { flow },
    capabilities: { resolveEnvironment: () => ({ domains, services: domains }) },
    onNappletBound(id, environment) {
      const current = owners.get(id);
      if (environment.capabilities.domains.join(',') !== 'flow') return current.resolve(false);
      current.resolve(true);
    },
    onNappletRevoked({ windowId, reason }) {
      const owner = owners.get(windowId);
      if (!owner) return;
      owner.resolve(false);
      owner.detach();
      owner.iframe.remove();
      owners.delete(windowId);
      if (reason !== 'host') globalThis.reportError(new Error('unexpected revocation ' + reason));
    },
    // The full shell adapter requires provider methods even for a flow-only host.
    relayPool: {
      getRelayPool: () => null, trackSubscription: denied, untrackSubscription: denied,
      openScopedRelay: denied, closeScopedRelay: denied, publishToScopedRelay: denied,
      selectRelayTier: () => [],
    },
    relayConfig: {
      addRelay: denied, removeRelay: denied,
      getRelayConfig: () => ({ discovery: [], super: [], outbox: [] }),
      getNip66Suggestions: () => null,
    },
    windowManager: { createWindow: denied },
    auth: { getUserPubkey: () => null, getSigner: () => null },
    config: { getNappUpdateBehavior: () => 'banner' },
    hotkeys: { executeHotkeyFromForward: denied },
    workerRelay: { getWorkerRelay: () => null },
    crypto: { verifyEvent: async event => verifyManifestSignature(event) },
  };
  const bridge = createShellBridge(hooks);
  if (bridge.runtimePlacement !== 'main') throw new Error('unexpected placement');
  installNappletFramePolicy(document);
  window.addEventListener('message', bridge.handleMessage);

  async function mount(id, container, event, bytes) {
    if (owners.has(id)) throw new Error('occupied slot');
    const artifact = await resolveNapplet({ event, fetchBlob: async () => bytes });
    const { manifest, dTag, aggregateHash } = artifact;
    if (manifest.format !== 'current' || manifest.requires.join(',') !== 'flow' || manifest.optional.length) {
      throw new Error('expected FLOW only');
    }
    const source = prepareNappletSrcdoc(artifact.indexHtml, { domains });
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('allow', "serial 'none'; bluetooth 'none'");
    denyNappletControllerAccess(iframe);
    denyNappletReferrer(iframe);
    iframe.title = 'Napplet';
    const { promise: ready, resolve } = Promise.withResolvers();
    container.append(iframe);
    const win = iframe.contentWindow;
    originRegistry.register(win, id, { dTag, aggregateHash });
    originRegistry.setEnvironment(win, { capabilities: { domains }, services: domains });
    const detach = bridge.observeFrame(iframe, id);
    const slot = { iframe, detach, resolve };
    owners.set(id, slot);
    iframe.srcdoc = source;
    function revoke() {
      if (owners.get(id) === slot) bridge.revokeNapplet(id);
    }
    return { frame: { iframe, destroy: revoke }, ready, revoke };
  }

  return {
    flow, mount,
    destroy() {
      if (owners.size) throw new Error('unretired slot');
      window.removeEventListener('message', bridge.handleMessage);
      bridge.destroy();
    },
  };
}
