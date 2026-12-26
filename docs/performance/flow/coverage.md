# FLOW coverage in wubl

All four source inventories match [wubl commit acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4).
The comparison uses `fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2`. Each inventory identifies the measured bytes by SHA-256.
See the [collection commands](../../../scripts/coverage/flow.md) for reproduction and the scope of each gate.

| Target | All mapped lines | Added lines |
| --- | ---: | ---: |
| Web, Studio, packages and devices | 61338/61338 | 3951/3951 |
| Desktop adapter tests in this collection | 1028/1028 | 26/26 |
| Application asset generators | 148/148 | 98/98 |
| Engine and desktop Rust | 10386/10386 | 728/728 |
| Native Rust | 9607/9607 | 590/590 |
| Studio, worklet and standalone Wasm tests | 8182/8182 | 707/707 |
| FLOW processors | 1064/1064 | 1064/1064 |
| Native FLOW processors | 1064/1064 | 1064/1064 |
| Wasm FLOW processors | 1064/1064 | 1064/1064 |

Target rows overlap. The source union counts each mapped location once. The generators have their own gate for added executable lines. Generated bindings, third-party libraries and tests are separate.
The Web collection includes desktop adapter tests. The packaged desktop gate runs separately.
The tables list physical additions without a line counter as inclusive ranges. These include types, comments and multiline expressions attributed to another line.
A count of 0/0 means no line counter mapped to that scope.

## Web, Studio, packages and devices

Source inventory SHA-256 `a04a92844f12cf5f9a8fa04d2af65c9e46fe442098ee409a3a7022ea43f56767`.

