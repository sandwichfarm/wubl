# Changesets

Describe a change for the release notes with `pnpm changeset`: pick the packages it touches, the bump (patch, minor, major) and write one or two sentences for people who use wubl. Commit the file it writes here with your change.

The studio and the packages in the fixed group of `config.json` share one version. For app changes, including desktop changes, name `@wubl/studio`. The desktop app lives outside the pnpm workspace and `scripts/release/version.mjs` copies the shared version into it.

On main, the version workflow turns the pending changesets into a "Version packages" pull request. Merging it tags and releases. See [docs/releasing.md](../docs/releasing.md).
