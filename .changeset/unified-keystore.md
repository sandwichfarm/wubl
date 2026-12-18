---
"@wubl/studio": minor
---

The desktop app now keeps every secret the same way. API keys, the ChatGPT sign-in, sound provider keys and a nostr key on this computer are all sealed by the system keystore (macOS Keychain, Windows DPAPI, the Secret Service), so there is no passphrase to type when the app starts. Where there is no keystore, one passphrase covers all of them. Keys you already have move over on their own: unencrypted keys at the next start, a passphrase vault after you enter the passphrase one last time, and a nostr key the first time its account loads.