| Source | Change | Full file | Added lines | Missed additions | Additions without a line counter |
| --- | --- | ---: | ---: | --- | --- |
| `apps/desktop/server.cjs` | modified | 60/60 | 26/26 | — | 12–13, 15, 18–20, 30–32, 37–39, 41–42 |
| `apps/studio/src/agent/module-authoring.ts` | new | 37/37 | 37/37 | — | 1–9, 11–12, 14–26, 29–31, 34–36, 39–42, 48, 50–52, 55, 57–60, 66, 70–73, 77–79, 82, 90 |
| `apps/studio/src/agent/module-revisions.ts` | new | 85/85 | 85/85 | — | 1–13, 24, 26–29, 31–33, 38–40, 50–52, 66–68, 73–76, 84–87, 91, 94, 96–98, 100–101, 103–106, 110, 127–128, 132, 139 |
| `apps/studio/src/agent/parity.ts` | modified | 6/6 | 0/0 | — | 159–164 |
| `apps/studio/src/agent/prompt.ts` | modified | 3/3 | 0/0 | — | 3, 7–9, 60–66, 118, 128–137 |
| `apps/studio/src/agent/tools-batch.ts` | modified | 67/67 | 1/1 | — | 9 |
| `apps/studio/src/agent/tools-health.ts` | modified | 83/83 | 1/1 | — | 14 |
| `apps/studio/src/agent/tools-performance.ts` | modified | 83/83 | 2/2 | — | 13 |
| `apps/studio/src/agent/tools-workbench.ts` | modified | 168/168 | 20/20 | — | 6–8, 15, 21, 25, 30–31, 136, 158, 161–162, 170 |
| `apps/studio/src/agent/tools.ts` | modified | 203/203 | 25/25 | — | 14–17, 49, 64–65, 340–341, 352 |
| `apps/studio/src/audio-clips.ts` | modified | 151/151 | 2/2 | — | 1 |
| `apps/studio/src/audio-work.ts` | modified | 421/421 | 5/5 | — | 22–24, 86–87, 92 |
| `apps/studio/src/audio/calibration.worker.ts` | modified | 16/16 | 3/3 | — | 1–2 |
| `apps/studio/src/audio/effect-placement.ts` | new | 29/29 | 29/29 | — | 1–5, 8–16, 21, 23–26, 30, 32–33, 41, 43–45, 47, 51–54, 60–62, 64–65 |
| `apps/studio/src/audio/expired-events.ts` | new | 25/25 | 25/25 | — | 1–10, 17, 21–24, 32, 34–38, 46, 48 |
| `apps/studio/src/audio/flow-fullscreen.ts` | new | 42/42 | 42/42 | — | 1–13, 18–20, 22–24, 28–31, 37–39, 42–43, 54–56, 60–62, 70, 72–75, 82–86 |
| `apps/studio/src/audio/flow-motion-input.ts` | new | 35/35 | 35/35 | — | 1–6, 11–13, 17, 22–29, 33, 37–38, 48, 52, 59–61 |
| `apps/studio/src/audio/flow-motion-prompt.ts` | new | 32/32 | 32/32 | — | 1–2, 8, 10–13, 26, 29–30, 33, 42, 45 |
| `apps/studio/src/audio/flow-motion.ts` | new | 55/55 | 55/55 | — | 1–13, 15–18, 20–21, 23–24, 29–31, 34–36, 43, 51, 56, 64–65, 67–70, 84, 86–89, 97–98 |
| `apps/studio/src/audio/health.ts` | modified | 54/54 | 2/2 | — | 7 |
| `apps/studio/src/audio/load.ts` | modified | 271/271 | 22/22 | — | 35–36, 246, 289, 300, 386 |
| `apps/studio/src/audio/module-router.ts` | modified | 303/303 | 70/70 | — | 8, 10, 12–13, 16, 31–32, 135, 154, 174, 177, 204, 226, 234–235, 288–289, 303, 350, 372, 429, 483–484, 489, 493, 499–501, 503–504, 510–511 |
| `apps/studio/src/audio/module-source.ts` | new | 78/78 | 78/78 | — | 1–22, 25–27, 30–32, 39, 45, 47–50, 55, 59, 68–71, 76–79, 81–83, 91–96, 103, 108, 112, 118–120, 123–124, 127–129, 133–136, 147–149 |
| `apps/studio/src/audio/offline-spans.ts` | modified | 87/87 | 32/32 | — | 5, 16, 22–28, 30, 43–45, 52–54, 61, 63–65, 68–69, 76, 111–112, 117, 140–142, 158–159, 169, 172 |
| `apps/studio/src/audio/render-watch.ts` | modified | 48/48 | 26/26 | — | 5, 123–126, 130–133, 138–141, 145–146, 153–157, 162–163, 172–173, 182, 184–185 |
| `apps/studio/src/audio/restore-channel.ts` | modified | 51/51 | 9/9 | — | 20, 36–38 |
| `apps/studio/src/audio/sessions.ts` | modified | 12/12 | 12/12 | — | 3, 5, 7–9, 51–52, 66–68, 83, 89–90, 92, 96, 99–101, 105–109, 111–114, 121–122, 136–137, 141 |
| `apps/studio/src/audio/sidechain-order.ts` | new | 26/26 | 26/26 | — | 1–11, 14–15, 19–20, 22–23, 29–32, 36–38, 43–44, 47, 49–51, 57–59 |
| `apps/studio/src/audio/signed-devices.ts` | new | 62/62 | 62/62 | — | 1–10, 12–14, 19–22, 31, 34–35, 39–40, 46, 49–51, 53–55, 59–62, 66, 72, 78, 80–84, 87–88, 96, 98–100, 110–111 |
| `apps/studio/src/audio/startup-pacing.ts` | modified | 39/39 | 5/5 | — | 58–59 |
| `apps/studio/src/audio/studio.ts` | modified | 1237/1237 | 146/146 | — | 24–35, 75, 255–257, 503, 505, 827–829, 832–834, 837–838, 841–843, 900, 906–907, 959–961, 1032, 1197, 1201, 1245–1246, 1248, 1260, 1334, 1366, 1397–1398, 1470, 1472–1475, 1484–1485, 1489–1491, 1499–1500, 1515, 1531, 1540, 1543–1545, 1611, 1649, 1651–1652, 1679, 1682 |
| `apps/studio/src/audio/surface-edits.ts` | new | 18/18 | 18/18 | — | 1–7, 11, 17, 20, 24–25, 31–32 |
| `apps/studio/src/bench/audition.ts` | new | 25/25 | 25/25 | — | 1–5, 11–13, 21, 23–27, 39, 41 |
| `apps/studio/src/builtin-projection.ts` | new | 39/39 | 39/39 | — | 1–8, 14–16, 22–25, 30–31, 33–35, 48, 56, 60, 63–64 |
| `apps/studio/src/demo.ts` | modified | 112/112 | 1/1 | — | 1 |
| `apps/studio/src/embedded-wasm.ts` | modified | 18/18 | 1/1 | — | 2 |
| `apps/studio/src/library.ts` | modified | 112/112 | 9/9 | — | 5, 10, 143 |
| `apps/studio/src/main.ts` | modified | 18/18 | 1/1 | — | — |
| `apps/studio/src/module-bytes.ts` | new | 45/45 | 45/45 | — | 1–4, 8, 10–11, 13–21, 38–41, 44, 49, 51–53, 61–65, 76 |
| `apps/studio/src/module-kind.ts` | new | 14/14 | 14/14 | — | 1–19, 22, 26–28, 32–34, 38–40, 42–45, 47–49, 51 |
| `apps/studio/src/module-source.ts` | modified | 16/16 | 5/5 | — | 1, 13–22, 27 |
| `apps/studio/src/modules.ts` | modified | 75/75 | 16/16 | — | 4, 12–13, 17–18, 36, 82, 94, 111 |
| `apps/studio/src/nostr/assets.ts` | modified | 121/121 | 23/23 | — | 4–5, 42–43, 45, 102, 143–145, 150, 154, 158, 160–162, 170–172, 213 |
| `apps/studio/src/nostr/derive.ts` | modified | 144/144 | 22/22 | — | 5, 30, 80, 84, 108–109, 117 |
| `apps/studio/src/nostr/discover.ts` | modified | 242/242 | 7/7 | — | 8, 11, 13, 24, 438–439, 446, 511 |
| `apps/studio/src/nostr/feed-items.ts` | modified | 60/60 | 0/0 | — | 7, 13 |
| `apps/studio/src/nostr/ledger.ts` | modified | 54/54 | 1/1 | — | 1 |
| `apps/studio/src/nostr/module-assets.ts` | new | 77/77 | 77/77 | — | 1–11, 14–16, 26, 28–30, 38, 40–42, 47–49, 51–53, 55, 60, 65–68, 70–73, 79, 91, 94–97, 108, 110–112, 124, 127 |
| `apps/studio/src/nostr/preview-reader.ts` | modified | 194/194 | 1/1 | — | — |
| `apps/studio/src/nostr/project-assets.ts` | modified | 130/130 | 6/6 | — | 8–9, 15–18, 23, 40, 198 |
| `apps/studio/src/nostr/publication-target.ts` | new | 39/39 | 39/39 | — | 1–8, 10–13, 22, 24–27, 38–43, 49, 53–55, 58–60, 70–71 |
| `apps/studio/src/nostr/publishing.svelte.ts` | modified | 279/279 | 8/8 | — | 412, 498 |
| `apps/studio/src/nostr/queue.ts` | modified | 378/378 | 7/7 | — | 1–2 |
| `apps/studio/src/nostr/social.ts` | modified | 83/83 | 1/1 | — | — |
| `apps/studio/src/project-change.ts` | modified | 24/24 | 1/1 | — | 2 |
| `apps/studio/src/project-info.ts` | modified | 40/40 | 1/1 | — | — |
| `apps/studio/src/song-file.ts` | modified | 168/168 | 49/49 | — | 7–9, 23, 25–26, 32, 76, 80–84, 92, 96–97, 102, 104–109, 118, 120 |
| `apps/studio/src/sound/studio.svelte.ts` | modified | 357/357 | 1/1 | — | 1, 650 |
| `apps/studio/src/starter.ts` | modified | 30/30 | 1/1 | — | 1 |
| `apps/studio/src/state.svelte.ts` | modified | 1194/1194 | 39/39 | — | 19–28, 109, 1386–1387, 1389–1391, 1473, 1476–1477, 1480, 1508, 1535 |
| `apps/studio/src/track-projection.ts` | modified | 32/32 | 9/9 | — | 1, 5–6 |
| `apps/studio/src/ui/Bench.svelte` | modified | 127/127 | 20/20 | — | 6–9, 27–28, 33, 69, 84, 201, 209 |
| `apps/studio/src/ui/BenchEditor.svelte` | new | 90/90 | 90/90 | — | 1–26, 35, 42–43, 49–51, 57–58, 70–72, 78–80, 82–84, 90, 92–94, 97–99, 106–108, 117–119, 129–130, 134, 138, 141, 144, 147–148, 153, 156–167 |
| `apps/studio/src/ui/ContextMenu.svelte` | modified | 84/84 | 16/16 | — | 23–24, 28–30, 40–41, 147 |
| `apps/studio/src/ui/menus.ts` | modified | 96/96 | 5/5 | — | 9 |
| `apps/studio/src/ui/nostr-state.ts` | modified | 34/34 | 3/3 | — | 4 |
| `apps/studio/src/ui/surface-placement.ts` | modified | 48/48 | 5/5 | — | 40 |
| `devices/acid/src/main.ts` | modified | 51/51 | 0/0 | — | 1 |
| `devices/bow/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/brass/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/brass/src/physics.ts` | modified | 160/160 | 14/14 | — | 265, 309, 315, 317–319 |
| `devices/breath/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/drums/src/main.ts` | modified | 36/36 | 0/0 | — | 1 |
| `devices/dust/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/fx-comp/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/fx-convolve/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/fx-delay/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/fx-eq/src/main.ts` | modified | 156/156 | 0/0 | — | 1 |
| `devices/fx-filter/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/fx-imager/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/fx-limit/src/main.ts` | modified | 100/100 | 0/0 | — | 1 |
| `devices/fx-reverb/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/fx-saturate/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/fx-saturate/src/processor.ts` | new | 1/1 | 1/1 | — | 1–3 |
| `devices/fx-squash/src/main.ts` | modified | 107/107 | 0/0 | — | 1 |
| `devices/fx-tape/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/fx-transient/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/gut/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/keys/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-amp/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-cluster/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-cwo/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-dbox/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-delay/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-digital/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-dimension/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-dna/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-drwave/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-dsynth/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-fazer/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-fm/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-grid/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-mother/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-nitro/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-phase/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-phone/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-pulse/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-punch/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-spring/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-string/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-terminal/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-vocoder/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/op1-voltage/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/piano/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/poly/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/prism/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/prism/src/surface/index.ts` | modified | 224/224 | 3/3 | — | — |
| `devices/prism/src/surface/kit.ts` | modified | 249/249 | 11/11 | — | 7, 44, 47–48, 71–73, 78 |
| `devices/sampler/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/skin/src/main.ts` | modified | 1/1 | 0/0 | — | 1 |
| `devices/torus/src/device.ts` | modified | 65/65 | 1/1 | — | 1, 18–20 |
| `devices/torus/src/instrument/app.tsx` | modified | 1614/1614 | 43/43 | — | 1, 864, 1480 |
| `devices/torus/src/instrument/stage.ts` | modified | 80/80 | 0/0 | — | — |
| `devices/torus/src/main.ts` | modified | 14/14 | 3/3 | — | 1, 15, 18 |
| `devices/torus/src/tilt.ts` | new | 17/17 | 17/17 | — | 1–9, 13, 19, 25–26, 30, 32 |
| `packages/cli/src/build.ts` | modified | 23/23 | 11/11 | — | 4, 15, 27–29, 32–35, 37–38, 41–48 |
| `packages/cli/src/deploy.ts` | modified | 96/96 | 26/26 | — | 23, 92, 103–107, 115, 119, 121–122 |
| `packages/cli/src/flow-deploy.ts` | new | 65/65 | 65/65 | — | 1–18, 24, 26–30, 41–45, 54–56, 58–60, 65–68, 73–77, 90–91, 93, 95–97, 101, 103–106, 120–121, 123 |
| `packages/cli/src/main.ts` | modified | 124/124 | 27/27 | — | 10, 36–37, 53–58, 60–67, 138, 150, 155–156 |
| `packages/cli/src/skills.ts` | modified | 20/20 | 0/0 | — | 8, 20, 22 |
| `packages/conformance/src/cli.ts` | modified | 18/18 | 1/1 | — | 10, 12 |
| `packages/conformance/src/flow-page.ts` | new | 85/85 | 85/85 | — | 1–30, 32–34, 37–42, 45–49, 60–61, 63–69, 71–72, 77–78, 83, 87, 94–97, 104–105, 110–112, 116–118, 121–122, 126–127, 135–136, 139–142, 147–149, 154, 156–158, 161–164, 169, 172–175, 182–183 |
| `packages/conformance/src/index.ts` | modified | 0/0 | 0/0 | — | 2–4 |
| `packages/conformance/src/report.ts` | modified | 32/32 | 2/2 | — | 5 |
| `packages/conformance/src/run.ts` | modified | 73/73 | 33/33 | — | 11, 27–28, 34–43, 54, 94, 98, 101, 111–113, 118–120, 144, 162–163 |
| `packages/device/src/block-renderer.ts` | new | 48/48 | 48/48 | — | 1–31, 39–43, 45–47, 49–51, 57–58, 63, 73, 77, 81, 85–86, 88–89, 92–93, 103–105 |
| `packages/device/src/conformance.ts` | modified | 258/258 | 141/141 | — | 1, 40–47, 54–55, 60, 65, 67–69, 118–132, 135–137, 141, 144, 148–151, 157–160, 165, 167, 171, 173, 185, 187, 189–190, 192–196, 199–200, 202, 223, 268, 270, 296, 298, 329, 331, 361, 363, 404, 406, 439, 441 |
| `packages/device/src/core.ts` | modified | 71/71 | 24/24 | — | 17–18, 152–157, 163, 202, 232, 237–239, 246, 253–255, 263, 266–267 |
| `packages/device/src/flow.ts` | new | 57/57 | 57/57 | — | 1–18, 22–25, 28–30, 35–37, 41–42, 45–46, 51, 55–56, 59, 63, 66–68, 70, 75–76, 85–86, 94–95, 99–100, 102–103, 109–110 |
| `packages/device/src/runtime.ts` | modified | 37/37 | 1/1 | — | 3–4, 6 |
| `packages/device/src/surface.ts` | new | 9/9 | 9/9 | — | 1–30, 40–41 |
| `packages/engine/src/bus-input.ts` | new | 4/4 | 4/4 | — | 1–4, 6, 10–12 |
| `packages/engine/src/project-validation.ts` | modified | 91/91 | 9/9 | — | 55–56, 61–62, 72 |
| `packages/engine/src/project.ts` | modified | 59/59 | 0/0 | — | 58–65, 69, 71–74 |
| `packages/engine/src/routing.ts` | modified | 204/204 | 16/16 | — | 19, 433–434, 437–438, 453, 457, 468 |
| `packages/engine/src/sidechain.ts` | modified | 59/59 | 9/9 | — | 43–44, 63–64, 71–75 |
| `packages/host/src/archive.ts` | new | 11/11 | 11/11 | — | 1–9, 11–12, 18–20, 22–25, 30 |
| `packages/host/src/artifact-fetch.ts` | new | 35/35 | 35/35 | — | 1, 3, 7–8, 21–22, 24–27, 31, 35–38, 48, 51–52, 54 |
| `packages/host/src/artifact-verdict.ts` | new | 13/13 | 13/13 | — | 1–13, 15–16, 20, 22–25, 31, 34, 36 |
| `packages/host/src/artifact.ts` | new | 5/5 | 5/5 | — | 1–3, 9 |
| `packages/host/src/authoring.ts` | new | 3/3 | 3/3 | — | 1–7, 10–11, 13–24 |
| `packages/host/src/build-devices.ts` | new | 20/20 | 20/20 | — | 1–18, 20–21, 25–36, 38–42, 45, 50–52, 55, 62, 64–69 |
| `packages/host/src/build.ts` | new | 8/8 | 8/8 | — | 1–10, 13–17, 20–23, 25–29, 33–34 |
| `packages/host/src/bundle-boundary.ts` | new | 17/17 | 17/17 | — | 1–18, 22–23, 26–28, 31, 36–40, 42–44, 49, 51–54 |
| `packages/host/src/device-flow.ts` | modified | 217/217 | 150/150 | — | 1–8, 11, 13–14, 16–17, 21–22, 30–34, 36, 40–41, 44–46, 55–59, 61–64, 69–71, 77–78, 84, 87, 89–90, 94–96, 104, 107, 117, 151–152, 155, 158, 161, 165–166, 170–171, 175, 178–181, 183, 186–188, 191–192, 215, 218, 223–225, 232, 235–237, 250, 268, 277, 286, 291–293, 324–326, 330, 333, 366, 396 |
| `packages/host/src/device-handle.ts` | modified | 63/63 | 55/55 | — | 1–10, 12–16, 20, 24–31, 38–40, 46–50, 56, 61–64, 68–74, 78–79, 83–84, 91–92, 94, 102–103, 105, 109, 115, 117, 122, 124–126, 136, 138, 147, 161, 164 |
| `packages/host/src/device-payload.ts` | modified | 26/26 | 20/20 | — | 1–3, 15–17, 27–29, 34–36, 40–44, 50, 55 |
| `packages/host/src/device-registration.ts` | new | 76/76 | 76/76 | — | 1–52, 63, 67–87, 89–91, 94–96, 106–108, 113–116, 119, 125, 132, 149, 156, 161, 164–165, 168, 170–171, 175–176 |
| `packages/host/src/device-samples.ts` | new | 42/42 | 42/42 | — | 1–7, 9–11, 14, 17–18, 20, 22–24, 27–29, 34–36, 42, 51–53, 61, 64, 72–73 |
| `packages/host/src/device-trial.ts` | new | 33/33 | 33/33 | — | 1–26, 30, 34, 36–38, 51, 53, 55–58, 67, 69, 73 |
| `packages/host/src/flow-instrument.ts` | new | 30/30 | 30/30 | — | 1, 3–7, 10–12, 20–22, 24–30, 36, 39, 42–44, 55–59 |
| `packages/host/src/flow-mount.ts` | new | 45/45 | 45/45 | — | 1–24, 27, 31, 37–38, 40, 42, 44, 46–50, 65, 70, 76, 78–79, 85–86, 89–91 |
| `packages/host/src/flow-placement.ts` | new | 11/11 | 11/11 | — | 1–5, 7–10, 14–18, 25, 27 |
| `packages/host/src/flow-processor.ts` | new | 133/133 | 133/133 | — | 1–32, 34–38, 40, 44, 47–49, 51, 55–56, 62, 66–67, 72–76, 81, 85–87, 91–93, 102, 109, 112–114, 118–122, 133, 135, 138–141, 149–152, 159, 163–164, 172, 175–177, 188, 191–193, 196–197, 209–210, 216, 220–222, 224–226, 231–232, 235–238, 241–242, 244 |
| `packages/host/src/flow-queue.ts` | new | 52/52 | 52/52 | — | 1–6, 13–19, 22–26, 38–42, 46, 48–49, 51, 61, 64–66, 71–74, 86–89, 92–93 |
| `packages/host/src/flow-surface-input.ts` | new | 41/41 | 41/41 | — | 1–6, 8–11, 13–22, 25–27, 31–36, 39–40, 50–51, 54, 62, 65, 68, 73, 78, 81 |
| `packages/host/src/flow-surface.ts` | new | 112/112 | 112/112 | — | 1–16, 26, 29, 32, 37, 42–46, 57, 60–63, 67–71, 82, 85, 87–88, 99–100, 105, 110–112, 124–125, 127, 132, 134, 137–140, 144, 159–160, 164, 167, 170–171, 173, 175 |
| `packages/host/src/history-releases.ts` | new | 4/4 | 4/4 | — | 1–7, 9–165 |
| `packages/host/src/history-store.ts` | new | 34/34 | 34/34 | — | 1–5, 7–10, 18, 22–23, 25–27, 34–37, 39, 47–50, 54, 60 |
| `packages/host/src/index.ts` | modified | 292/292 | 89/89 | — | 1, 4, 6, 8, 10, 12–20, 26–30, 43, 125, 128–131, 143, 155–157, 161–163, 169, 172–173, 178, 188, 194, 209, 226, 229, 234–236, 243, 272, 284–285, 298–299, 315–316, 482, 485 |
| `packages/host/src/napplet-adapter.ts` | new | 20/20 | 20/20 | — | 1–7, 12, 16–20, 22, 30–31, 37–38 |
| `packages/host/src/pcm.ts` | modified | 7/7 | 4/4 | — | 1–2 |
| `packages/host/src/protocol-selection.ts` | new | 16/16 | 16/16 | — | 1–12, 15–17, 24–28, 37–38 |
| `packages/host/src/resolve.ts` | modified | 97/97 | 36/36 | — | 1–5, 11–14, 17, 19, 42, 46, 93–94, 97, 99, 108, 183 |
| `packages/host/src/runtime-device-flows.ts` | modified | 67/67 | 17/17 | — | 1–3, 10–11, 36, 40–42, 45–47, 50–51 |
| `packages/host/src/runtime-sink-worker.ts` | modified | 13/13 | 1/1 | — | 1 |
| `packages/host/src/sink-chain-request.ts` | modified | 33/33 | 11/11 | — | 1–2, 47–49, 55, 57–58, 60–62 |
| `packages/host/src/sink-frame.ts` | modified | 33/33 | 5/5 | — | 3, 7, 17–18, 27, 33, 55, 57, 60–61, 74 |
| `packages/host/src/sink-reconnect.ts` | modified | 40/40 | 13/13 | — | 1, 17–19, 25, 32, 34–36, 42, 45 |
| `packages/host/src/sink-worker-core.ts` | modified | 145/145 | 5/5 | — | 22–24, 27–28, 120 |
| `packages/host/src/verification-wasm.ts` | modified | 2/2 | 1/1 | — | 1–2 |
| `packages/host/src/verification.ts` | modified | 58/58 | 2/2 | — | 2–3 |
| `packages/host/src/worker-protocol.ts` | modified | 26/26 | 0/0 | — | 12 |
| `packages/nostr/src/index.ts` | modified | 0/0 | 0/0 | — | 6 |
| `packages/nostr/src/items.ts` | modified | 121/121 | 1/1 | — | 1 |
| `packages/nostr/src/module-publication.ts` | new | 40/40 | 40/40 | — | 1–6, 9–20, 26–27, 31–33, 37–40, 45, 49–51, 59, 66–69, 77 |
| `packages/nostr/src/parse.ts` | modified | 23/23 | 1/1 | — | 5–6 |
| `packages/nostr/src/queries.ts` | modified | 102/102 | 7/7 | — | 5, 73 |
| `packages/nostr/src/releases.ts` | modified | 88/88 | 0/0 | — | 1 |
| `packages/nostr/src/social.ts` | modified | 225/225 | 7/7 | — | 4, 164, 391 |
| `packages/nostr/src/web-selector.ts` | new | 7/7 | 7/7 | — | 1–2, 4–7, 12–15, 18 |
| `packages/nostr/src/wire.ts` | modified | 79/79 | 0/0 | — | 14 |
| `packages/protocol/src/audio-flow-fields.ts` | new | 15/15 | 15/15 | — | 1–2, 6–8, 10–11, 14–16, 18–20, 22–24, 30, 32–34, 36 |
| `packages/protocol/src/audio-flow-host.ts` | new | 44/44 | 44/44 | — | 1–10, 13, 17–19, 23–29, 44, 46–52, 57–59, 63–67, 82 |
| `packages/protocol/src/audio-flow-native.ts` | new | 56/56 | 56/56 | — | 1–11, 28, 32, 35–39, 44, 47–52, 65–66, 72, 74–77, 89 |
| `packages/protocol/src/audio-flow-pcm.ts` | new | 29/29 | 29/29 | — | 1–2, 5–6, 8–10, 12–14, 17–19, 21–25, 28–30, 33, 35–38, 45, 47–50, 53–55, 60, 62–64, 68 |
| `packages/protocol/src/audio-flow-reports.ts` | new | 47/47 | 47/47 | — | 1–6, 8–11, 17–18, 23, 27, 29, 34, 36–38, 42, 48, 50, 58, 61, 64–66, 72–77, 81 |
| `packages/protocol/src/audio-flow-samples.ts` | new | 61/61 | 61/61 | — | 1–10, 13–14, 16–17, 19–21, 25–27, 29–31, 36–38, 45–48, 56–59, 61, 65–67, 69–71, 78, 80–82, 87–89, 105, 111–112 |
| `packages/protocol/src/audio-flow-signals.ts` | new | 53/53 | 53/53 | — | 1–18, 20–22, 28–30, 34–36, 39, 42, 46, 50–53, 55–57, 67, 69–72, 79, 82, 85, 88, 91, 94, 97, 101–104, 107 |
| `packages/protocol/src/audio-flow-spans.ts` | new | 78/78 | 78/78 | — | 1–5, 17–20, 25–26, 28–33, 37, 39–42, 44–47, 51–54, 58–61, 63–65, 67–70, 75–79, 87, 89–91, 95–99, 106–107, 111, 113–116, 118–123, 138, 140–142, 145–149, 156 |
| `packages/protocol/src/audio-flow-surface.ts` | new | 38/38 | 38/38 | — | 1–38, 43, 47–49, 51–53, 55–57, 61, 66–68, 70–72, 79–82, 94, 96–98, 102 |
| `packages/protocol/src/audio-flow-tempo.ts` | new | 44/44 | 44/44 | — | 1–6, 12–13, 15–16, 18–24, 28, 30–34, 40–42, 48, 50–54, 65–69, 80–81, 84 |
| `packages/protocol/src/audio-flow.ts` | new | 97/97 | 97/97 | — | 1–7, 9–14, 18–20, 30–33, 39–42, 51, 54, 58–62, 69, 72–74, 79, 84–86, 89–92, 105, 107–109, 114–117, 129, 131–133, 137–139, 142–145, 155–158, 164 |
| `packages/protocol/src/index.ts` | modified | 172/172 | 0/0 | — | 2, 4, 47–57 |

