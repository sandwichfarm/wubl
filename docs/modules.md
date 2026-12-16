# What is a wubl module?

You probably got here from a card that said **"This is a wubl module"**.

[wubl](https://wubl.one) is a music workstation that runs in the browser. Its
instruments and effects are **modules**: small, sandboxed files that anyone can
write and publish, and that wubl loads by address. A module makes sound only
when wubl asks it to, one block of audio at a time, on wubl's clock.

Modules are ordinary NIP-5D applets on Nostr, so other apps that load applets
may find them too. Those apps can't play a module, so it shows that card
instead of a blank frame. Published modules carry the `wubl` topic (a `t` tag),
so apps can filter them out, and wubl can find them.

**To play one:** open the studio at [wubl.one/app](https://wubl.one/app/), choose LOAD in the browser
pane, and paste the module's address.

**To make one:** see [module tooling](tooling.md), or the `wubl-module` agent skill.
