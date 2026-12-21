/**
 * Licences a musician can put on a song and everything made in it. The list opens with the ones music uses (all
 * rights reserved, Creative Commons, public domain), then the ones code uses (a module is code), then every licence
 * SPDX lists (spdx.json, loaded when asked for; `pnpm licenses:update` refreshes it). Each links to its official text.
 *
 * What a licence lets others do (`Terms`) is read from its id for the Creative Commons family and written here for
 * the rest of the shortlist. A licence from the long tail has no terms here: the studio says "read the licence" and
 * restricts nothing for it. Pure data: no storage, no runes.
 */

/** "All rights reserved": not a licence, so SPDX has no id for it. `LicenseRef-` is SPDX's prefix for such ids. */
export const ALL_RIGHTS_RESERVED = 'LicenseRef-All-Rights-Reserved';

export interface Terms {
  /** May others make and share changed versions: yes, only under the same licence, or not at all. */
  readonly derivatives: 'yes' | 'share-alike' | 'no';
  /** May others use it to make money. */
  readonly commercial: boolean;
  /** Must others name the author. */
  readonly attribution: boolean;
}

export interface License {
  readonly id: string;
  /** Short name for lists and chips: "CC BY 4.0". */
  readonly short: string;
  readonly name: string;
  /** The official text. Absent only for all rights reserved, which has none. */
  readonly url?: string;
  readonly terms?: Terms;
  readonly group: 'music' | 'code' | 'spdx';
}

const FREE: Terms = { derivatives: 'yes', commercial: true, attribution: false };
const NOTICE: Terms = { derivatives: 'yes', commercial: true, attribution: true };
const COPYLEFT: Terms = { derivatives: 'share-alike', commercial: true, attribution: true };
const RESERVED: Terms = { derivatives: 'no', commercial: false, attribution: true };

/** Terms of any Creative Commons licence (any version or port), from its id: CC-BY-NC-SA-3.0-DE. */
export function ccTerms(id: string): Terms | undefined {
  const m = /^CC-(BY(?:-NC)?(?:-ND|-SA)?|SA)-\d/.exec(id);
  if (!m) return undefined;
  const parts = m[1]!.split('-');
  return {
    derivatives: parts.includes('ND') ? 'no' : parts.includes('SA') ? 'share-alike' : 'yes',
    commercial: !parts.includes('NC'),
    attribution: parts.includes('BY'),
  };
}

const cc = (id: string, short: string, name: string, url: string): License => ({ id, short, name, url, terms: ccTerms(id), group: 'music' });

