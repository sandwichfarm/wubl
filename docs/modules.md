# What is a wubl module?

You probably got here from a card that said **"This is a wubl module"**.

[wubl](https://wubl.one) is a music workstation that runs in the browser. Its
instruments and effects are **modules**: small, sandboxed files that anyone can
write and publish, and that wubl loads by address. A module makes sound only
when wubl asks it to, one block of audio at a time, on wubl's clock.

Earlier modules are Napplet Web documents. The SDK can show the card above when
opened in an ordinary browser tab or another shell. Standalone [FLOW](https://flow.wubl.one/)
modules use a restricted HTML document or a WebAssembly file. They need a compatible host.
Published modules carry the `wubl` topic so Studio can find them.

**To play one:** open the studio at [wubl.one/app](https://wubl.one/app/), choose LOAD in the browser
pane, and paste the module's address.

**To make one:** see [module tooling](tooling.md), or the `wubl-module` agent skill.
