import { hasNappletFramePolicy, renderNappletCspMeta } from '@kehto/shell';
import { verifyDigest } from '@sandwichfarm/flow/admission';
import { forward } from '@sandwichfarm/flow/forward';
import type { FrameBinding } from '@sandwichfarm/flow/types';
import { LEGACY_GUEST } from './generated/legacy-guest.ts';

interface LegacyFrameOptions {
  html: string;
  hash: string;
  title: string;
  container: HTMLElement;
  interactive: boolean;
  signal: AbortSignal;
  timeoutMs?: number;
  onRevoked(reason: string): void;
}

// The one reviewed historical document with its own in-frame consent UI.
const originalTorus = '00f9a8d22c074bae5cdecd5f4988458730a1c7eead9588c0b52a462ee9cdad16';
const sourceLimit = 16 * 1024 * 1024;
const prohibitedTag = /<\/?(?:[^\s/>:!?]+:)*(?:iframe|frame|frameset|fencedframe|portal|object|embed|link|base)(?=[\s/>]|$)/i;
const prohibitedMeta = /<meta(?=[\s/>])[^<>]*http-equiv(?!\s*=\s*['"]?content-security-policy(?:["'\s/>]|$))/i;

async function sandboxCopy({ html, hash, interactive }: LegacyFrameOptions, signal: AbortSignal) {
  if (typeof html !== 'string' || !html || html.length > sourceLimit || /[\uD800-\uDFFF]/u.test(html)) {
    throw new TypeError('Expected bounded, well-formed historical HTML');
  }
  const bytes = new TextEncoder().encode(html);
  if (bytes.length > sourceLimit) throw new RangeError('Historical HTML exceeds byte limit');
  await verifyDigest(bytes, hash);
  signal.throwIfAborted();
  if (interactive && hash !== originalTorus) throw new Error('Invalid historical interaction pin');
  if (prohibitedTag.test(html) || prohibitedMeta.test(html)) throw new Error('Forbidden historical markup');

  // Capture the writer before locking it. No authored tag reaches the parser if
  // the guard or SDK fails. The signed string and its digest remain unchanged.
  const source = JSON.stringify(html).replaceAll('<', '\\u003c');
  return '<!doctype html><html><head>' + renderNappletCspMeta({}, true) +
    '<script>(()=>{const enter=Document.prototype.write.bind(document);\n' +
    LEGACY_GUEST + '\n;enter(' + source + ')})()</script>';
}

function historicalFrame(options: LegacyFrameOptions, html: string) {
  const { container, title, interactive } = options;
  if (container.ownerDocument !== document || !container.isConnected || !hasNappletFramePolicy(document)) {
    throw new Error('Historical devices require a connected host with frame-src disabled');
  }
  const frame = document.createElement('iframe');
  frame.title = title;
  frame.referrerPolicy = 'no-referrer';
  frame.setAttribute('sandbox', 'allow-scripts');
  const motion = interactive ? '*' : "'none'";
  frame.allow = "camera 'none'; microphone 'none'; magnetometer 'none'; " +
    `accelerometer ${motion}; gyroscope ${motion}; fullscreen ${motion}`;
  if (interactive) frame.dataset.interactive = 'true';
  frame.srcdoc = html;
  return frame;
}

function authenticatedPort(event: MessageEvent) {
  const { data, ports } = event;
  if (event.isTrusted && event.type === 'message' && event.origin === 'null' &&
    data && typeof data === 'object' && Object.hasOwn(data, 'type') &&
    data.type === 'napplet.hello' && Object.keys(data).length === 1 &&
    ports.length === 1 && ports[0] instanceof MessagePort) return ports[0];
}

/** Supervise only the historical UI. All Work, Result and forwarding semantics
 * stay inside standalone FLOW, even for a remote sink. */
class LegacyFrame {
  private readonly listeners = new AbortController();
  private readonly deadline: number;
  private readonly timer: number;
  private watchdog?: number;
  private observer?: MutationObserver;
  private frame?: HTMLIFrameElement;
  private source?: Window;
  private port?: MessagePort;
  private relay?: ReturnType<typeof forward>;
  private loaded = false;
  private active = false;

