# Warm Wasm buffer moves

A 512-frame stereo Acid block crossed the direct or metered mailbox with **one 4,096-byte PCM copy**. Saturate needed **two**, one in and one out. The interpreter copied the same PCM once more in each direction. Reusing the spent main carrier saved an output allocation on every insert. It still took a copy to get the result out of private memory.

This untimed Node check covers [Wubl W8](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4) with [FLOW f40b3873](https://github.com/sandwichfarm/flow/commit/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e). See the [ownership inventory](../../ownership.md) for graph and sink work and the [verification index](../README.md) for application checks.

## One warm request and result

Every triple below counts **main / auxiliary / result**. Each unit represents one 4,096-byte plane, 1,024 Float32 samples at 48 kHz. Explicit copies sum the JavaScript mailbox writes and the interpreter's nested moves. Port transfers and logical structured clones are separate. Every row had one Work post and one Result post.

| Execution | Shape | JS copies | Nested copies | Explicit PCM bytes | Transfers | Clones | Fresh carrier bytes |
|---|---|---|---|---:|---|---|---:|
| Direct | Acid source | 0/0/1 | 0/0/0 | 4,096 | 0/0/1 | 0/0/0 | 4,096 |
| Direct | Saturate insert | 1/0/1 | 0/0/0 | 8,192 | 1/0/1 | 0/0/0 | 0 |
| Direct | Two-plane control | 1/1/1 | 0/0/0 | 12,288 | 1/0/1 | 0/1/0 | 0 |
| Metered | Acid source | 0/0/1 | 0/0/0 | 4,096 | 0/0/1 | 0/0/0 | 4,096 |
| Metered | Saturate insert | 1/0/1 | 0/0/0 | 8,192 | 1/0/1 | 0/0/0 | 0 |
| Metered | Two-plane control | 1/1/1 | 0/0/0 | 12,288 | 1/0/1 | 0/1/0 | 0 |
| Interpreter | Acid source | 0/0/1 | 0/0/1 | 8,192 | 0/0/1 | 0/0/0 | 4,096 |
| Interpreter | Saturate insert | 1/0/1 | 1/0/1 | 16,384 | 1/0/1 | 0/0/0 | 0 |
| Interpreter | Two-plane control | 1/1/1 | 1/1/1 | 24,576 | 1/0/1 | 0/1/0 | 0 |

**Neither guest declares a sidechain.** The [Wubl profile](../../../../../packages/protocol/src/audio-flow.ts#L74-L85) rejected every attempted sidechain before dispatch. Both Saturate inputs remained attached. The separate control submits a map with a second full plane directly to the FLOW session, below profile admission. [Saturate checks its extent and ignores its samples](../../../../../flow-guests/device/src/render.rs#L33-L65). The borrowed auxiliary remained attached and unchanged, and the receiver got distinct storage with identical bytes. This tests two-input transport only. No supported two-input Wubl Wasm device or sidechain DSP performance follows from those rows.

## What the counters saw

- [Studio's binding](../../../../../packages/host/src/flow-mount.ts#L49-L61) supplies an independent application pin for reviewed builds. The peer checks the two registries and digest, then invokes [worker admission](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wasm/engine.ts#L40-L69). Direct uses the current pin. Metered withholds that pin and uses the verifier's rewritten version of exactly the same bytes. Interpreter is an [explicit FLOW option](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wasm.ts#L103-L123). W8 does not request it.
- Nine fresh bindings each opened, configured and processed four blocks. After two primes, the peer checked consecutive event-free blocks starting at 1,024 and 1,536 frames. It required equal counts, distinct nonzero output blocks, matching per-guest PCM hashes across policies and matching Saturate hashes with and without the auxiliary. The real session recovered all 51 credits each time.
- The peer checks transfer lists, detachment, receiver identities and input hashes. Inside synchronous [mailbox processing](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wasm/work.ts#L75-L105) it counts Uint8Array constructors, set, slice and padding fills. There were no constructor copies or slices. Direct and metered made one result view. The interpreter made two views including a 4,259,864-byte staging view over existing memory. Profile scans, DSP writes, destination clearing and the probe's own snapshots are outside these copy counts.
- A local, in-process Node inspector checks the loaded meter's SHA-256, then watches two memory.copy instructions in the unmodified binary. Offset 84,490 copied the [combined request](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/crates/flow-meter/src/processor.rs#L76-L100) once. Offset 98,143 copied the [result](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/crates/flow-meter/src/bridge.rs#L43-L48) once. The probe reads destination, source and length from the operand stack and verifies complete packet and result bytes at the observed addresses. A combined ingress counts once per plane it contains. The source's 48-byte ingress contains no PCM.

Every request starts with a 24-byte prefix. Metadata and padding were written once per block. The following byte counts include the prefix in the packet column. Only the interpreter also moved that packet into nested memory.

| Warm case | Metadata | Padding | Packet | Nested ingress / egress |
|---|---:|---:|---:|---|
| Direct source | 2 | 6 | 32 | — |
| Direct insert | 2 | 6 | 4,128 | — |
| Metered or interpreted source | 24 | 0 | 48 | Interpreter 48 / 4,096 |
| Metered or interpreted insert | 34 | 6 | 4,160 | Interpreter 4,160 / 4,096 |
| Two-plane control, all policies | 48 | 0 | 8,264 | Interpreter 8,264 / 4,096 |

This peer runs the Wubl audio adapters and FLOW session, endpoint, supervision and admitted processor on a local MessageChannel. It excludes the browser launcher, worker scheduling, application queues, mixing and sink. Main inputs were whole, exclusive and within ±4. The counters cover these adapter operations and the two identified bridge sites. Physical runtime copies, arbitrary guest operations, global allocations, application latency and throughput are outside the evidence.

## Offline replay

Use Node v26.14.0 with V8 14.6.202.34-node.58 and a locally prepared W8 checkout. The probe checks the relevant tracked paths against the commits, plus generated source, meter, registry and guest digests. The [receipt](results.jsonl) begins with these identities. The remaining nine lines contain per-block counts and both output hashes. The archive contains only [the probe](replay.mjs.gz). It uses the checkout's existing generated files.

To prepare a separate checkout if needed, follow the W8 toolchain requirements, check out the Wubl commit above, run `node scripts/flow-source.mjs`, `pnpm install --frozen-lockfile` and `pnpm generate`. Preparation can require network access. The replay itself uses no network, writes no build outputs and fails if a required digest or breakpoint differs. Run from this evidence directory with `WUBL_ROOT` set to the absolute path of the prepared checkout.

```sh
set -eu
shasum -a 256 -c SHA256SUMS
scratch=$(mktemp -d)
gzip -dc replay.mjs.gz > "$scratch/replay.mjs"
WUBL_ROOT="$WUBL_ROOT" node "$scratch/replay.mjs" > "$scratch/results.jsonl"
cmp results.jsonl "$scratch/results.jsonl"
```

The archived script reproduced the [checked receipt](SHA256SUMS) byte for byte. Separate throwaway runs changing a required generated digest or shifting the first instruction offset by one byte both stopped before emitting evidence.
