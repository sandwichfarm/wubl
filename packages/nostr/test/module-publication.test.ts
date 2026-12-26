import { expect, it } from 'vitest';
import {
  browse, handler, handlersFor, kinds, matcher, moduleDeclaration, moduleProtocol, modulePublicationKinds,
  modules, parseEvent, tagManifest, validateUnsigned,
} from '../src/index.ts';
import { hasLegacyWebSelector } from '@wubl/nostr/web-selector';
import { unsigned } from '../src/wire.ts';
import { alice, now } from './fixtures.ts';

const digest = '3'.repeat(64);
const template = 'https://studio.example/#nostr=<bech32>';
const declaration = (kind: number, tags: string[][]) => unsigned(alice.pk, kind, [
  ['x', digest], ['t', 'wubl'], ['t', 'wubl-effect'], ...tags,
], 'Fixture', now);
const web = (tags: string[][] = []) => declaration(kinds.manifest, [['d', 'tone'], ...tags]);
const parse = (e: ReturnType<typeof web>) => parseEvent(alice.sign(e));

it('preserves the original ordered tags for each projection before placement', () => {
  const draft = { d: 'tone', hash: digest, title: 'Tone', role: 'instrument' } as const;
  const fields = [['x', digest], ['title', 'Tone']];
  const historical = moduleDeclaration(draft);
  expect(historical).toEqual({ kind: 35129, tags: [['d', 'tone'], ...fields] });
  expect(moduleDeclaration({ ...draft, protocol: 'napplet' })).toEqual(historical);
  const current = moduleDeclaration({ ...draft, protocol: 'flow' });
  expect(current).toEqual({ kind: 35129, tags: [...historical.tags, ['T', 'flow']] });
  const file = moduleDeclaration({ ...draft, protocol: 'flow', projection: 'wasm' });
  expect(file).toEqual({ kind: 1063, tags: [
    ...fields, ['m', 'application/wasm'], ['flow', 'wasm/1'], ['t', 'wubl'], ['t', 'wubl-instrument'],
  ] });
  for (const [declaration, protocol] of [[historical, 'napplet'], [current, 'flow'], [file, 'flow']] as const) {
    expect(moduleProtocol({ ...web(), ...declaration })).toBe(protocol);
  }
  expect(() => moduleDeclaration({ ...draft, projection: 'wasm' })).toThrow(/inconsistent/);
  for (const invalid of [{ protocol: 'FLOW' }, { projection: 'external' }]) {
    expect(() => Reflect.apply(moduleDeclaration, null, [{ ...draft, ...invalid }])).toThrow(/Unsupported/);
  }
  expect(() => moduleProtocol({ ...web(), kind: kinds.module })).toThrow(/Unsupported/);
});

it('recognizes only historical Web selectors when deciding whether to retain a refused slot', () => {
  expect(modulePublicationKinds).toEqual([5129, 15129, kinds.manifest, kinds.wasm]);
  for (const kind of [5129, 15129, 35129]) {
    expect(hasLegacyWebSelector({ kind, tags: [] })).toBe(true);
    expect(hasLegacyWebSelector({ kind, tags: [['T', 'napplet']] })).toBe(true);
    for (const tags of [null, [null], [['T']], [['T', 'flow']], [['T', 'napplet', 'extra']], [['T', 'napplet'], ['T', 'napplet']]]) {
      expect(hasLegacyWebSelector({ kind, tags })).toBe(false);
    }
  }
  for (const kind of ['35129', kinds.wasm]) expect(hasLegacyWebSelector({ kind, tags: [] })).toBe(false);
});

it('matches a shell by advertised kind and exact protocol, keeping untagged handlers discoverable', () => {
  const historical = parse(handler(alice.pk, template, now));
  const napplet = parse(handler(alice.pk, template, now, 'napplet'));
  const flow = parse(handler(alice.pk, template, now, 'flow'));
  expect(new Set([historical.key, napplet.key, flow.key]).size).toBe(3);
  expect(matcher(handlersFor(kinds.manifest))(historical)).toBe(true);
  expect(matcher(handlersFor(kinds.manifest, 'flow'))(historical)).toBe(false);
  expect(matcher(handlersFor(5129))(historical)).toBe(false);
  for (const kind of [5129, 15129, 35129]) {
    const defaultMatch = matcher(handlersFor(kind));
    const flowMatch = matcher(handlersFor(kind, 'flow'));
    expect(defaultMatch(napplet)).toBe(true);
    expect(defaultMatch(flow)).toBe(false);
    expect(flowMatch(napplet)).toBe(false);
    expect(flowMatch(flow)).toBe(true);
  }
  expect(handlersFor(kinds.manifest).filters.some(f => f['#T'])).toBe(false);
});

