# Page memory during optional sink recovery

**W8 queued 128 MiB of backing storage for 96 bytes of event fields.** Each of 32 messages referenced the same three-byte view in one 4 MiB caller allocation. The replacement channel cloned the entire backing independently for each message. Before disconnection the recovery journal kept that same caller backing by reference. [Issue 230](https://github.com/sandwichfarm/wubl/issues/230) tracks both paths.

These figures count distinct ordinary ArrayBuffers reachable from specific page objects at the named step. They exclude caller storage unless the journal still refers to it, and exclude objects, allocator overhead, temporary storage, garbage collection, browser memory, RSS and physical memory. The observations measure neither a rate nor application performance.

## The same input at each lifetime boundary

The [ordinary sink study](../sink/README.md) measured three backing bytes on the corrected private FLOW hop. That check takes place after the separate recovery logic measured here. The [existing marker fixture](../../../../../packages/host/test/flow-sink-cost.test.ts) supplied the event shape and byte pattern. The source contains 11, 22 and 33 at offset 456 and four markers outside the authorized span, at offsets 0, 455, 459 and 4,194,303. All four markers survived in the recovery queue and reached the original handle’s send callback during replay. This probe ends **before** the ordinary host encoding and guest boundary. It establishes no guest exposure.

| Observation | Journal backing bytes | Queue backing bytes | What changed |
| --- | ---: | ---: | --- |
| First uncertain send | 4,194,304 | 0 | Same view and backing as the caller |
| 32 uncertain sends sharing one view | 4,194,304 | 0 | After 31 settlements the last row still retained it |
| Last row discarded | 0 | 0 | No marker reference remained |
| Successful disconnect with an uncertain attack and command | 0 | 0 | Only release and attack transitions survived |
| One new send awaiting hello | 0 | 4,194,304 | Independent snapshot |
| Two new sends, second refers to the same view twice | 0 | 8,388,608 | Two backings, three references. Caller mutation and detachment left both snapshots intact |
| Channel open, still no hello at 499 ms | 0 | 8,388,608 | Zero replay attempts |
| Matching hello and completed flush | 0 | 0 | Two original sends in order. Each received 4,194,304 backing bytes |
| Second disconnect | 0 | 0 | No second journal. The fallback requests a remount |
| One event with a separate borrowed effect input or sidechain | 0 | 4,198,400 | Each separate case preserved its 4,096-byte stereo plane and the event backing |
| 32 queued messages from one parent | 0 | 134,217,728 | 32 distinct snapshots. The 33rd submission refused recovery and emptied the queue |

The [channel](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/apps/studio/src/audio/restore-channel.ts) clears its queue field before iterating the local queue. During those calls the snapshots are still in use. The zero after flush describes the inspected fields after return. It makes no claim about when a collector frees memory. The two queue sizes in the table are measured with this fixture. A message count limit alone supplies no byte ceiling.

## Failures and disposal

- A virtual timer observed the registered 500 ms delay. One 4 MiB snapshot was present at 499 ms. At expiry the queue held zero bytes and the original closed. The same zero queue result held on cancellation, disposal through the temporary handle, inactive owner, early or different hello, sample load and configure. Cancellation alone restores the original handle without closing it.
- Rejection of the second replay and removal during the first each started with 12,582,912 bytes in three snapshots. The first send completed. The scripted handle rejected the second and the third was never attempted. The queue field held zero bytes on return.
- **An earlier refusal leaves a journal reference.** [SinkEvents.disconnect](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/apps/studio/src/audio/sink-events.ts) returns before clearing its rows on unconfirmed opaque state or overflow. One row in the former case and 32 in the latter still referred to one 4 MiB backing after failure, close and explicit channel cancellation. Explicitly discarding those rows released the reference. The probe keeps the session alive for observation. Real route failure callbacks may discard individual rows. The result gives no lifetime after the last owner releases a session.

## Replay the W8 evidence

The [50 observations and source manifest](rows.jsonl) bind [acd831bf](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4) by full revision, tree and SHA-256. The [probe](replay.mjs.gz) reads immutable Git blobs, verifies the pinned TypeScript 6.0.3 compiler and transpiles only ChannelResume and SinkEvents in memory. It follows the [channel fixture](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/apps/studio/test/restore-channel.test.ts) and [journal tests](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/apps/studio/test/sink-events.test.ts), with scripted handle callbacks, a two-phase disconnect and a deterministic timer. It uses Node’s real structured clone. It does not launch a browser, worker, guest or audio engine. The [separate recovery trials](../recovery/README.md) test audio continuity.

Each case assigns weak backing identities from one. The caller, journal, pending queue and current callback use the same identities within a case. The `fields` and `fieldBytes` columns count repeated references. The `views`, `backings` and `bytes` columns deduplicate by identity within each inspected root. The snapshots retain only numbers, labels and callback results. The largest case creates 32 transient 4 MiB snapshots.

Use a Wubl repository containing the original Git objects and installed locked dependencies. The capture used Node 26.14.0, V8 14.6.202.34-node.58. From the repository root run the following commands. The [checksums](SHA256SUMS) cover these instructions, the probe and all rows.

```sh
set -eu
d=docs/performance/flow/verification/sink-lifetime
(cd "$d" && shasum -a 256 -c SHA256SUMS)
gzip -dc "$d/replay.mjs.gz" | node --input-type=module | cmp - "$d/rows.jsonl"
```
