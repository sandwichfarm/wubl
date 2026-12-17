import { createReplaceableAddress } from 'applesauce-core/helpers';
import { address, check, coordinate, distinct, isHash, kinds, one, relayUrl, releaseId, tag, tags, uint, values, webUrl, type UnsignedEvent } from './wire.ts';
import { locatorTag, readLocators, type Locator } from './files.ts';

const markers = ['module', 'sample', 'preset', 'source', 'remix', 'fork', 'member', 'prev', 'impl', 'repo'] as const;
export type Marker = typeof markers[number];
export interface Link {
  target: string;
  marker?: Marker;
  relay?: string;
}
export interface Split {
  pubkey: string;
  relay: string;
  weight: number;
}
export interface Details {
  d: string;
  title: string;
  description?: string;
  alt?: string;
  license?: string;
  links?: Link[];
  topics?: string[];
  facets?: string[];
  external?: string[];
  locators?: Locator[];
  image?: { url: string; x?: string };
  contributors?: { pubkey: string; role: string; relay?: string }[];
  splits?: Split[];
  publishedAt?: number;
  expiration?: number;
  warning?: string;
}

export function linkTag({ target, marker, relay = '' }: Link): string[] {
  return [isHash(target) ? 'e' : 'a', target, relay, ...(marker ? [marker] : [])];
}

export function externalTags(ids: string[]) {
  const namespaces = ids.map(id => id.split(':').slice(0, id.startsWith('wubl:') ? 2 : 1).join(':'));
  return [...distinct(ids).map(id => ['i', id]), ...distinct(namespaces).map(k => ['k', k])];
}

export function metadata(pubkey: string, kind: number, input: Details, topics: string[], facets: string[], alt: string) {
  const rid = releaseId(createReplaceableAddress(kind, pubkey, input.d));
  const result = [['d', input.d], ['title', input.title], ['alt', input.alt ?? alt]];
  const labels = ['rid:' + rid, ...facets, ...input.facets ?? []];
  if (input.license) {
    result.push(['license', input.license]);
    if (!input.license.includes('://')) labels.push('license:' + input.license.toLowerCase());
  }
  result.push(['L', 'wubl'], ...distinct(labels).map(l => ['l', l, 'wubl']));
  for (const t of distinct(['wubl', ...topics, ...(input.topics ?? []).map(t => t.toLowerCase())])) result.push(['t', t]);
  if (input.image) result.push(['image', input.image.url, ...(input.image.x ? [input.image.x] : [])]);
  if (input.warning !== undefined) result.push(['content-warning', input.warning]);
  if (input.publishedAt !== undefined) result.push(['published_at', String(input.publishedAt)]);
  if (input.expiration !== undefined) result.push(['expiration', String(input.expiration)]);
  for (const c of input.contributors ?? []) result.push(['p', c.pubkey, c.relay ?? '', c.role]);
  for (const s of input.splits ?? []) result.push(['zap', s.pubkey, s.relay, String(s.weight)]);
  return [...result, ...(input.links ?? []).map(linkTag), ...externalTags(input.external ?? []),
    ...(input.locators ?? []).map(locatorTag)];
}

export function readLinks(e: UnsignedEvent): Link[] {
  return e.tags.filter(t => t[0] === 'a' || t[0] === 'e').map(([key, target, relay, raw]) => {
    check(target && (key === 'e' ? isHash(target) : address(target)), 'Invalid link');
    const marker = markers.find(m => m === raw);
    if (marker === 'prev') check(key === 'e', 'Previous version must be an event id');
    if (marker === 'repo') check(target.startsWith('30617:'), 'Expected a repository');
    return { target, marker, relay: relay ? relayUrl(relay) : undefined };
  });
}
export function facetsOf(e: UnsignedEvent) {
  return tags(e, 'l').flatMap(([, value, ns]) => ns === 'wubl' && value ? [value] : []);
}

