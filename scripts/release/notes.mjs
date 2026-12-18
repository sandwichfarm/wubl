// The body of a GitHub release:  node scripts/release/notes.mjs <x.y.z> > notes.md
// Its CHANGELOG.md section (written by version.mjs from the changesets), the desktop downloads
// with how to check them against SHA256SUMS, and where the packages are.
import { readFileSync, existsSync } from 'node:fs';
import { CHANGELOG, section } from './changelog.mjs';
import { IDS, REPO, jsrName, npmName } from './packages.mjs';

const version = process.argv[2]?.replace(/^v/, '');
if (!version) {
  console.error('usage: node scripts/release/notes.mjs <x.y.z>');
  process.exit(2);
}
const tag = `v${version}`;
const download = (file) => `https://github.com/${REPO}/releases/download/${tag}/${file}`;
const changes = existsSync(CHANGELOG) ? section(readFileSync(CHANGELOG, 'utf8'), version) : undefined;

const body = `${changes || `No changelog entries for ${version}. See the commits in [${tag}](https://github.com/${REPO}/commits/${tag}).`}

## Desktop app

| System | Download |
|---|---|
| macOS (Apple silicon) | [wubl-macos-arm64.zip](${download('wubl-macos-arm64.zip')}) |
| Windows (x64) | [wubl-windows-x64.zip](${download('wubl-windows-x64.zip')}) |
| Linux (x64) | [wubl-linux-x64.tar.gz](${download('wubl-linux-x64.tar.gz')}) |
| Any 64-bit PC, booted from a USB stick (wubl live) | [wubl-live-amd64.iso](${download('wubl-live-amd64.iso')}) · [checksum](${download('wubl-live-amd64.iso.sha256')}) |

Each system's archive is attached when its own build passes, so one can arrive after the others. If a link above does not work yet, that build is still running or will be added later.

Every file is listed in [SHA256SUMS](${download('SHA256SUMS')}) and has its own \`.sha256\` file. Download the archive and \`SHA256SUMS\` into one folder, then check the archive before opening it:

\`\`\`sh
# macOS
shasum -a 256 -c SHA256SUMS --ignore-missing
# Linux
sha256sum -c SHA256SUMS --ignore-missing
\`\`\`

\`\`\`powershell
# Windows (PowerShell): prints True when the hash matches
(Get-FileHash .\\wubl-windows-x64.zip -Algorithm SHA256).Hash -eq (Select-String wubl-windows-x64.zip .\\SHA256SUMS).Line.Split(' ')[0]
\`\`\`

\`OK\` (or \`True\`) means the file is the one this release built. Each archive also has a build provenance attestation: \`gh attestation verify wubl-macos-arm64.zip --repo ${REPO}\`.

The apps are not signed by a publisher or notarized yet. On macOS, unzip and move \`Wubl.app\` to Applications, then run \`xattr -dr com.apple.quarantine /Applications/Wubl.app\` once (or open it, then allow it under System Settings → Privacy & Security → **Open Anyway**). On Windows, SmartScreen asks first: **More info → Run anyway**.

## Packages

${IDS.map((id) => `- \`${jsrName(id)}\` on [JSR](https://jsr.io/${jsrName(id)}@${version}), \`${npmName(id)}\` on [npm](https://www.npmjs.com/package/${npmName(id)}/v/${version})`).join('\n')}
`;
process.stdout.write(body);
