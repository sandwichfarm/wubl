import { spawn } from 'node:child_process';
import { c, field, info, section } from '@wubl/sdk/term';

/** Agent skills for wubl modules: wubl's own, layered over a few upstream ones. */
export const WUBL_SKILLS = [
  { name: 'wubl-module', does: 'entry point: idea → sound design → build → check → deploy' },
  { name: 'build-wubl-device', does: 'use @wubl/device for DSP, parameters, pages and surfaces' },
  { name: 'wubl-check', does: 'check standalone FLOW and historical modules' },
  { name: 'wubl-deploy', does: 'publish with the #wubl topic; never without a dry run' },
] as const;

/** Upstream napplet skills (napplet/napplet, MIT) that apply unchanged to wubl modules. */
export const UPSTREAM_INCLUDED = [
  { name: 'napplet-icon', why: 'module icons follow the same identity-mark rules' },
] as const;

/** Upstream skills wubl leaves out, and why: they would mislead a module author. */
export const UPSTREAM_EXCLUDED = [
  { name: 'napplet-design / -make / -build', why: 'wubl modules are nostr-agnostic DSP; wubl-module replaces these' },
  { name: 'napplet-sdk / -interop', why: 'standalone modules use window.flow and historical modules use NAP-FLOW' },
  { name: 'napplet-ui', why: 'module surfaces are fixed-size instrument panels, not responsive applets' },
  { name: 'napplet-test', why: 'wubl-check tests the selected binding and the wubl protocol' },
  { name: 'napplet-port / -port-napp / -migrate', why: 'no social or legacy app layers to port' },
] as const;

export const SKILL_COMMANDS = (global: boolean): string[][] => [
  ['skills', 'add', 'sandwichfarm/wubl', ...(global ? ['-g'] : []), '-y'],
  ['skills', 'add', 'napplet/web', ...UPSTREAM_INCLUDED.flatMap((s) => ['-s', s.name]), ...(global ? ['-g'] : []), '-y'],
];

export function renderSkills(): string {
  const L = [section('wubl skills')];
  for (const s of WUBL_SKILLS) L.push(field(s.name, c.text(s.does), 18));
  L.push(section('from napplet/web, unchanged'));
  for (const s of UPSTREAM_INCLUDED) L.push(field(s.name, c.text(s.why), 18));
  L.push(section('left out on purpose'));
  for (const s of UPSTREAM_EXCLUDED) L.push(`   ${c.muted('–')} ${c.text(s.name)} ${c.muted('· ' + s.why)}`);
  L.push('');
  L.push(info(`${c.text('install')} ${c.orange('wubl skills add')} ${c.muted('(project) or')} ${c.orange('wubl skills add -g')}`));
  return L.join('\n');
}

export async function installSkills(global: boolean, dryRun: boolean): Promise<number> {
  for (const args of SKILL_COMMANDS(global)) {
    console.log(info(c.muted(`npx -y ${args.join(' ')}`)));
    if (dryRun) continue;
    const code = await new Promise<number>((resolve) => spawn('npx', ['-y', ...args], { stdio: 'inherit' }).on('close', (c) => resolve(c ?? 1)));
    if (code !== 0) return code;
  }
  return 0;
}
