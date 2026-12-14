---
name: wubl-deploy
description: Use when publishing a wubl module to Nostr/Blossom - `wubl deploy` builds it, guarantees the "wubl" discovery topic (t tag) on every manifest, and drives the upstream napplet CLI to sign, upload and publish. Always dry-run first; publish only when the user explicitly asks.
---

# Deploy a wubl module

```sh
wubl deploy <id> --dry-run --relay wss://… --server https://…   # first time: writes .napplet/config.yaml
wubl deploy <id> --dry-run -- --sec nsec1…                       # signer flags after --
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
