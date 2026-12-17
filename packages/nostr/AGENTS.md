# Nostr feature work

For each change, consider what the account owner should be able to configure or undo.
Keep the decision in this package so a future global settings surface can use it.

- Put local policy in `NostrSettings` with a default, validation and a `settingGroups` entry.
  Test persistence, account isolation and the effect on newly subscribed operations.
- For a new signer operation, derive a specific `PromptType` from the validated action.
  Test review, denial, skipping, restoring prompts and cancellation before signer access.
- Keep public hints, encrypted preferences and device-local secrets separate. A change to
  one of those boundaries needs a test showing which bytes can reach which relays.
- For a wire change, keep a signed old fixture and decide whether a reader can accept it
  or the original author needs a reviewed migration. SQLite upgrades only change the index.

See [the package guide](README.md) for entry points and tests.