/** The shortlist, in the order the picker shows it. URLs are the ones SPDX lists as each licence's text. */
export const SHORTLIST: readonly License[] = [
  { id: ALL_RIGHTS_RESERVED, short: '© All rights reserved', name: 'Copyright, all rights reserved', terms: RESERVED, group: 'music' },
  cc('CC-BY-4.0', 'CC BY 4.0', 'Creative Commons Attribution 4.0 International', 'https://creativecommons.org/licenses/by/4.0/legalcode'),
  cc('CC-BY-SA-4.0', 'CC BY-SA 4.0', 'Creative Commons Attribution-ShareAlike 4.0 International', 'https://creativecommons.org/licenses/by-sa/4.0/legalcode'),
  cc('CC-BY-NC-4.0', 'CC BY-NC 4.0', 'Creative Commons Attribution-NonCommercial 4.0 International', 'https://creativecommons.org/licenses/by-nc/4.0/legalcode'),
  cc('CC-BY-NC-SA-4.0', 'CC BY-NC-SA 4.0', 'Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International', 'https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode'),
  cc('CC-BY-ND-4.0', 'CC BY-ND 4.0', 'Creative Commons Attribution-NoDerivatives 4.0 International', 'https://creativecommons.org/licenses/by-nd/4.0/legalcode'),
  cc('CC-BY-NC-ND-4.0', 'CC BY-NC-ND 4.0', 'Creative Commons Attribution-NonCommercial-NoDerivatives 4.0 International', 'https://creativecommons.org/licenses/by-nc-nd/4.0/legalcode'),
  { id: 'CC0-1.0', short: 'CC0 1.0', name: 'Creative Commons Zero: no rights reserved (public domain dedication)', url: 'https://creativecommons.org/publicdomain/zero/1.0/legalcode', terms: FREE, group: 'music' },
  { id: 'CC-PDM-1.0', short: 'Public domain', name: 'Public Domain Mark 1.0: already in the public domain', url: 'https://creativecommons.org/publicdomain/mark/1.0/', terms: FREE, group: 'music' },
  { id: 'Unlicense', short: 'Unlicense', name: 'The Unlicense (public domain dedication)', url: 'https://unlicense.org/', terms: FREE, group: 'music' },
  { id: 'LAL-1.3', short: 'Free Art 1.3', name: 'Licence Art Libre / Free Art License 1.3', url: 'https://artlibre.org/', terms: COPYLEFT, group: 'music' },
  cc('CC-BY-3.0', 'CC BY 3.0', 'Creative Commons Attribution 3.0 Unported', 'https://creativecommons.org/licenses/by/3.0/legalcode'),
  cc('CC-BY-SA-3.0', 'CC BY-SA 3.0', 'Creative Commons Attribution-ShareAlike 3.0 Unported', 'https://creativecommons.org/licenses/by-sa/3.0/legalcode'),
  { id: 'MIT', short: 'MIT', name: 'MIT License', url: 'https://opensource.org/license/MIT', terms: NOTICE, group: 'code' },
  { id: 'Apache-2.0', short: 'Apache 2.0', name: 'Apache License 2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0', terms: NOTICE, group: 'code' },
  { id: 'GPL-3.0-or-later', short: 'GPL 3.0+', name: 'GNU General Public License v3.0 or later', url: 'https://www.gnu.org/licenses/gpl-3.0-standalone.html', terms: COPYLEFT, group: 'code' },
  { id: 'AGPL-3.0-or-later', short: 'AGPL 3.0+', name: 'GNU Affero General Public License v3.0 or later', url: 'https://www.gnu.org/licenses/agpl.txt', terms: COPYLEFT, group: 'code' },
  { id: 'LGPL-3.0-or-later', short: 'LGPL 3.0+', name: 'GNU Lesser General Public License v3.0 or later', url: 'https://www.gnu.org/licenses/lgpl-3.0-standalone.html', terms: COPYLEFT, group: 'code' },
  { id: 'MPL-2.0', short: 'MPL 2.0', name: 'Mozilla Public License 2.0', url: 'https://www.mozilla.org/MPL/2.0/', terms: COPYLEFT, group: 'code' },
  { id: 'BSD-3-Clause', short: 'BSD 3-Clause', name: 'BSD 3-Clause "New" or "Revised" License', url: 'https://opensource.org/license/BSD-3-Clause', terms: NOTICE, group: 'code' },
  { id: 'ISC', short: 'ISC', name: 'ISC License', url: 'https://www.isc.org/licenses/', terms: NOTICE, group: 'code' },
  { id: 'MIT-0', short: 'MIT-0', name: 'MIT No Attribution', url: 'https://github.com/aws/mit-0', terms: FREE, group: 'code' },
  { id: '0BSD', short: '0BSD', name: 'BSD Zero Clause License', url: 'https://opensource.org/license/0BSD', terms: FREE, group: 'code' },
  { id: 'WTFPL', short: 'WTFPL', name: 'Do What The F*ck You Want To Public License', url: 'https://www.wtfpl.net/about/', terms: FREE, group: 'code' },
];

export const DEFAULT_LICENSE = ALL_RIGHTS_RESERVED;

const byId = new Map(SHORTLIST.map((l) => [l.id.toLowerCase(), l]));

