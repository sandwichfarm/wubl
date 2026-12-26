# Releasing

wubl has one version. A release is a `vX.Y.Z` tag and a [GitHub release](https://github.com/sandwichfarm/wubl/releases) carrying the changelog and the desktop app for each system. The same version of seven packages goes to JSR and npm:

| id | JSR | npm |
|---|---|---|
| protocol | `@wubl/protocol` | `@wubl.one/protocol` |
| sdk | `@wubl/sdk` | `@wubl.one/sdk` |
| shim | `@wubl/shim` | `@wubl.one/shim` |
| device | `@wubl/device` | `@wubl.one/device` |
| conformance | `@wubl/conformance` | `@wubl.one/conformance` |
| cvm | `@wubl/cvm` | `@wubl.one/cvm` |
| cli | `@wubl/cli` | `@wubl.one/cli` |

The `@wubl` scope on npm is taken, so npm gets `@wubl.one`. The workspace keeps `@wubl/*` (which is also the JSR name), and only the npm build renames. The order above is the dependency order, which is also the publish order. The list lives in `scripts/release/packages.mjs`.

Not published: `engine`, `worklet`, `host`, `op1`, the apps, `site` and `devices/*`.

## Rolling back a distribution

Retain the complete previous static build, desktop archives and Live image with their checksums. A release bundles [Rust libraries and their bindings](rust.md). Replacing a single Wasm file or helper can break its callers. Restore the complete static directory together and keep assets referenced by open sessions available while those clients reload.

On desktop, quit the application, back up the profile and restore the previous application bundle. For Live, restore the previous verified image to a spare drive and use a copy of the data volume. Test the saved song and account profile on copies before changing the user's only installation. [Profile parity](../tests/parity/upgrade.md) describes the upgrade and downgrade checks.

## Changesets

Versions and changelogs come from [changesets](https://github.com/changesets/changesets). With a change people will notice, add one:

```sh
pnpm changeset      # pick the packages, the bump and write a sentence or two
```

and commit the file it writes to `.changeset/`. The fixed group in `.changeset/config.json` holds the seven published packages and the private ones the app is made of (`@wubl/studio`, `engine`, `worklet`, `host`, `op1`): naming any of them bumps all of them to the same version. App-only changes name `@wubl/studio`. The devices, the device template and the docs site are ignored.

## Cutting a release

The package, Linux, Windows and live image releases run automatically. The owner approves [macOS](#macos-release) separately.

1. Every push to main runs `.github/workflows/version.yml`. While changesets are pending it opens (or updates) a **Version packages** pull request made by `pnpm release:version`:
   - `changeset version` bumps the fixed group's `package.json` files, writes each package's `CHANGELOG.md` and deletes the changesets;
   - `scripts/release/version.mjs` copies the version into each published `deno.json` and into `apps/desktop` (outside the pnpm workspace; the desktop app takes its version from there), and adds the release's section to the root `CHANGELOG.md`, each change once.
2. Merging that pull request changes the version on main. `version.yml` checks the versions (`scripts/release/check.mjs`), tags the merge commit `vX.Y.Z` and dispatches `release.yml` on the tag. (A tag pushed with the workflow token does not start workflows itself.) A push that leaves the version alone never tags.
3. `release.yml` on the tag:
   1. **verify**: the versions agree with the tag, type-check, unit tests, `deno publish --dry-run`, the npm build (`scripts/release/npm.mjs --pack`), and a smoke test that installs the tarballs into an empty project, imports every entry point and runs `wubl` and `wubl-conformance` (`scripts/release/smoke.mjs`). It also warns about any JSR package not linked to this repository (`scripts/release/jsr-links.mjs`) and writes the release notes into the run summary.
   2. Once verify passes, three things start at once and none waits for another:
      - **jsr** publishes the verified `.release/jsr` workspace (imports between members become `jsr:@wubl/<id>`), after checking that every JSR package is linked to this repository;
      - **npm** publishes the directories verify built, in order (`scripts/release/publish-npm.mjs`);
      - **github-release** creates the release with its notes (`scripts/release/notes.mjs`: the version's root `CHANGELOG.md` section, the downloads with how to check them, the package links).
   3. **linux** and **windows** each use `desktop.yml` to build and smoke-test the app, attach the archive, checksum and manifest, attest the archive and rebuild `SHA256SUMS`.
   4. **live**: once the linux archive is attached, `iso.yml` builds the wubl live image from it, boots it in QEMU under BIOS and UEFI, then attaches `wubl-live-amd64.iso`, its `.sha256` and a build provenance attestation, and rebuilds `SHA256SUMS` so it lists the image. It is skipped when the linux build fails.

The README's download links point at `releases/latest/download/<archive>`, which is why the archive names carry no version. Until a system's archive is attached, its link on the latest release does not work.

### macOS release

Only the owner can request the Apple silicon release build. Review the tag and full commit ID from the release summary against the source before running `./runnerctl wubl <tag> <40-character-commit>` in the private runner checkout. The command needs an existing published release and its Linux reference manifest. A new build requires a new approval, including after a failure. The public repository has no access to the private Mac.

A fresh arm64 VM builds from that exact revision. It tests and packages the app, verifies the extracted archive and checks the studio and audio against the same release. The owner’s tool verifies the private build result, requests [a public attestation](../.github/workflows/macos-attest.yml) of the validated ZIP digest, verifies it and uploads the Mac files and updated `SHA256SUMS`. The VM has no release credentials.

The signing workflow on main checks the tag again and signs the owner’s assertion about the private build. GitHub hosts the signing step. The signed statement records two git dependencies. The main branch entry identifies the signing workflow revision. The tag entry identifies the source commit built in the private Mac VM. To verify the signer and inspect the source, run:

```sh
gh attestation verify wubl-macos-arm64.zip --repo sandwichfarm/wubl \
  --signer-workflow sandwichfarm/wubl/.github/workflows/macos-attest.yml --format json
```

### A system is missing from a release

For a missing Mac build, follow [macOS release](#macos-release). A failed Linux or Windows build leaves its archive off the release. The `attach` job of that system's run fails and names the system. Build it again on its own and attach it, without touching the packages or the other archives:

```sh
gh workflow run desktop.yml -f release=v0.2.0 -f targets=missing       # missing Linux or Windows archives
gh workflow run desktop.yml -f release=v0.2.0 -f targets=windows-x64   # one system
```

or Actions → desktop → Run workflow with the same two fields. It builds the release's tag, whichever branch the workflow runs from, and `SHA256SUMS` is rebuilt to include the new archive. With a release tag, `targets=all` rebuilds and replaces the Linux and Windows archives only.

The live image is not one of those targets. If a release lacks `wubl-live-amd64.iso` (its build or boot failed, or linux was backfilled later), build and attach it with:

```sh
gh workflow run iso.yml -f release=v0.2.0
```

It needs the release's linux-x64 archive, takes the image scripts from the branch the workflow runs on, and replaces an image already on the release.

A version with a prerelease suffix (`0.2.0-rc.1`) goes to npm's `next` dist-tag and is marked as a prerelease on GitHub. Set one with `node scripts/release/version.mjs 0.2.0-rc.1` (or `pnpm changeset pre enter rc`) in a pull request.

**Retrying.** Both registries skip a version that is already published, the GitHub release step updates an existing release, and each automatic desktop build replaces its own files, so a half-finished release can be run again: re-run the failed jobs, or Actions → release → Run workflow, pick the tag and untick *dry run*. For a missing desktop archive alone, use the backfill above. If the tag itself is missing (the run stopped before tagging), Actions → version → Run workflow tags the current version and starts the release.

**Checking without releasing.** Run `release.yml` by hand on a branch or with *dry run* ticked. It verifies the source, builds all three desktop packages and uses the Linux archive from that same run to boot wubl live. This works before the version has a public release. The workflow skips publishing, creating a release and attaching artifacts. The notes it would publish are in the verification summary. Locally, `pnpm release:check` runs the package checks and `pnpm release:notes <x.y.z>` prints the notes.

**Pushing a tag by hand** (`git tag v0.2.0 && git push origin v0.2.0`) still starts `release.yml`, for the first release below or a version set without changesets.

Every pull request runs the same package checks as **verify** without the tests (the `packages` job in `ci.yml`), and `desktop.yml` builds the apps for all three systems.

### Repository settings

- **Settings → Actions → General → Workflow permissions**: *Allow GitHub Actions to create and approve pull requests* must stay on for the Version packages pull request.
- A pull request opened with the workflow token does not start CI. To have the Version packages pull request checked like any other, add a `CHANGESETS_TOKEN` secret (a fine-grained token with *Contents* and *Pull requests* read/write on this repository); `version.yml` uses it when present.

## Package staging

Run `pnpm install --frozen-lockfile` and `pnpm exec playwright install chromium` before the first local `pnpm release:check`. The check builds the pinned FLOW revision, stages both registries and installs the npm tarballs in an empty project. It checks every entry point with strict TypeScript and Node, builds and checks a historical module, then runs the CLI and conformance binary on standalone HTML and Wasm files. Deployment dry runs verify each file's hash, event kind and protocol selector.

Both registries use `scripts/release/sources.mjs` to copy only the FLOW modules each package imports, including type-only and lazy imports. The conformance package includes generated browser workers and the interpreter. Packages carrying FLOW include its license and runtime notices in `FLOW-NOTICES.md`. The development link to the checkout stays out of the published files.

For JSR alone, run the dry run in the staged TypeScript workspace.

```sh
pnpm build:flow
node scripts/release/jsr.mjs
(cd .release/jsr && deno publish --dry-run --allow-dirty)
```

## How the npm build differs

`scripts/release/npm.mjs` compiles each package into `.release/npm/<id>` with these changes.

- `dist/*.js` and `dist/*.d.ts` from `tsc` (relative `.ts` imports become `.js`), tests left out;
- the name becomes `@wubl.one/<id>`, imports of other wubl packages in `dist/` become `@wubl.one/<id>`, and `workspace:*` becomes the exact release version;
- `bin/*` points at `dist/`;
- `license`, `repository` (which npm checks against the trusted publisher), `homepage`, `files` and `publishConfig.access` are added.

The workspace `package.json` files stay `"private": true`, so a stray `pnpm publish` cannot push `@wubl/*` to npm.

## Authentication: OIDC on both registries

No tokens are stored. Both jobs get a GitHub OIDC token (`id-token: write`) and the registries trust this repository's `release.yml`. npm adds provenance on its own; JSR records it too.

### JSR, once

1. Create the scope `@wubl` (done) and each of the seven packages in it (jsr.io/new, or the scope's page).
2. In each package's **Settings → GitHub repository**, link `sandwichfarm/wubl`.

### npm, once

npm attaches a trusted publisher only to a package that already exists, and a new trusted publisher expires if it has not published within 2 days. So the first release goes in this order:

1. **Bootstrap (by hand, logged in to npm with publish rights on `@wubl.one`).** Publish a placeholder `0.0.0` of each package from the current code. The workspace stays at `0.1.0`, so the first tag still has something to publish:

   ```sh
   pnpm build:flow
   node scripts/release/npm.mjs --version 0.0.0
   for p in protocol sdk shim device conformance cvm cli; do (cd .release/npm/$p && npm publish --access public); done
   ```

2. **Trust (per package).** Either on npmjs.com (**package → Settings → Trusted publishing → GitHub Actions**) with:

   | field | value |
   |---|---|
   | Organization or user | `sandwichfarm` |
   | Repository | `wubl` |
   | Workflow filename | `release.yml` |
   | Environment | (empty) |
   | Allowed actions | `npm publish` on (only `npm stage publish` is on by default) |

   or from a terminal (npm 11.15+ for `npm trust`):

   ```sh
   for p in protocol sdk shim device conformance cvm cli; do
     npm trust github "@wubl.one/$p" --repo sandwichfarm/wubl --file release.yml --allow-publish -y
   done
   ```

3. **Release `v0.1.0` within 2 days**: `0.1.0` is already the workspace version, so push the tag `v0.1.0` on main (or run the version workflow by hand, which tags the current version). That first publish through CI validates each trusted publisher. If one expires first, delete it, add it again and release within 2 days.

4. Optionally run `npm deprecate "@wubl.one/<id>@0.0.0" "placeholder; use 0.1.0 or later"` for each package.

npm does not validate the configuration when it is saved. A wrong field shows up as a 404 or "not authorized" from `npm publish` in the npm job. Renaming `release.yml` breaks it.