The Web totals include the SINE script embedded in the Workbench template. Strict QuickJS measured 29/29 script lines. Original and instrumented guests returned identical state and stereo samples.

## Application asset generators

Source inventory SHA-256 `d63f523ceb8443a3c871fd49ca7343cc7959b7df186c6edc222e7c5799912e0b`.

| Source | Change | Full file | Added lines | Missed additions | Additions without a line counter |
| --- | --- | ---: | ---: | --- | --- |
| `apps/studio/vite.config.ts` | modified | 5/5 | 5/5 | — | 2–3, 6, 8–10, 14–17, 20 |
| `flow-guests/build.mjs` | new | 22/22 | 22/22 | — | 1–7, 13–16, 22–25, 28–32, 34–35, 42, 45–48, 50–51 |
| `scripts/build-devices.mjs` | modified | 23/23 | 7/7 | — | 1, 6–7, 10, 32–33, 44, 48 |
| `scripts/build-flow-guests.mjs` | new | 36/36 | 36/36 | — | 1–9, 17–18, 28, 30–36, 42, 44–45, 48–51, 55–65 |
| `scripts/device-registry.ts` | modified | 16/16 | 3/3 | — | 1, 4–5, 7–20, 23–24 |
| `scripts/flow-source.mjs` | new | 25/25 | 25/25 | — | 1–5, 7–8, 10–14, 18–20, 26, 28–31, 40, 43, 45–46, 50 |

