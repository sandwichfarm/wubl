import { afterEach, expect, it, vi } from 'vitest';
import { guardLegacyGuest } from '../src/legacy-supervision-guard.ts';

afterEach(() => vi.unstubAllGlobals());

function realm() {
  const policies = new Map<string, { createHTML(value: string): string }>();
  const scope = Object.assign(new EventTarget(), {
    RTCDataChannel: class {},
    trustedTypes: { createPolicy: policies.set.bind(policies) },
  });
  class Document {
    createElement(name: string) { return name; }
    createElementNS(namespace: string, name: string) { return [namespace, name]; }
  }
  class Element {
    content = '';
    set innerHTML(value: string) { this.content = value; }
    get innerHTML() { return this.content; }
    set outerHTML(value: string) { this.content = '[' + value + ']'; }
    insertAdjacentHTML(where: string, value: string) { this.content = where + value; }
  }
  class ShadowRoot {
    data = '';
    set innerHTML(value: string) { this.data = value; }
  }
  class DOMImplementation {
    createDocument(namespace: string, name: string) { return namespace + ':' + name; }
  }
  class Range {
    createContextualFragment(value: string) { return value; }
  }
  for (const [name, value] of Object.entries({ window: scope, Document, Element, ShadowRoot, DOMImplementation, Range })) {
    vi.stubGlobal(name, value);
  }
  return { scope, policies, document: new Document(), element: new Element(), shadow: new ShadowRoot(),
    implementation: new DOMImplementation(), range: new Range() };
}

it('denies second realms, communication and ambient services before the original code runs', async () => {
  const { scope, document } = realm();
  guardLegacyGuest();
  for (const key of ['RTCDataChannel', 'webkitRTCPeerConnection', 'fetch', 'XMLHttpRequest', 'WebSocket', 'Worker',
    'caches', 'crypto', 'AudioContext', 'localStorage', 'DOMParser', 'XSLTProcessor', 'customElements', 'nostr']) {
    expect(Reflect.get(scope, key)).toBeUndefined();
    expect(Reflect.set(scope, key, {})).toBe(false);
    expect(Reflect.deleteProperty(scope, key)).toBe(false);
  }
  expect(Reflect.set(document, 'write', vi.fn())).toBe(false);
  const channel = new MessageChannel();
  const closed = Promise.withResolvers<void>();
  channel.port2.addEventListener('close', () => closed.resolve());
  channel.port2.start();
  const listener = vi.fn();
  scope.addEventListener('message', listener);
  scope.dispatchEvent(new MessageEvent('message', { ports: [channel.port1] }));
  await closed.promise;
  expect(listener).not.toHaveBeenCalled();
  channel.port2.close();
});

it('allows surface creation and inline styles, and checks every DOM input before parsing', () => {
  const { document, implementation, range, element, shadow, policies } = realm();
  guardLegacyGuest();
  expect(document.createElement('canvas')).toBe('canvas');
  expect(document.createElementNS('svg', 'path')).toEqual(['svg', 'path']);
  expect(implementation.createDocument('svg', 'g')).toBe('svg:g');
  expect(range.createContextualFragment('<b>A</b>')).toBe('<b>A</b>');
  element.innerHTML = '<div>open</div>';
  expect(element.innerHTML).toBe('<div>open</div>');
  element.outerHTML = '<div>closed</div>';
  expect(element.content).toBe('[<div>closed</div>]');
  element.insertAdjacentHTML('before', '<style>div{color:red}</style>');
  expect(element.content).toMatch(/^before<style>/);
  shadow.innerHTML = '<b>help</b>';
  expect(shadow.data).toBe('<b>help</b>');
  const policy = policies.get('default')!;
  const metadata = '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'">';
  expect(policy.createHTML(metadata)).toBe(metadata);
  for (const name of ['iframe', 'FRAME', 'x:objECT', 'frameSet', 'portal', 'base', 'link', 'z:embed', 'fencedframe']) {
    expect(() => document.createElement(name)).toThrow('Forbidden');
    expect(() => document.createElementNS('html', name)).toThrow('Forbidden');
    expect(() => implementation.createDocument('html', name)).toThrow('Forbidden');
  }
  for (const markup of ['<iframe\rsrc="bad">', '<x:link>', '<OBJECT/>', '<meta http-equiv="refresh" content="0">']) {
    expect(() => { element.innerHTML = markup; }).toThrow('Forbidden');
    expect(() => { element.outerHTML = markup; }).toThrow('Forbidden');
    expect(() => { shadow.innerHTML = markup; }).toThrow('Forbidden');
    expect(() => element.insertAdjacentHTML('before', markup)).toThrow('Forbidden');
    expect(() => range.createContextualFragment(markup)).toThrow('Forbidden');
    expect(() => policy.createHTML(markup)).toThrow('Forbidden');
  }
  const coercion = vi.fn(() => 'iframe');
  expect(() => Reflect.apply(document.createElement, document, [{ toString: coercion }])).toThrow('Forbidden');
  expect(() => Reflect.set(element, 'innerHTML', { toString: coercion })).toThrow('Forbidden');
  expect(coercion).not.toHaveBeenCalled();
});

it('fails before admission when a required DOM lock is unavailable', () => {
  realm();
  Reflect.deleteProperty(Element.prototype, 'innerHTML');
  expect(() => guardLegacyGuest()).toThrow('Missing legacy document guard');
});