export function readMetadata(e: UnsignedEvent, strict = true) {
  const d = one(e, 'd');
  if (strict) {
    check(/^[a-z0-9-]{1,64}$/.test(d), 'Invalid d tag');
    check(!/[\r\n]/.test(one(e, 'alt')), 'Invalid alt');
    check(tags(e, 'L').some(t => t[1] === 'wubl'), 'Missing wubl namespace');
  }
  const title = one(e, 'title');
  const rid = releaseId(coordinate(e));
  const facets = facetsOf(e);
  const topics = values(e, 't');
  const releaseIds = facets.filter(l => l.startsWith('rid:'));
  if (strict || releaseIds.length) check(releaseIds.length === 1 && releaseIds[0] === 'rid:' + rid, 'Incorrect release id');
  if (strict) check(topics.includes('wubl') && topics.every(t => t === t.toLowerCase()), 'Invalid topics');
  for (const name of ['license', 'duration', 'published_at', 'content-warning', 'image']) {
    check(tags(e, name).length <= 1, 'Duplicate ' + name);
  }
  for (const name of ['duration', 'published_at']) if (tag(e, name) !== undefined) uint(one(e, name), name);
  for (const f of facets) {
    check(/^[a-z][a-z0-9-]*:.+$/.test(f), 'Malformed facet');
    if (/^(bpm|bars):/.test(f)) check(uint(f.split(':')[1], 'tempo or bars') > 0 && f.split(':').length === 2, 'Invalid tempo or bars');
    if (f.startsWith('key:')) check(/^key:[a-g]#?m?$/.test(f), 'Invalid key');
    if (f.startsWith('sig:')) check(/^sig:[1-9]\d*\/[1-9]\d*$/.test(f), 'Invalid time signature');
  }
  const license = tag(e, 'license');
  const item = e.kind >= kinds.module && e.kind <= kinds.asset;
  const licenseLabels = facets.filter(l => l.startsWith('license:'));
  const expectedLicense = license && !license.includes('://') ? 'license:' + license.toLowerCase() : undefined;
  check(licenseLabels.every(l => l === expectedLicense), 'Contradictory license facet');
  if (item && expectedLicense) check(licenseLabels.length === 1, 'Missing license facet');
  const zapTags = tags(e, 'zap');
  const weighted = zapTags.some(t => !!t[3]);
  const splits = zapTags.flatMap(([, pubkey, url, w]) => {
    if (weighted && !w) return [];
    const relay = url && relayUrl(url);
    const weight = w && !/^\d+$/.test(w) ? NaN : Number(w || 1);
    if (isHash(pubkey) && relay && Number.isSafeInteger(weight) && weight > 0) return [{ pubkey, relay, weight }];
    check(!strict, 'Malformed zap split');
    return [];
  });
  const image = tags(e, 'image')[0];
  if (image && item) check(isHash(image[2]), 'Missing image hash');
  const url = image?.[1];
  const blossom = url && /^blossom:([0-9a-f]{64})(?:\.[\w-]+)?(?:\?\S*)?$/.exec(url);
  const usable = url && (blossom ? blossom[1] === image?.[2] : webUrl(url));
  if (strict && image) check(usable && (!image[2] || isHash(image[2])), 'Invalid image');
  return {
    d, title, rid, license, facets, topics, splits, links: readLinks(e), external: values(e, 'i'),
    description: e.content, alt: tag(e, 'alt'),
    publishedAt: tag(e, 'published_at') ? Number(tag(e, 'published_at')) : undefined,
    expiration: tag(e, 'expiration') ? Number(tag(e, 'expiration')) : undefined,
    warning: tags(e, 'content-warning')[0]?.[1] ?? (tags(e, 'content-warning').length ? '' : undefined),
    duration: tag(e, 'duration') ? Number(tag(e, 'duration')) : undefined,
    locators: readLocators(e),
    image: usable && url ? { url, x: isHash(image?.[2]) ? image[2] : undefined } : undefined,
    contributors: tags(e, 'p').flatMap(([, pubkey, url, role]) => isHash(pubkey) ? [{ pubkey, role, relay: url && relayUrl(url) }] : []),
  };
}
