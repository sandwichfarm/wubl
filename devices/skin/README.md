# skin

**SKIN**: acoustic percussion and the drummer (LI-001 phase 3, #89). A new device beside the existing `devices/drums`, which stays as it is.

This is a placeholder created by phase 0a so the workspace and lockfile are final. It has no `src/main.ts`, so `pnpm devices` does not bundle it and the studio does not list it.

It is to be built on the acoustic library in `@wubl/device` (`ModalBank` for heads and shells, `Exciter.strike`, `CouplingMatrix` between drums, `MechanicalNoise` for hardware, `MicPair`, `PlayerModel` for the drummer's hands and feet) and checked with `@wubl/device/verify`. See [docs/instruments](../../docs/instruments/README.md).