it.each([
  { tags: [['T', 'FLOW']] }, { tags: [['T', 'flow', 'v1']] }, { tags: [['T', '']] },
  { tags: [['T']] }, { tags: [['T', 'flow'], ['T', 'flow']] },
  { tags: [['T', 'napplet'], ['T', 'flow']] }, { tags: [['T', 'other']] },
])('ignores a malformed Web handler and rejects its manifest selector $tags', ({ tags }) => {
  const app = handler(alice.pk, template, now);
  app.tags.push(...tags);
  const entry = parse(app);
  expect(() => validateUnsigned(app)).toThrow();
  expect(matcher(handlersFor(kinds.manifest))(entry)).toBe(false);
  expect(matcher(handlersFor(kinds.manifest, 'flow'))(entry)).toBe(false);
  expect(() => parse(web(tags))).toThrow();
  expect(() => tagManifest(web(tags), 'instrument')).toThrow();
});

it('preserves the case-sensitive signed Web selector independently of discoverability topics', () => {
  const noRole = web([['T', 'flow']]);
  noRole.tags = noRole.tags.filter(t => t[1] !== 'wubl-effect');
  expect(parse(noRole).data).toMatchObject({ protocol: 'flow', role: undefined });
  expect(parse(web([['t', 'flow']])).data).toMatchObject({ protocol: 'napplet', projection: 'iframe' });
  expect(parse(web([['T', 'napplet']])).data).toMatchObject({ protocol: 'napplet', title: 'tone' });
  const marked = tagManifest(web([['T', 'flow'], ['t', 'napplet']]), 'instrument');
  expect(parse(marked).data).toMatchObject({ protocol: 'flow', role: 'instrument' });
  expect(() => parse(web([['flow', 'wasm/1']]))).toThrow();
  expect(() => parse({ ...marked, content: '  ' })).toThrow(/description/);
  for (const kind of [5129, 15129]) {
    const event = parse(declaration(kind, [['T', 'flow']]));
    expect(event.data).toMatchObject({ d: '', title: 'device', protocol: 'flow' });
    expect(matcher(browse())(event)).toBe(true);
    expect(matcher(modules('effect'))(event)).toBe(true);
    expect(() => parse(declaration(kind, [['d', 'wrong']]))).toThrow();
  }
});

const binary = [['m', 'application/wasm'], ['flow', 'wasm/1'], ['url', 'https://files.example/tone.wasm']];

it('discovers a signed Wasm file by immutable id, with separate media and projection tags', () => {
  const entry = parse(declaration(kinds.wasm, binary));
  expect(() => parse({ ...entry.event, content: ' \u0085\uFEFF\n' })).toThrow(/description/);
  expect(entry.data).toMatchObject({ projection: 'wasm', protocol: 'flow', version: 1, title: 'device', hashes: [digest] });
  expect(entry.key).toBe(entry.event.id);
  expect(matcher(modules())(entry)).toBe(true);
  expect(matcher(modules('instrument'))(entry)).toBe(false);
  expect(matcher(browse())(entry)).toBe(true);
  expect(parse(declaration(kinds.wasm, [...binary, ['title', 'Tone']])).data).toMatchObject({ title: 'Tone' });
});

it.each([
  { tags: [...binary, ['T', 'flow']] }, { tags: [...binary, ['x', digest]] },
  { tags: [...binary, ['url', 'https://other.invalid/device']] },
  { tags: [...binary.slice(0, 2), ['url', 'http://example.org/']] },
  { tags: [...binary.slice(0, 2), ['url', 'https://files.example/wasm#']] },
  { tags: [...binary.slice(0, 2), ['url', 'https://u:pw@files.example/wasm']] },
  { tags: [...binary.slice(0, 2), ['url', 'https://files.example/wasm', 'extra']] },
  { tags: [['flow', 'wasm/2'], ...binary.filter(t => t[0] !== 'flow')] },
  { tags: [...binary, ['flow', 'wasm/1']] }, { tags: binary.filter(t => t[0] !== 'flow') },
  { tags: [['flow', 'wasm/1', 'extra'], ...binary.filter(t => t[0] !== 'flow')] },
  { tags: [['m', 'text/html'], ...binary.slice(1)] },
])('refuses ambiguous or unsupported signed Wasm files $tags', ({ tags }) => {
  const event = declaration(kinds.wasm, tags);
  expect(() => validateUnsigned(event)).toThrow();
  expect(() => parse(event)).toThrow();
});
