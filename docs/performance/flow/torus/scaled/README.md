# Trusted Torus input and native delivery in full Chromium

[Qualification](../README.md) · [Earlier click diagnostics](../guard-compare/README.md) · [Replay](../REPLAY.md#replay-the-scaled-chromium-checks) · [File hashes](../inventory.json)

**Both builds completed the same controls and returned audio blocks in full Chromium.** The [completed pair](./site-receipt-2026-12-26T12-00-06.069Z.json) observed no visible current event at the native send call in either build. Guarded W4 also hid all ten UI events from the legacy `window.event` property. The intended handlers still received the trusted inputs. The earlier attempts remain separate failures.

These are functional observations on the W3 and W4 Studio distributions. Each arm ran in its own headless Chromium 159.0.8154.6 process with Playwright 1.65.1 and Node 26.14.0 on the [qualification machine](../REPLAY.md#identity). Each used the full Chromium channel, a 1440 × 900 viewport, Shift activation, muted browser, silent final output, local static files and blocked service workers. The transport was stopped for the edits. Studio continued to render for live audition. The launchers checked both complete 328-file distribution hashes, the 287-asset hashes and the exact mounted Torus document digest.

## Four paired attempts on 26 December 2026 UTC

| Start | Sources | Outcome and limits |
| --- | --- | --- |
| [11:45:34](./receipt-2026-12-26T11-45-34.700Z.json) | [First launcher](../source/scaled/first-attempt/run.mjs.txt) and [input adapter](../source/scaled/first-attempt/dispatch.mjs.txt) | W3 passed both hit tests at (783, 857). Neither control nor frame recorded a click. Its route remains unknown. W4 moved from a 175.405 × 110 preview to a 371.541 × 233 card between checks. The change from (1351, 167) to (783, 857) prevented the click. Both attempts ended before any valid input or native privacy sample. |
| [11:49:49](./receipt-2026-12-26T11-49-49.742Z.json) | [Second launcher](../source/scaled/second-attempt/run.mjs.txt) and [routing change](../source/scaled/second-attempt/routing.mjs.txt) | Both arms completed the controls, tuning echo, undo and zoom. Both exceeded the 16 s wait for the guest observer to count a native return. A running context and streaming device alone could not show that work was reaching the host. |
| [11:55:34](./receipt-2026-12-26T11-55-34.796Z.json) | [Third launcher](../source/scaled/third-attempt/run.mjs.txt) and [independent counters](../source/scaled/third-attempt/delivery.mjs.txt) | Both arms completed the controls and failed the same wait. The host received and Studio accepted 1,500 additional native Torus blocks in each arm during the wait. The guest observer was installed too late to count them. Its zero counts leave privacy at the send operation unresolved. |
| [12:00:06](./site-receipt-2026-12-26T12-00-06.069Z.json) | [Final launcher](../source/scaled/site/site-run.mjs.txt), [journey](../source/scaled/site/site-journey.mjs.txt) and [call observer](../source/scaled/site/native-site.mjs.txt) | Both arms completed all checks with the original owner. The independent Chromium observation sampled the native call directly. The original guest prototype counter still read zero. |

## Pointer and keyboard evidence

The [geometry check](../source/scaled/site/geometry.mjs.txt) applies the actual displayed width and height of the iframe to the center of the guest control. It rounds the result to a host pixel. The host hit must be the same connected frame, and the inverse point must resolve to the original guest control. The check rejects clipping, covers, unexpected transforms and owner changes. On both completed arms the first click at (783, 857) reached the pinned `add-sphere` button with a trusted guest click at (994, 705).

After the first pair the [routing check](../source/scaled/site/routing.mjs.txt) recorded the placement across four parent animation frames before each action. The last two samples must agree in the intended slot. A real mouse move must arrive on the target. After two guest animation frames the test checks both coordinate systems again. [The adapter](../source/scaled/site/site-dispatch.mjs.txt) sends a Playwright mouse click with a 40 ms separation between down and up only after those checks pass. No forced click, DOM click or retry follows a miss. The element and whole-frame listeners count eight trusted clicks and two arrow keys. The range setup uses Playwright fill and contributes no trusted input count.

Sphere, triangle and box order, merging, size, volume, bell voice, the grid change from 12 to 13 and back, the host tuning echo, undo and zoom all passed. Both arms kept a single opaque, sandboxed Torus frame and window, frozen API and blocked capabilities. There was no page error or denied request. The earlier locator timeouts remain on record under [Wubl #228](https://github.com/sandwichfarm/wubl/issues/228).

## Why delivery appeared to stop

In the third pair the [installation marker](../source/scaled/third-attempt/delivery.mjs.txt) found two scripts and an existing FLOW API in both frames. [FLOW binds the port method](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/channel.ts#L57-L61) before [exposing the API](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/bootstrap.ts). Installing the [original prototype observer](../source/paired/observe.mjs.txt) after binding leaves the bound method unchanged. This explains the discrepancy in the third pair. The second pair had no installation marker.

| Third pair, same 16 s wait | Native returns at host | Studio-accepted blocks | Guest prototype counter | Lost blocks | Audio restarts |
| --- | ---: | ---: | ---: | ---: | ---: |
| W3 | 184 → 1,684 | 184 → 1,684 | 0 → 0 | 0 | 0 |
| W4 | 172 → 1,672 | 172 → 1,672 | 0 → 0 | 0 | 0 |

The host counts native returns on the actual Torus handoff through a passive listener. The listener never starts, posts to or closes the port. It retains neither the endpoint nor audio. Studio's [accepted-block count](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/apps/studio/src/audio/module-router.ts#L506-L510) provides a separate check. A single handoff and advancing audio and scheduler positions were observed in both arms.

## Independent observation at the native call

The final pair compared the exact mounted inline program with the Chromium script. Both had SHA-256 `00b52db80d557b17e6826e8fd54fe20e515f629b2b313e1a097becfe07e04311` and embedded the same generated FLOW bootstrap `2b07799d68c1e95994364196012446d8bcb95b474eb7f9bffb5f3c2fd133def6`. The unique native send call had zero-based line 2 and column 16239. A conditional breakpoint there sampled only current event visibility and returned false. It read no callback arguments, message contents or private port. No debugger pause, sampling error or visible current event was recorded there.

| Completed pair | Call visits before and after the edits | Native returns at host, mount through final wait | Studio-accepted blocks over the host interval | Visible UI events | Event mask locked |
| --- | ---: | ---: | ---: | ---: | --- |
| W3 deferred | 11 → 288 | 96 → 462 | 96 → 462 | 10 | No |
| W4 guarded | 9 → 273 | 122 → 469 | 122 → 469 | 0 | Yes |

Call visits count attempted sends. The host and Studio counts cover longer intervals and are independent totals. They provide no per-request correlation. The debugger and input observers change execution costs. This pair does not establish a performance advantage, audible output, uninterrupted playback, a cold-start success rate, full visual equivalence or isolation against every possible guest. The [uninstrumented first-frame check](../w4-clean/README.md) addresses a different question.

The four source revisions are byte copies. The three failure receipts replace the local path of the shared journey with `<guard-compare>` in two error traces per receipt. All other fields are preserved. The last receipt is a byte copy. [The inventory](../inventory.json) gives the published hashes and the original hashes for the three path substitutions.
