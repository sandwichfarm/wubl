---
title: "Preferences"
description: "Public storage preferences (kind 11570 and the Blossom server list), private encrypted preferences on NIP-78 with NIP-44, and unpublished items as NIP-37 drafts."
---

# Preferences

::: warning Status: proposed design
Not implemented. Kind `11570` is provisional. See the [overview](/nostr/).
:::

Where a person's things are stored, and where they fetch from, is their choice. Some of that choice has to be public, because other people's clients need it to find that person's files. The rest is private, and some of it is secret, such as news-server passwords and pinning tokens. The two never share an event.

| What | Public or private | Kind |
|---|---|---|
| the Blossom servers I upload to | public | `10063` (BUD-03, NIP-B7) |
| the transports I use, my trackers, IPFS gateways, newsgroups | public | `11570` storage preferences |
| my transport order, credentials, studio settings | private, encrypted to myself | `30078` (NIP-78 + NIP-44) |
| items I have not published | private, encrypted to myself | `31234` drafts (NIP-37) |

## Storage preferences (kind 11570)

Replaceable, one per person. It tells others how this person publishes and fetches, so their clients can find this person's files and pick mirrors and seeds that help.

```jsonc
{
  "kind": 11570,
  "content": "",
  "tags": [
    ["transport", "blossom", "publish", "fetch"],
    ["transport", "bittorrent", "publish", "fetch", "seed"],
    ["transport", "ipfs", "fetch"],
    ["transport", "usenet", "publish"],
    ["tracker", "udp://tracker.example:1337/announce"],
    ["tracker", "wss://tracker.example"],
    ["gateway", "https://ipfs.example"],
    ["group", "alt.binaries.sounds.flac"],
    ["alt", "wubl storage preferences"]
  ]
}
```

| Tag | Cardinality | Value |
|---|---|---|
| `transport` | 0+ | a transport name (as in `via`) followed by any of `publish` (I put my items there), `fetch` (I fetch from there), `seed` (I keep what I fetched available there). The order is the person's order of preference. |
| `tracker` | 0+ | BitTorrent tracker URLs used for new torrents |
| `gateway` | 0+ | IPFS gateways (public URLs only) |
| `group` | 0+ | newsgroups this person posts to |
| `alt` | 1 | NIP-31 |

[Hashtree](/nostr/files#hashtree) is not a `transport` here. Its blobs live on Blossom servers, so `blossom` covers it: someone who does not fetch from Blossom does not fetch trees either.

Blossom servers stay in kind `10063`, which every Blossom-aware client already reads. No credential, account name or private hostname ever goes in this event. A client that needs this person's files reads `10063` and `11570`, and then the items' own locators.

## Private preferences (kind 30078)

NIP-78 application data, with the content encrypted to the user's own key using NIP-44 (version 2). Each `d` holds one concern, so a leak or a mistake in one does not expose the others, and each can be synced and replaced alone:

| `d` | Holds |
|---|---|
| `wubl/prefs/transports` | the private transport order and per-transport settings, including **secrets**: news-server host, port, TLS, username, password, connections; IPFS pinning-service endpoints and tokens; tracker passkeys |
| `wubl/prefs/studio` | studio settings that follow the person across devices: theme, key bindings, MIDI learn mappings, default modules |
| `wubl/prefs/agent` | agent settings that are not secrets (providers, models, modes). API keys stay in the studio's local key vault, never on relays. |

```jsonc
{
  "kind": 30078,
  "content": "<NIP-44 v2 payload, encrypted from the user's key to the user's key>",
  "tags": [
    ["d", "wubl/prefs/transports"],
    ["alt", "wubl private settings (encrypted)"]
  ]
}
```

The plaintext is JSON with a format and version, for example:

```ts
interface TransportPrefs {
  format: 'wubl.prefs.transports/1';
  order: string[];                           // e.g. ['blossom', 'ipfs', 'bittorrent']; transports absent are never used
  giveBack: boolean;                         // mirror and seed what I fetch (Resolving an item, step 7); default false
  usenet?: { servers: { host: string; port: number; tls: boolean; user?: string; pass?: string; connections?: number }[] };
  ipfs?: { pinning: { endpoint: string; token: string }[] };
  bittorrent?: { passkeys?: Record<string, string> };   // tracker host → passkey
}
```

- Clients MUST NOT put any of this in plaintext tags. The `d` names the concern and nothing else.
- Anyone holding the user's key can read these secrets. Clients SHOULD say so where the user enters a credential, and SHOULD offer to keep it on the device only.
- A client that can't decrypt (no NIP-44 signer) works without these and uses its local defaults.

## Unpublished items

A song in progress, unreleased stems, a preset bank not ready yet: these are NIP-37 drafts. A kind `31234` wraps the unsigned item event, NIP-44 encrypted to the author, with `["k","<item kind>"]`. Publishing means signing the inner event and sending it.

Files of an unpublished item are a separate question. A file on a public Blossom server can be fetched by anyone who learns its hash, because hashes are not secrets. Private work SHOULD stay local, or go on servers the user controls. To show a song to someone without listing it, publish it as [unlisted](/nostr/works#unlisted-songs): its files are encrypted and the key is only in the link. That is not the same as private. Anyone who gets the link can open the song, and the link can't be revoked.