## Engine and desktop Rust

Source inventory SHA-256 `c60e91b0aa10518520ca29390c199770881bd5221222819ac539633fe2890675`.

| Source | Change | Full file | Added lines | Missed additions | Additions without a line counter |
| --- | --- | ---: | ---: | --- | --- |
| `rust/planner/src/automation.rs` | modified | 210/210 | 51/51 | — | 63–65, 68, 70, 76, 109–117, 124, 127–128, 133, 160, 163–164, 168, 170, 176, 245, 330–331, 335, 337 |
| `rust/planner/src/clock.rs` | modified | 266/266 | 122/122 | — | 6, 26–28, 35, 54–55, 61–62, 68, 73, 77–79, 81–84, 90, 114–116, 211, 215, 223–225, 232, 242, 244, 248–249, 256, 258–259, 262, 281, 283, 287, 289, 296–297, 356 |
| `rust/planner/src/follow.rs` | modified | 137/137 | 1/1 | — | — |
| `rust/planner/src/notes.rs` | modified | 111/111 | 9/9 | — | 48, 71–73 |
| `rust/planner/src/score.rs` | modified | 141/141 | 5/5 | — | — |
| `rust/planner/src/tests/automation_boundary.rs` | new | 0/0 | 0/0 | — | 1–181 |
| `rust/planner/src/tests/mod.rs` | modified | 0/0 | 0/0 | — | 5, 8–9, 11 |
| `rust/planner/src/tests/projection.rs` | new | 0/0 | 0/0 | — | 1–195 |
| `rust/planner/src/tests/resume.rs` | new | 0/0 | 0/0 | — | 1–360 |
| `rust/planner/src/tests/subticks.rs` | new | 0/0 | 0/0 | — | 1–345 |
| `rust/planner/src/timeline.rs` | modified | 156/156 | 10/10 | — | 100, 102, 124–126 |
| `rust/planner/src/torus.rs` | modified | 116/116 | 25/25 | — | 4, 41–48, 52, 56 |
| `rust/planner/src/track.rs` | modified | 145/145 | 7/7 | — | 34–39, 41, 46, 91–93 |
| `rust/planner/src/transport.rs` | modified | 349/349 | 18/18 | — | 122–123, 127, 129, 131, 133, 137 |
| `rust/planner/src/window.rs` | modified | 394/394 | 150/150 | — | 5, 90, 92, 98–99, 107–108, 113, 115, 122, 140–142, 144–145, 197, 199, 214–216, 222, 230, 232, 301, 326–327, 359–360, 369–370, 378, 382, 384 |
| `rust/routing/src/block.rs` | modified | 163/163 | 55/55 | — | 8–11, 62, 64, 101, 173, 175, 177–180, 195, 197–198, 202, 204, 213, 241, 243 |
| `rust/routing/src/delay.rs` | modified | 46/46 | 7/7 | — | 62 |
| `rust/routing/src/graph.rs` | modified | 156/156 | 23/23 | — | 1–8, 26–27, 32, 37–38, 45, 80, 170, 219–220 |
| `rust/routing/src/lib.rs` | modified | 0/0 | 0/0 | — | 4, 11 |
| `rust/routing/src/planes.rs` | new | 86/86 | 86/86 | — | 1–23, 25, 27, 29, 31, 35, 39–40, 46–47, 58, 61, 63–67, 88–117, 119, 126, 128, 132, 139, 147, 152, 156–158, 166 |
| `rust/routing/src/topology.rs` | modified | 140/140 | 17/17 | — | 1, 133, 135, 146–147, 154, 158, 175–176, 181–182 |
| `rust/verification/src/lib.rs` | modified | 53/53 | 41/41 | — | 1–6, 16–18, 20, 35–36, 43–49, 59–60, 63, 65–66, 75, 77–78, 86 |
| `rust/verification/src/selection.rs` | new | 65/65 | 65/65 | — | 1–3, 7–19, 29, 31, 40, 45, 51, 63, 66, 71, 73–74, 88–89, 92, 94, 96 |
| `rust/verification/src/stdio.rs` | modified | 34/34 | 12/12 | — | 1, 37, 41–42, 45 |
| `rust/verification/src/wasm.rs` | modified | 27/27 | 24/24 | — | 1, 3–5, 40, 42, 48–49, 52–53 |

