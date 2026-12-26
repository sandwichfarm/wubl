# Optional sink chains and event buffer ownership

A three-byte event in a 4 MiB allocation carried **4,194,304 backing bytes per private hop in W4 and three in W5**. The guest received the same three bytes in both revisions. The excess occurred between trusted Wubl components, before the FLOW guest boundary.

## What crossed each port

The [earlier fixture](before-test.txt) and [current regression](../../../../../packages/host/test/flow-sink-cost.test.ts) submit one instrument through `DeviceHost.sendChain`, then through `DeviceHandle.send` for the next block. Both use 512 stereo frames at 130 BPM. A nested `data` event contains bytes 11, 22 and 33 at offset 456. The sender overwrites the parent immediately after submission. The W4 fixture also checks marker bytes at both ends of the parent and immediately outside the view.

The table reports each received `Uint8Array.buffer.byteLength`. The view's own `byteLength` was always three. The independent sink sends a pull back to the page, where the FLOW session runs. The combined runtime owns that session alongside the sink.

| Route | W4 sink | W4 page return | W5 sink | W5 page return |
| --- | ---: | ---: | ---: | ---: |
| Independent sink, chain | 4,194,304 | 4,194,304 | 3 | 3 |
| Independent sink, individual | 3 | 3 | 3 | 3 |
| Combined runtime, chain | 4,194,304 | No hop | 3 | No hop |
| Combined runtime, individual | 3 | No hop | 3 | No hop |

Summed across the trusted hops, the independent chain delivered 8,388,608 backing bytes in W4 and six in W5. The combined chain delivered 4,194,304 and three respectively. These sums count deliveries of distinct backing stores. They exclude PCM, object overhead and encoder scratch space.

In every row the raw FLOW Work metadata matched the **58-byte** canonical encoding of the three-byte fixture. The instrument received no input or auxiliary audio plane. Its process callback decoded a three-byte allocation at offset zero.

## What changed and what still costs work

[DeviceHost](../../../../../packages/host/src/index.ts) resolves all slots before [admitting events per registered route](../../../../../packages/host/src/sink-chain-request.ts). Each FLOW stage uses [the host-only audio profile](../../../../../packages/protocol/src/audio-flow-host.ts). The individual route already isolated these bytes in W4.

* Empty lists reuse a constant. Ordinary notes, parameter edits and flat numeric commands borrow the event list through the immediate private post. The check inspects property descriptors, including extension fields. It can create temporary descriptor objects. The fixture verifies list identity and zero metadata encodes during this preparation.
* The check reserves 64 bytes of the 65,536-byte metadata allowance for the clock and outer headers, then charges 16 per field plus three per UTF-16 code unit in keys and text. Complex data and conservative overestimates use one bounded encode and decode per stage to isolate exact byte spans. A valid 24,000-character ASCII string and a 4,096-number sequence each exercised that fallback. The destination still validates the request and prepares the guest message.
* The regression rejects changing getters, oversized text and byte strings, sparse arrays and withdrawn routes before a mixer lease. The trusted synchronous mixer callback must avoid re-entry and mutation of borrowed data. Historical Kehto events keep their typed-array behavior and can still carry extra backing. Both placements preserve a Kehto instrument's `Float32Array` and isolate the following FLOW insert.

## PCM delivery

A separate combined-runtime check follows a 4,096-byte stereo result from the [sink](../../../../../packages/host/src/sink-worker-core.ts) with no blend or additional reader. Both revisions passed.

| Destination | Observed ownership |
| --- | --- |
| Direct mixer, transfer enabled | The sink posts the validated view with its sole buffer in the transfer list. The sender detaches. The completion contains no PCM. |
| Direct mixer, transfer disabled | The sender stays attached. The mixer receives one independent 4,096-byte snapshot. Overwriting the sender leaves the mixer samples unchanged. |
| Page callback | The sink buffer detaches. The callback receives the exact view from the page's private message, with zero further PCM copies between receipt and callback. |

These untimed checks use real Node MessagePorts and the FLOW guest endpoint. The [placement fixture](../../../../../packages/host/test/sink-placement.ts) substitutes worker launch and the [binding fixture](../../../../../packages/host/test/flow-peer.ts) substitutes browser mounts. They do not measure browser-internal copies, process memory, thread scheduling, CPU, latency or application throughput.

## Reproduce

| Revision | Wubl source | Passing sink cases | Focused run |
| --- | --- | ---: | ---: |
| [W4](../w4/README.md) | `3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571` | 4 | 8 tests in 2 files |
| W5 correction | `4bcb3769f29ecc711f61854d3c31a22e07072282` | 10 | 448 tests in 27 files |

Both use [FLOW](../../../../../vendor/flow.json) `f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e` and Vitest 5.1.2. The W5 type check passed. The commands below run only the sink cases. Prepare each checkout using the [build requirements](../../../../../docs/rust.md#build-requirements), Node 26, pnpm 10.24.0, `pnpm install --frozen-lockfile` and `pnpm generate`.

From the repository containing this note, use a disposable W4 checkout at `../wubl-w4`. Its four checks deliberately assert the earlier behavior.

```sh
set -eu
source_file="$PWD/docs/performance/flow/verification/sink/before-test.txt"
(
  cd ../wubl-w4
  fixture=packages/host/test/flow-sink-cost.test.ts
  test ! -e "$fixture"
  cp "$source_file" "$fixture"
  pnpm exec vitest run "$fixture"
)
```

From the W5 checkout root, run the checked-in regression.

```sh
pnpm exec vitest run packages/host/test/flow-sink-cost.test.ts
```

| Fixture | SHA-256 |
| --- | --- |
| W4 supplemental source | `c202a60604b3b42acf2b50d17e8e30444bed059b1626a60becbd786bf9537a85` |
| W5 checked-in test | `179790f1b4e3eb5ae89a8eb99ed1c94c33997b726414fcbe6aa272a12cfe3911` |
