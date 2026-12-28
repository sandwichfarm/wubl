# Standalone FLOW in the Rust Studio draft

[Wubl #208](https://github.com/sandwichfarm/wubl/pull/208) builds on the Rust port in [#196](https://github.com/sandwichfarm/wubl/pull/196). The reviewed application is [5c79ae02](https://github.com/sandwichfarm/wubl/commit/5c79ae02247a9dfc27625b35f79a3ab7547bf27c) with [standalone FLOW 09d139f5](https://github.com/sandwichfarm/flow/commit/09d139f5f88992b489c5cd81d57917817d850266) from [FLOW #1](https://github.com/sandwichfarm/flow/pull/1). The documents here describe the 28 December 2026 integration. Subsequent documentation commits leave the measured source and dependency pin in place.

**Integration delivered for review. Release rejected.** The current guests, signed projects and mixed graphs passed local verification. In the [one application pass](measured.md), 17/18 integrated playbacks verified. Every project exceeded the editor budget and the packaged input test lost startup work. Studio exports were faster than Rust + INC, but River exports were still slower. No project pair qualified. [Linux CI](verification.md#linux-ci-and-wubl-live) also reported failures.

## What changed

- The [integration record](reconciliation.md) follows all five processing changes through the newer draft. The Rust engine, direct output, checked ownership transfer, isolated frames, private Wasm memory and mixed graphs remain. INC-only HTML can use a restricted adapter in its own frame. Standalone FLOW carries the processing.
- Existing projects retain the original HTML by digest. A signed attachment is verified before execution. An edited copy cannot stand in for the signed device. A valid older copy takes precedence over a later discovery result. A new explicit LOAD can still update the library.
- A current guest can save and restore 131,072 UTF-16 units, including non-Latin-1 text. Incompatible, stale and oversize transfers fail within the same request and allocation bounds. Archived guests retain the SDK that their bytes contain.
- Input cancellation now revokes a late permission result. Stopped or recovering devices lose access to stale controls and samples. Offline scheduling keeps the draft’s bounded refill. The [editor change](https://github.com/sandwichfarm/wubl/commit/690a2758560d052e94ecd13f4a20b1ea3814318d) captures scroll before replacing the sidebar. The 8 ms requirement continues to apply to every switch, including the first.
- The [failure ledger](failures.md) maps the 44 old test failures and three unhandled rejections to present lifecycle, recovery, ownership and refusal checks. The independent replay matched all 47 entries to 53 distinct assertions.

## How to read the evidence

| Question | Record |
|---|---|
| Which requirements were checked, and what remains open? | [29 decisions and six integration changes](requirements.md) |
| What ran in browsers, the local Mac package and Live? | [Verification, coverage and independent review](verification.md) |
| What exactly ran in the application comparison? | [Rules and identities](registration.md) and [all 54 scheduled positions](registration.json) |
| Did the integrated product qualify? | [Application measurements and exclusions](measured.md) |
| How can I recheck the numbers and the observer code? | [Offline replay procedure](replay.md), [prior ledger](prior/) and [integrated ledger](integrated/) |
| What did the earlier isolated iframe trial establish? | [Frozen 284ed64b results](historical.md). Transport inconclusive, product rejected. |

The browser destination was muted. The packaged desktop driver used a simulated audio clock. Virtual input and offline renders exercise correctness and scheduling. These checks do not establish acoustic quality, physical device latency or sustainable capacity. The application measures iframe processing. Separate functional checks cover Wasm and mixed graphs.