## FLOW processors

Source inventory SHA-256 `09f64ba24fdc802b501b86ff5d7f8132917d3667cce1d4a7c67a9a50da34b3d3`.

| Source | Change | Full file | Added lines | Missed additions | Additions without a line counter |
| --- | --- | ---: | ---: | --- | --- |
| `flow-guests/acid/src/lib.rs` | new | 81/81 | 81/81 | — | 1–31, 33, 72, 74, 91, 98, 102, 106, 109, 112, 115, 117, 121, 125–127 |
| `flow-guests/acid/src/surface.rs` | new | 78/78 | 78/78 | — | 1–23, 27, 31, 35, 44, 47–48, 52, 55, 64–65, 74–75, 80–81, 86, 88, 90–91, 95, 101, 106, 108 |
| `flow-guests/acid/src/voice.rs` | new | 215/215 | 215/215 | — | 1–14, 22, 27–28, 32, 38, 40, 42, 50, 52, 54–62, 77, 80, 93–142, 175, 177, 190, 192, 205, 207, 209, 216, 218, 228–230, 248, 257–258, 260, 262, 274, 286, 288, 290, 297, 303–304, 311, 313, 322, 324–325, 329 |
| `flow-guests/device/src/controls.rs` | new | 95/95 | 95/95 | — | 1–4, 8–18, 29, 33, 37, 41, 45, 49, 54–55, 63, 67, 72–76, 85, 89, 91, 97, 103, 106, 113, 115, 117, 127, 134, 137 |
| `flow-guests/device/src/lib.rs` | new | 78/78 | 78/78 | — | 1–30, 32–33, 41–80, 88, 91–92, 103–105, 115, 127, 132, 140, 145–146, 150–151, 156, 158, 160–161 |
| `flow-guests/device/src/panel.rs` | new | 28/28 | 28/28 | — | 1–15, 22, 30, 36 |
| `flow-guests/device/src/render.rs` | new | 157/157 | 157/157 | — | 1–8, 12, 16, 22, 32, 36, 38–40, 43, 45, 48, 53, 60, 65, 80, 92, 99, 103, 105, 127, 130, 133, 140–145, 151–152, 173, 176–177, 196 |
| `flow-guests/device/src/surface.rs` | new | 49/49 | 49/49 | — | 1–13, 19, 23–24, 28, 30, 33, 35, 37–41, 46, 49–54, 58, 64, 71, 77, 83, 87 |
| `flow-guests/saturate/src/drive.rs` | new | 116/116 | 116/116 | — | 1–6, 13, 17, 21–31, 41, 47, 49, 51, 57, 59, 63–83, 102, 104, 106, 110–111, 116, 118, 126, 130, 138, 142, 146, 161, 176 |
| `flow-guests/saturate/src/filter.rs` | new | 83/83 | 83/83 | — | 1–19, 30, 32, 36, 39–41, 50, 53–62, 71, 73, 80–81, 87–89, 96, 102–103, 106–114, 133, 140 |
| `flow-guests/saturate/src/lib.rs` | new | 84/84 | 84/84 | — | 1–21, 32, 40, 49–72, 74, 99, 101, 113, 124, 128, 132, 139–141 |