/** Older sample labels (SAMPLES › ABOUT before licences had ids) and common spellings, to their ids. */
const ALIASES: Readonly<Record<string, string>> = {
  'all-rights-reserved': ALL_RIGHTS_RESERVED, copyright: ALL_RIGHTS_RESERVED, '©': ALL_RIGHTS_RESERVED,
  cc0: 'CC0-1.0', 'cc-by': 'CC-BY-4.0', 'cc-by-sa': 'CC-BY-SA-4.0', 'cc-by-nc': 'CC-BY-NC-4.0', 'cc-by-nc-sa': 'CC-BY-NC-SA-4.0',
  'cc-by-nd': 'CC-BY-ND-4.0', 'cc-by-nc-nd': 'CC-BY-NC-ND-4.0', 'public-domain': 'CC-PDM-1.0', pd: 'CC-PDM-1.0', unlicense: 'Unlicense',
};

/** Sample labels that are not licences: whoever holds the sample says so, and the song's licence covers it. */
export const NOT_A_LICENSE = new Set(['own', 'royalty-free', 'unknown']);

/** The id a stored or typed value stands for (case and old labels forgiven); undefined for "own", "unknown" and empty. */
export function licenseId(v: string | undefined): string | undefined {
  const s = v?.trim();
  if (!s || NOT_A_LICENSE.has(s.toLowerCase())) return undefined;
  return ALIASES[s.toLowerCase()] ?? byId.get(s.toLowerCase())?.id ?? s;
}

/** A licence from the shortlist, else a bare entry naming the id (the full SPDX list is loaded by `spdx.ts`). */
export function licenseOf(id: string): License {
  const known = byId.get((licenseId(id) ?? id).toLowerCase());
  if (known) return known;
  const url = /^https:\/\//.test(id) ? id : undefined;
  return { id, short: url ? 'custom licence' : id, name: url ? 'a licence at ' + url : id, ...(url ? { url } : { url: `https://spdx.org/licenses/${id}.html` }),
    ...(ccTerms(id) ? { terms: ccTerms(id) } : {}), group: 'spdx' };
}

/**
 * The text a WAV keeps in its INFO `ICOP` field (the copyright notice: RIFF INFO, Microsoft/IBM 1991): the licence's
 * name and id, and where its text is. Deterministic, so the same sample under the same licence is the same file.
 */
export function copyrightNotice(id: string): string {
  const l = licenseOf(id);
  if (l.id === ALL_RIGHTS_RESERVED) return 'Copyright. All rights reserved.';
  return `Licensed under ${l.name} (${l.id})${l.url ? ': ' + l.url : ''}`;
}

/** The licence a sample goes out under: what its ABOUT says (a sound from someone else keeps theirs), else the song's. */
export function sampleLicense(about: unknown, song: string): string {
  const said = about && typeof about === 'object' ? (about as { license?: unknown }).license : undefined;
  return licenseId(typeof said === 'string' ? said : undefined) ?? song;
}

/** What a licence lets others do, in a few words: "credit · same licence · non-commercial". */
export function termsLine(l: License): string {
  if (l.id === ALL_RIGHTS_RESERVED) return 'others may not copy, change or share it';
  const t = l.terms;
  if (!t) return 'read the licence for its terms';
  if (!t.attribution && t.derivatives === 'yes' && t.commercial) return 'anyone may do anything with it';
  const change = t.derivatives === 'yes' ? 'changes ok' : t.derivatives === 'share-alike' ? 'changes under the same licence' : 'no changes';
  return [t.attribution ? 'credit' : 'no credit needed', change, t.commercial ? 'commercial ok' : 'non-commercial'].join(' · ');
}

/** Whether a sample's stated licence is `wanted`: `commercial-use` by its terms, else the same licence (old labels forgiven). */
export function licenseMatches(have: string | undefined, wanted: string): boolean {
  if (wanted === 'commercial-use') return commercialUse(have);
  return (licenseId(have) ?? have ?? '').toLowerCase() === (licenseId(wanted) ?? wanted).toLowerCase();
}

/** Whether a sample's stated licence allows commercial use: "own" and "royalty-free" do, a licence by its terms. */
export function commercialUse(v: string | undefined): boolean {
  const s = v?.trim().toLowerCase() ?? '';
  if (s === 'own' || s === 'royalty-free' || s === 'commercial') return true;
  const id = licenseId(s);
  return !!id && licenseOf(id).terms?.commercial === true;
}
