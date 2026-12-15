# Changesets

Describe a change for the release notes with `pnpm changeset`: pick the packages it touches, the bump (patch, minor, major) and write one or two sentences for people who use wubl. Commit the file it writes here with your change.

Everything in the fixed group of `config.json` (the studio, the desktop app and the published packages) shares one version, so naming any of them bumps all of them. App-only changes name `@wubl/studio`. On main, the version workflow turns the pending changesets into a "Version packages" pull request; merging it tags and releases. See [docs/releasing.md](../docs/releasing.md).
