---
name: wubl-deploy
description: Prepare a standalone FLOW or historical Napplet publication with the wubl discovery topic. Dry-run first and publish only on explicit request.
---

# Deploy a wubl module

## Standalone FLOW

```sh
wubl deploy --flow trim.html --dry-run --json --relay wss://relay.example --server https://blossom.example
```

Use the author’s endpoints and exact file. Verify the SHA-256 and lowercase
`wubl` and role topics. A Web template needs kind 35129, a fresh named
coordinate and exactly one `["T","flow"]`. A Wasm template needs kind 1063,
`["flow","wasm/1"]` and no Web selector. Never replace a historical address.

Have the author review and sign `manifests[0].template` externally. Verify
the resulting event offline with `--signed event.json --dry-run`. With
explicit publication approval, stage the unchanged file at the signed
server under its SHA-256 and repeat with `--signed event.json` and no
`--dry-run`. See the [publishing guide](https://docs.wubl.one/dev/tooling/publishing).

## Historical Napplet projects

```sh
wubl deploy <id> --dry-run --relay wss://… --server https://…   # first time: writes .napplet/config.yaml
wubl deploy <id> --dry-run                                       # upstream signer configured separately
wubl deploy <id>                                                 # only when the user asks
```

What wubl adds to `napplet deploy` (napplet/napplet, MIT):

- **Discovery.** `metadata.topics` always includes `wubl` and `wubl-<role>`, merged with the author's topics. Every signed manifest then carries `["t","wubl"]`. wubl shells find modules by it, and other NIP-5D shells can ignore them. After the run, wubl checks every manifest for the tag and fails loudly if one lacks it.
- **One file.** The module is staged as `.napplet/publish/index.html` (gitignored): NIP-5D publishes exactly one `/index.html`.
- **A description** for shells and clients if the author gave none.
- **wubl's report** instead of upstream's. `--json` passes upstream's JSON through.

Signing, Blossom and relays are upstream's: `napplet keys …` manages keys,
and any `napplet deploy` flag goes after `--`. wubl finds napplet on PATH, in
`$WUBL_NAPPLET`, or runs the pinned `jsr:@napplet/cli` with Deno (`wubl doctor`).

Never publish without the user's go-ahead. A dry run uploads and sends nothing.