  constructor(
    private readonly options: LegacyFrameOptions,
    private readonly resolve: (binding: FrameBinding) => void,
    private readonly reject: (error: Error) => void,
  ) {
    const timeout = Math.min(8000, options.timeoutMs ?? 8000);
    if (!Number.isInteger(timeout) || timeout <= 0) throw new RangeError('Invalid historical device timeout');
    this.deadline = performance.now() + timeout;
    this.timer = window.setTimeout(this.expire, timeout);
    if (options.signal.aborted) { this.cancel(); return; }
    options.signal.addEventListener('abort', this.cancel, { once: true });
    void sandboxCopy(options, this.listeners.signal)
      .then(html => this.attach(html)).catch(error => this.end(String(error)));
  }

  private cancel = () => this.end('Historical device launch aborted');
  private expire = () => this.end('Historical device startup timed out');
  private failed = () => this.end('Historical device or private port lost');

  private expired() {
    if (!this.active && performance.now() >= this.deadline) this.expire();
    return this.listeners.signal.aborted;
  }

  private attach(html: string) {
    if (this.expired()) return;
    const frame = this.frame = historicalFrame(this.options, html);
    const { signal } = this.listeners;
    this.observer = new MutationObserver(this.failed);
    this.observer.observe(frame, { attributeFilter: ['src', 'srcdoc', 'sandbox', 'allow', 'allowfullscreen', 'referrerpolicy'] });
    frame.addEventListener('error', this.failed, { signal });
    frame.addEventListener('load', () => {
      if (this.loaded) return this.end('Historical device reloaded');
      this.loaded = true;
      this.accept();
    }, { signal });
    window.addEventListener('message', this.receive, { signal });
    window.addEventListener('messageerror', this.receive, { signal });
    this.options.container.appendChild(frame);
    if (!frame.contentWindow) return this.failed();
    this.source = frame.contentWindow;
    this.watchdog = window.setInterval(this.inspect, 250);
  }

  private inspect = () => {
    if (this.expired()) return false;
    if (!this.source || !this.frame?.isConnected || this.frame.contentWindow !== this.source ||
        this.source.closed || this.source.length !== 0 || this.observer?.takeRecords().length) {
      this.failed();
      return false;
    }
    return true;
  };

  private receive = (event: MessageEvent) => {
    if (!this.source || event.source !== this.source) return;
    const port = authenticatedPort(event);
    if (!port || this.port || !this.inspect()) {
      for (const extra of event.ports) extra.close();
      return this.end('Invalid or repeated historical device handoff');
    }
    this.port = port;
    const { signal } = this.listeners;
    port.addEventListener('messageerror', this.failed, { signal });
    port.addEventListener('close', this.failed, { signal });
    port.addEventListener('message', event => {
      if (this.inspect()) return;
      event.stopImmediatePropagation();
      for (const extra of event.ports) extra.close();
    }, { capture: true, signal });
    this.accept();
  };

  private accept() {
    const { frame, port } = this;
    if (!this.loaded || !frame || !port || !this.inspect()) return;
    window.clearTimeout(this.timer);
    this.options.signal.removeEventListener('abort', this.cancel);
    this.active = true;
    this.resolve({
      frame, port, dispose: () => this.end(),
      forward: () => {
        if (this.relay || !this.inspect()) throw new Error('Historical device cannot be forwarded');
        this.relay = forward(port, this.failed);
        return this.relay.port;
      },
    });
  }

  private end(reason?: string) {
    if (this.listeners.signal.aborted) return;
    this.listeners.abort();
    this.options.signal.removeEventListener('abort', this.cancel);
    window.clearTimeout(this.timer);
    window.clearInterval(this.watchdog);
    this.observer?.disconnect();
    if (this.relay) this.relay.close();
    else this.port?.close();
    this.frame?.remove();
    if (!reason) return;
    if (this.active) this.options.onRevoked(reason);
    else if (this.options.signal.aborted) this.reject(new DOMException(reason, 'AbortError'));
    else this.reject(new Error(reason));
  }
}

export function mountLegacyFrame(options: LegacyFrameOptions): Promise<FrameBinding> {
  return new Promise((resolve, reject) => new LegacyFrame({ ...options }, resolve, reject));
}
