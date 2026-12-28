import { suiteConfig } from '../../shared/config.ts';

export default suiteConfig({
  id: 'dev',
  title: 'wubl developers',
  badge: 'DEV',
  accent: '#3D7BFF',
  description: 'Build modules for wubl using the device protocol over FLOW and legacy Napplet, JSON Schemas, the SDK, the wubl CLI, conformance, publishing and agent tools.',
  nav: [
    { text: 'start', link: '/start/first-module', activeMatch: '/start/' },
    { text: 'protocol', link: '/protocol/', activeMatch: '/protocol/' },
    { text: 'sdk', link: '/sdk/', activeMatch: '/sdk/' },
    { text: 'tooling', link: '/tooling/', activeMatch: '/tooling/' },
    { text: 'agents', link: '/agents/', activeMatch: '/agents/' },
    { text: 'nostr', link: '/nostr/', activeMatch: '/nostr/' },
    { text: 'reference', link: '/reference/messages', activeMatch: '/reference/' },
    { text: 'guide', link: 'https://docs.wubl.one/guide/', target: '_self', rel: '' },
  ],
  sidebar: [
    { text: 'Start', items: [
      { text: 'Your first module', link: '/start/first-module' },
      { text: 'Architecture', link: '/start/architecture' },
    ] },
    { text: 'Protocol', items: [
      { text: 'overview', link: '/protocol/' },
      { text: 'standalone FLOW', link: '/protocol/standalone' },
      { text: 'lifecycle', link: '/protocol/lifecycle' },
      { text: 'timing and the horizon', link: '/protocol/timing' },
      { text: 'pcm encodings', link: '/protocol/encodings' },
      { text: 'versioning', link: '/protocol/versioning' },
    ] },
    { text: 'SDK', items: [
      { text: '@wubl/device', link: '/sdk/' },
      { text: 'params, pages and surfaces', link: '/sdk/params-pages-surfaces' },
      { text: 'testing a module', link: '/sdk/testing' },
    ] },
    { text: 'Tooling', items: [
      { text: 'overview', link: '/tooling/' },
      { text: 'packages', link: '/tooling/packages' },
      { text: 'publishing', link: '/tooling/publishing' },
      { text: 'outside wubl', link: '/tooling/outside-wubl' },
    ] },
    { text: 'Agents', items: [
      { text: 'driving the studio', link: '/agents/' },
      { text: 'modules written at runtime', link: '/agents/runtime-modules' },
      { text: 'human and agent parity', link: '/agents/parity' },
    ] },
    { text: 'Nostr sharing (proposed)', items: [
      { text: 'overview', link: '/nostr/' },
      { text: 'files and transports', link: '/nostr/files' },
      { text: 'names on the wire', link: '/nostr/naming' },
      { text: 'modules and presets', link: '/nostr/modules' },
      { text: 'works', link: '/nostr/works' },
      { text: 'finished tracks', link: '/nostr/releases' },
      { text: 'social', link: '/nostr/social' },
      { text: 'discovery', link: '/nostr/discovery' },
      { text: 'preferences', link: '/nostr/preferences' },
      { text: 'reference', link: '/nostr/reference' },
    ] },
    { text: 'Reference', items: [
      { text: 'messages', link: '/reference/messages' },
      { text: 'types and events', link: '/reference/types' },
      { text: 'JSON Schemas', link: '/reference/schemas' },
      { text: 'wubl CLI', link: '/reference/cli' },
      { text: 'agent tools', link: '/reference/agent-tools' },
      { text: 'bundled modules', link: '/reference/modules' },
    ] },
  ],
});
