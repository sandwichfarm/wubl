# Releasing the packages

Seven packages are published, always together and at one version:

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

## Cutting a release

```sh
pnpm release:version 0.2.0     # package.json + deno.json of all seven
pnpm release:check             # what CI checks, locally (needs Deno)
git commit -am "Release 0.2.0"
git tag v0.2.0
git push origin main v0.2.0
```

The tag runs `.github/workflows/release.yml`:

1. **verify**: the versions agree with the tag (`scripts/release/check.mjs`), type-check, unit tests, `deno publish --dry-run`, the npm build (`scripts/release/npm.mjs --pack`), and a smoke test that installs the tarballs into an empty project, imports every entry point and runs `wubl` and `wubl-conformance` (`scripts/release/smoke.mjs`).
2. **jsr**: `deno publish` over the root `deno.json` workspace. Imports between members become `jsr:@wubl/<id>`.
3. **npm**: `scripts/release/publish-npm.mjs` publishes the staged directories `verify` built, in order.
4. **github-release**: a GitHub release for the tag, with generated notes.

A version with a prerelease suffix (`0.2.0-rc.1`) goes to npm's `next` dist-tag and is marked as a prerelease on GitHub. Both registries skip a version that is already published, so a half-finished release can be retried: Actions → release → Run workflow, pick the tag, untick *dry run*. Run on a branch (or with *dry run* ticked), the workflow only verifies.

Every pull request runs the same checks as **verify** without the tests (the `packages` job in `ci.yml`).

## How the npm build differs

The workspace packages export TypeScript (`./src/*.ts`). JSR publishes that as is. `scripts/release/npm.mjs` compiles each package into `.release/npm/<id>`:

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

3. **Release `v0.1.0` within 2 days** (see *Cutting a release*; `0.1.0` is already the workspace version, so tag the merge commit and push the tag). That first publish through CI validates each trusted publisher. If one expires first, delete it, add it again and release within 2 days.

4. Optionally run `npm deprecate "@wubl.one/<id>@0.0.0" "placeholder; use 0.1.0 or later"` for each package.

npm does not validate the configuration when it is saved. A wrong field shows up as a 404 or "not authorized" from `npm publish` in the npm job. Renaming `release.yml` breaks it.
