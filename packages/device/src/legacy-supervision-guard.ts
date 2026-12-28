/** Install before the archived document enters its sandbox. Its UI may use the
 * DOM, but it must never open another realm, service or network endpoint. */
const forbiddenName = /(?:^|:)(?:iframe|frame|frameset|fencedframe|portal|object|embed|link|base|meta)$/i;
const forbiddenMarkup = /<\/?(?:[^\s/>:!?]+:)*(?:iframe|frame|frameset|fencedframe|portal|object|embed|link|base)(?=[\s/>]|$)|<meta(?=[\s/>])[^<>]*http-equiv(?!\s*=\s*['"]?content-security-policy(?:["'\s/>]|$))/i;
const apply = Reflect.apply;
const rejectName = forbiddenName.exec.bind(forbiddenName);
const rejectMarkup = forbiddenMarkup.exec.bind(forbiddenMarkup);

function pin(target: object, key: string, value?: unknown) {
  Object.defineProperty(target, key, { value, writable: false, configurable: false });
}

function checkName(value: unknown) {
  if (typeof value !== 'string' || rejectName(value)) throw new TypeError('Forbidden legacy element');
}

function checkMarkup(value: unknown) {
  if (typeof value !== 'string' || rejectMarkup(value)) throw new TypeError('Forbidden legacy markup');
  return value;
}

function guardCall(target: object, key: string, argument: number, check: (value: unknown) => void) {
  const method = Reflect.get(target, key);
  pin(target, key, new Proxy(method, {
    apply(original, receiver, args) {
      check(args[argument]);
      return apply(original, receiver, args);
    },
  }));
}

function guardSetter(target: object, key: string) {
  const set = Object.getOwnPropertyDescriptor(target, key)?.set;
  if (!set) throw new TypeError('Missing legacy document guard');
  Object.defineProperty(target, key, {
    configurable: false,
    set(value) { apply(set, this, [checkMarkup(value)]); },
  });
}

function guardDom() {
  const document = Document.prototype;
  for (const name of ['open', 'write', 'writeln', 'execCommand']) pin(document, name);
  for (const name of ['parseHTML', 'parseHTMLUnsafe']) pin(Document, name);
  for (const target of [Element.prototype, ShadowRoot.prototype]) {
    for (const name of ['setHTML', 'setHTMLUnsafe']) pin(target, name);
    guardSetter(target, 'innerHTML');
  }
  guardSetter(Element.prototype, 'outerHTML');
  guardCall(document, 'createElement', 0, checkName);
  guardCall(document, 'createElementNS', 1, checkName);
  guardCall(DOMImplementation.prototype, 'createDocument', 1, checkName);
  guardCall(Range.prototype, 'createContextualFragment', 0, checkMarkup);
  guardCall(Element.prototype, 'insertAdjacentHTML', 1, checkMarkup);
}

type TrustedScope = {
  trustedTypes?: { createPolicy(name: string, policy: { createHTML(value: string): string }): void };
};

export function guardLegacyGuest() {
  const stop = Event.prototype.stopImmediatePropagation;
  const close = MessagePort.prototype.close;
  window.addEventListener('message', event => {
    apply(stop, event, []);
    for (const port of event.ports) apply(close, port, []);
  }, true);
  const names = [
    'nostr', 'crypto', 'open', 'fetch', 'WebSocket', 'WebSocketStream', 'WebTransport', 'EventSource',
    'XMLHttpRequest', 'BroadcastChannel', 'SharedWorker', 'Worker', 'AudioContext', 'webkitAudioContext',
    'OfflineAudioContext', 'webkitOfflineAudioContext', 'XSLTProcessor', 'DOMParser', 'indexedDB', 'caches',
    'customElements', 'localStorage', 'sessionStorage', 'mozRTCPeerConnection', 'webkitRTCPeerConnection',
    'mozRTCSessionDescription', 'webkitRTCSessionDescription', 'mozRTCIceCandidate', 'webkitRTCIceCandidate',
  ];
  for (const name of Object.getOwnPropertyNames(window)) if (name.startsWith('RTC')) names.push(name);
  for (const name of names) pin(window, name);
  guardDom();
  (window as TrustedScope).trustedTypes?.createPolicy('default', { createHTML: checkMarkup });
}
