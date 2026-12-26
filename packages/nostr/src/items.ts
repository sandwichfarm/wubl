import { moduleId } from './module-publication.ts';
import { naddrEncode } from 'applesauce-core/helpers';
import { address, check, distinct, isHash, itemTypes, kinds, one, relayUrl, tag, tags, uint, unsigned, values, type UnsignedEvent } from './wire.ts';
import { fileTags, jsonFile, readFiles, type FileRef } from './files.ts';
import { measuredFacets, payload, pcmHash, type Clip, type ClipInput, type Preset, type Traits, type TraitsInput } from './formats.ts';
import { externalTags, linkTag, metadata, readMetadata, type Details } from './metadata.ts';

export interface Implementation {
  format: string;
  ref: string;
  relay?: string;
  properties?: string[];
}
export type Role = 'instrument' | 'effect';
export type ItemInput = Details & { files?: FileRef[]; duration?: number } & (
  | { type: 'module'; role: Role; implementations: Implementation[]; params?: string; protocol?: string;
      source?: { repository: string; commit: string; euc: string; relay?: string } }
  | { type: 'preset'; role: Role; params: string; preset: Preset }
  | { type: 'song'; subtype?: 'template' | 'song'; includeConversations?: boolean }
  | { type: 'stems' }
  | { type: 'clip'; subtype: 'notes' | 'drums' | 'audio'; clip: ClipInput }
  | { type: 'sample'; subtype: 'one-shot' | 'loop' | 'sustained' | 'recording'; root?: number; traits?: TraitsInput;
      generated?: { provider: string; model: string }; edit?: string }
  | { type: 'pack'; subtype: 'sample-pack' | 'drum-kit' | 'preset-bank' | 'module-bundle' | 'mixed'; members?: string[] }
  | { type: 'asset'; subtype: 'wavetable' | 'impulse-response' | 'keymap' | 'chain' | 'groove' | 'tuning' | 'midi-map' | 'theme' | 'conversation' }
);

/** No signing, storage or network access. The author's key fixes the release id before review. */
export function item(pubkey: string, input: ItemInput, createdAt?: number): UnsignedEvent {
  const kind = kinds[input.type];
  const topics = ['wubl-' + input.type];
  const facets: string[] = [];
  const extra: string[][] = [];
  const files = [...input.files ?? []];
  if ('role' in input) facets.push('role:' + input.role);
  if ('subtype' in input && input.subtype) facets.push('type:' + input.subtype);
  if ('params' in input && input.params) extra.push(['params', input.params]);
  if (input.duration !== undefined) extra.push(['duration', String(input.duration)]);
  switch (input.type) {
    case 'module':
      topics.push('wubl-' + input.role);
      if (input.protocol) extra.push(['protocol', input.protocol]);
      for (const impl of input.implementations) {
        extra.push(['impl', impl.format, impl.ref, ...(impl.relay ? [impl.relay] : []), ...impl.properties ?? []]);
        if (!impl.ref.startsWith('sha256:') && !isHash(impl.ref))
          extra.push(linkTag({ target: impl.ref, marker: 'impl', relay: impl.relay }));
      }
      if (input.source) {
        const { repository, commit, relay, euc } = input.source;
        const pointer = address(repository);
        extra.push(['source', 'nostr://' + naddrEncode({ ...pointer, relays: relay ? [relay] : [] })],
          ['source-commit', commit], linkTag({ target: repository, marker: 'repo', relay }), ['r', euc, 'euc']);
      }
      break;
    case 'preset': {
      const target = input.preset.module;
      if (target.startsWith('wubl:')) {
        if (!input.external?.includes(target)) extra.push(...externalTags([target]));
      } else if (!input.links?.some(l => l.marker === 'module' && l.target === target)) extra.push(linkTag({ target, marker: 'module' }));
      files.push(jsonFile('preset', input.preset));
      break;
    }
    case 'song':
      check(input.includeConversations || !files.some(f => f.path?.toLowerCase() === 'conversations.json'),
        'Publishing conversations requires explicit opt-in');
      break;
    case 'clip': {
      // Local clip ids are project-specific. Keep the notes, extensions and audio region on the wire.
      if ('id' in input.clip) {
        const { id: _local, ...clip } = input.clip;
        files.push(jsonFile('clip', { format: 'wubl.clip/1', ppq: 960, ...clip }));
      } else files.push(jsonFile('clip', input.clip));
      break;
    }
    case 'sample':
      if (input.root !== undefined) extra.push(['root', String(input.root)]);
      if (input.generated) extra.push(['generated', input.generated.provider, input.generated.model]);
      if (input.edit) extra.push(['edit', input.edit]);
      if (input.traits) {
        facets.push(...measuredFacets(input.traits));
        const traits = input.traits.format ? input.traits : { ...input.traits, format: 'wubl.traits/2' };
        files.push(jsonFile('traits', traits, 'traits'));
        extra.push(['traits', '2']);
      }
      break;
    case 'pack':
      for (const target of input.members ?? []) extra.push(linkTag({ target, marker: 'member' }));
      break;
  }
  const common = metadata(pubkey, kind, input, topics, facets, 'wubl ' + input.type + ': ' + input.title);
  const event = unsigned(pubkey, kind, [...common, ...extra, ...fileTags(files)], input.description, createdAt);
  readItem(event, true);
  return event;
}

function readImplementations(e: UnsignedEvent, hashes: string[]) {
  return tags(e, 'impl').map(([, format, ref, ...fields]) => {
    check(format && ref, 'Malformed implementation');
    if (ref.startsWith('sha256:')) check(hashes.includes(ref.slice(7)), 'Unlisted artifact');
    else if (!isHash(ref)) {
      const p = address(ref);
      check(format !== 'nip5d' || p.kind === kinds.manifest, 'Expected a NIP-5D implementation');
      check(tags(e, 'a').some(t => t[1] === ref && t[3] === 'impl'), 'Missing implementation address');
    }
    const relay = fields[0] && relayUrl(fields[0]);
    return { format, ref, relay: relay || undefined, properties: relay ? fields.slice(1) : fields };
  });
}
export function supportedImplementations(impls: Implementation[], supported = ['nip5d']) {
  return impls.filter(i => supported.includes(i.format));
}

function singletonFacet(facets: string[], key: string) {
  const matches = facets.filter(f => f.startsWith(key + ':'));
  check(matches.length <= 1, 'Duplicate ' + key + ' facet');
  return matches[0]?.slice(key.length + 1);
}

export function readItem(e: UnsignedEvent, writing = false) {
  const type = itemTypes[e.kind - kinds.module];
  check(type, 'Unknown item kind');
  const meta = readMetadata(e);
  const { files, hashes, missingInline } = readFiles(e, false, writing);
  check(meta.topics.includes('wubl-' + type), 'Missing type topic');
  const role = singletonFacet(meta.facets, 'role');
  const subtype = singletonFacet(meta.facets, 'type');
  const params = tag(e, 'params');
  if (params !== undefined) check(isHash(one(e, 'params')), 'Invalid interface hash');
  if (type === 'module' || type === 'preset') check(role === 'instrument' || role === 'effect', 'Missing module role');
  const implementations = readImplementations(e, hashes);
  const members = meta.links.filter(l => l.marker === 'member');
  let preset: Preset | undefined, clip: Clip | undefined, traits: Traits | undefined;
  const embedded = (name: string) => {
    const f = files.find(f => f.path === name + '.json');
    check(f && f.m === 'application/vnd.wubl.' + name + '+json' && (f.inline !== undefined || missingInline.includes(f.x)),
      'Expected inline ' + name + '.json');
    return payload(f);
  };
  switch (type) {
    case 'module':
      check(implementations.length && meta.topics.includes('wubl-' + role), 'Missing implementation or role topic');
      for (const id of [...values(e, 'source-commit'), ...tags(e, 'r').filter(t => t[2] === 'euc').map(t => t[1])])
        check(id && /^[a-f0-9]{40}([a-f0-9]{24})?$/.test(id), 'Invalid git commit id');
      break;
    case 'preset': {
      const modules = [
        ...meta.links.filter(l => l.marker === 'module' && /^(33570|35129):/.test(l.target)).map(l => l.target),
        ...meta.external.filter(id => moduleId.test(id)),
      ];
      check(params && modules.length && files.length === 1, 'Invalid preset binding');
      preset = embedded('preset') as Preset | undefined;
      check(!preset || modules.includes(preset.module), 'Mismatched preset module');
      break;
    }
    case 'song':
      check(files.some(f => f.role === 'project' && f.path === 'project.json' && f.m === 'application/vnd.wubl.project+json'),
        'Missing project.json');
      check(!subtype || ['song', 'template'].includes(subtype), 'Invalid composition type');
      break;
    case 'stems': {
      const stems = files.filter(f => f.role === 'stem');
      check(stems.length && stems.every(f => f.part && f.m.startsWith('audio/')), 'Invalid stems');
      for (const field of ['rate', 'dur'] as const)
        check(distinct(stems.flatMap(f => f[field] !== undefined ? [f[field]] : [])).length <= 1, 'Unaligned stems');
      break;
    }
    case 'clip':
      check(subtype && ['notes', 'drums', 'audio'].includes(subtype), 'Invalid clip type');
      clip = embedded('clip') as Clip | undefined;
      if (clip) {
        check((subtype === 'audio') === !!clip.audio, 'Incorrect clip type');
        if (clip.audio) {
          const pcm = pcmHash(clip.audio.sample);
          check(files.some(f => f.role === 'sample' && f.pcm === pcm), 'Missing clip audio');
        }
      }
      break;
    case 'sample':
      check(subtype && ['one-shot', 'loop', 'sustained', 'recording'].includes(subtype), 'Invalid sample type');
      check(files.filter(f => f.m.startsWith('audio/') && f.role !== 'preview').length === 1, 'Expected one sample');
      if (tags(e, 'root').length) check(uint(one(e, 'root'), 'root') <= 127, 'Invalid root');
      if (tags(e, 'traits').length && one(e, 'traits') === '2' && files.some(f => f.path === 'traits.json')) {
        traits = embedded('traits') as Traits | undefined;
      }
      break;
    case 'pack':
      check(subtype && ['sample-pack', 'drum-kit', 'preset-bank', 'module-bundle', 'mixed'].includes(subtype), 'Invalid pack type');
      check(members.length || files.length, 'Empty pack');
      break;
    case 'asset':
      check(subtype && files.length, 'Missing asset type or files');
      if (subtype === 'wavetable') check(files.some(f => f.m === 'audio/wav' && f.frames && f['frame-size']), 'Invalid wavetable');
      break;
  }
  const firstParty = type === 'module' && implementations.every(({ ref }) =>
    ref.startsWith('sha256:') || (!isHash(ref) && address(ref).pubkey === e.pubkey));
  return {
    family: 'item' as const, type, ...meta, subtype, role, params, implementations, firstParty, members,
    files, hashes, missingInline, preset, clip, traits, root: tag(e, 'root') ? Number(tag(e, 'root')) : undefined,
    protocol: tag(e, 'protocol'), source: tag(e, 'source'), commit: tag(e, 'source-commit'),
  };
}
