# Who owns a FLOW audio block

> The [integrated ownership checks](integration/verification.md#audio-and-ownership) cover the Rust draft, current and archived guests and their projection boundaries. The source counts below apply to W8.

**A reviewed iframe insert can process a 512-frame block with zero explicit sample copies between host admission and checked completion.** The host reads 1,024 samples on the way in and 1,024 on the way out. The guest allocates one fresh 4,096-byte result and renders into it. This example assumes an exclusive last reader, an exact allocation and finite samples within ±4. Other readers, projections and mixers add the costs below.

This source audit covers Wubl W8 [acd831bf](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4) and its [pinned FLOW revision][pin] `f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e`. **No measured W8 application outcome is reported here.** Studio selects the graph and placement. [Wubl’s protocol package][native] owns audio semantics, [the host package][processor] owns sessions and [FLOW][envelope] transports independent spans. [Source tests][owner-boundary] and the [bundle gate][static-graph] enforce this [package boundary][bundle].

## Count one processor first

A **plane** is interleaved stereo Float32, normally 512 frames. One **copy** moves a plane outside DSP, including format conversion. One **scan** examines every sample. A fused copy and check contributes to both columns. The tables list zeroing, views and transfers separately. One port delivery means one receiving task. These source counts cannot establish physical browser copies, thread placement, compiler moves, garbage collection or application performance. An allocation below means a source-visible object, view or backing. Unless a linked counter explicitly tracks it, its heap size, actual allocation count after optimization and lifetime to reclamation remain unmeasured.

| Successful path | Copies | Validation scans | Storage |
|---|---:|---:|---|
| Reviewed JavaScript instrument | 0 | 1 | Empty input, fresh result, 2 Wubl profile views. |
| Reviewed JavaScript insert | 0 | 2 | Main transfers, fresh result transfers back, 4 profile views. |
| Reviewed JavaScript insert with independent sidechain, profile only | 0 | 3 | One logical browser clone for the sidechain, 6 profile views. Studio routes a sidechain to a [declared instrument][receiver]. |
| Current Wasm instrument | 1 | 1 | Export private result to one fresh carrier. |
| Current Wasm insert | 2 | 3 | Copy main into guest memory, check finite values there, export into the spent input carrier. |

Each row uses **two data deliveries** on current native bindings. [Profile counters][cost] exclude [guest allocation][guest] and [FLOW wrappers][metadata-test]. Per input, the JavaScript profile creates one byte view and one float view. The other two views expose the destination and returned samples. [Direct rendering][destination] fills the original result. Posting detaches its [guest aliases][transfer-test] even if the callback has replaced `block.output`.

For [an instrument followed by one insert][paired], add the rows before mixing. With JS→JS, JS→Wasm, Wasm→JS and Wasm→Wasm respectively, that gives **0, 2, 1, 3 copies** and **3, 4, 3, 4 scans** across four data deliveries. [Studio][studio] passes the checked view onward without a projection conversion. These counts assume direct or verified metered Wasm and exclude supervision, taps, dry retention and the sink.

## When ownership changes the count

| Condition | Extra work and reason | Regression |
|---|---|---|
| [Borrowed whole input][profile] | One logical browser clone per distinct backing preserves other readers. When main and side share a whole backing, decline the move and [copy the side once][envelope] for separation. | [Aliasing][ownership] |
| Slice | Copy each slice once into an exact plane to exclude neighboring bytes. Reject shared, resizable, detached or malformed main storage. Invalid sidechains are omitted. | [Extents][ownership] |
| Finite main outside ±4 | Keep one independent plane copy and a DataView until retirement, even for a slice. An over-limit result must match exactly at the same frame and channel. No sample rewrite. | [Copy budget][cost], [values][peaks] |
| [Pressure or pending sample ACK][queue] | Separate queue of 256 commands and 16 MiB. Transfer donations immediately, clone borrowed storage once and split a repeated auxiliary. Store scalar tempo directly. Encode maps and decode on retry. | [Credit and retirement][slot-test] |
| [Unrecognized result identity][legacy] | Recheck length and finiteness through an integer view. Copy non-owned storage first. [Legacy i16][legacy16] also clamps, rounds and converts through text and back. | [Receipt identity][receipt-test] |

**Known limit.** With Saturate’s internal mix settled at zero, an isolated ±5 impulse reappears 21 frames later. The [iframe, worker and compiled regressions][witness] show rejection without publication, including across block boundaries. An unchanged value at the same coordinate passes. Studio’s own dry blend is separate.

**When the first reply stalls.** The [saturation regression][stalled] admits 256 hot main planes with 51 FLOW credits. It holds the first reply and stages the other 50. The sampled host stores contain 256 witnesses, 205 queued inputs and 50 returned planes. These 511 distinct backings total **2,093,056 bytes**. The queue's 2,547,125-byte accounting charge includes reservations and must not be added to that total. Reconfiguration immediately leaves 413,696 bytes in those stores until retirement. [Drain, reconfigure, closure and invalid output][release-stall] each end at zero there. These checkpoints exclude in-transit and guest storage, JS bookkeeping, browser overhead and process memory.

## Planning before processor dispatch

One [scheduler pull][pull] calls the [Rust planner in Wasm][planner-next] once and reads a plan synchronously. A recorder check can add a `release_hold` call. Resolving a lock can call back into JS on a miss in a [per-call list][resolver] cleared when transport state changes. One plan can feed many processors. These operations move control data without sending audio over a port.

The [reused Rust vector][plan-pack] holds eight `f64` header words, two per track, two per parameter channel, three per channel event, two per beat and two per song anchor, plus [2–9 per track event][plan-event]. The [JS reader][plan-read] rebinds its view after memory growth. Each snapshot creates four outer arrays, one list per track and parameter channel, a map, a plan object and records for emitted items. [Live data][plan-data] uses handles. A Torus begin scans the pattern and builds a set and array of reserved slots. For **64 tracks** with no events, parameter channels, beats or anchors, that gives **136 packed words (1,088 bytes) and 68 plan arrays**. This calculation excludes capacity, object sizes and allocator costs. [Reader regressions][plan-test] cover growth, payload identity and resolver errors.

A [pull][plan-window] can span several windows. The planner [finishes each track][track-finish], [orders tied events][order-track] and [sorts active parameter channels][order-params]. Moving even one event across a boundary can switch a request between scalar BPM and an event map. The changes from [W5](https://github.com/sandwichfarm/wubl/commit/a92266a67897c5e8c4ae0b725bccaca58111c05a) through W8 affect which events reach each request. The following counts describe source operations and numeric fields only.

| Trigger | Work and retained state | Regression |
|---|---|---|
| Score edit | [Clip decoding][clip-grid] checks starts and durations for fractions during the existing note walk. A fractional note start, duration or [launch interval][score-grid] sets a [clock flag][clock-flag] until successful score recycling, even for an unused or removed clip. [Rust scene queuing][scene-grid] can also enable it. [JS scene ticks][scene-check] must be nonnegative safe integers. [Take start][take-grid] uses the original interval. | [Signed import][signed-grid], [recording][take-grid-test] |
| Block or tempo edge | [Ordinary timing][grid] corrects the grid inverse by projecting forward. [Sub-tick timing][edge] makes 1–4 initial forward checks per lookup. A miss computes a grid upper bound then bisects positive double bit patterns. A finite, nonnegative upper bound with a clear sign bit takes at most 63 bisections. This excludes the grid correction loops. A [natural release or cut][short-gate] on the attack frame also computes the next sample’s sub-tick and can retain the voice across windows. | [Edges and short gates][edge-test] |
| Live tempo edit | [While playing][edit], walk every track and update [one extra `f64` per track][note-floor] to suppress repeat [attacks and patterns][source-floor]. A future tempo anchor can require a [search][edge] through up to [64 prior segments][history] and [completion of a partial tick][partial] under the old tempo. | [Tempo changes][edit-test], [source replacement][resume-edit] |
| Seek, wrap or tempo split | A [song piece][piece] now carries seven `f64` fields, up from four (+24 bytes of numeric fields). The [last-range cache][pieces] clears and refills its vector on a miss. Its 16-anchor limit allows additional pieces for wraps. [Tempo splits][split] can search projected steps and scan tracks. [Timeline notes][timeline] use wider candidate bounds, then filter by played position and sort a reused hit list. [Torus][torus-grid] checks adjacent timeline cycles and projects commands. [Pulses][pulses] also check the half-open interval. | [Seeks][seek-test], [loop endpoints][end-test] |
| Automation | Each [window][control-window] with `max(from, song_from) < to` now [prepares all L lanes][prepare] before track rendering. One or two control intervals follow, giving **2L or 3L lane visits per such window** including preparation. Active nonempty lanes additionally copy each piece by value for [clipping][lane-owner] and [sample the curve][curve] on retained pieces. Unchanged values suppress output. Each lane stores an ownership mode. The [queued flag][pending-grid] remembers a fractional grid or landing across later edits. | [Ownership and edits][lane-test], [native boundaries][curve-test] |

W5 made one lane traversal per applicable window. W8 can split the render pass between a leading fraction and the rest of the window. Vectors can grow with the number of pieces and events. [Whole-tick compatibility examples](./verification/seek/) include a queued join at frame 1575 that sends automation at 1550 and a seek whose first tempo step takes effect one block late. Fractional launches use the actual transition for automation ownership.

## What still runs on each request

| Stage | Source-visible allocations and checks | Regression |
|---|---|---|
| [Plan][block-plan], [submit][route] and [reserve][scheduling] | One render record, chain job and pending key as needed. Event merges, per-effect event lists and optional slot records can allocate even when no samples move. Each stream starts with one reusable slot and can grow to 256. Live and offline queues reuse links. Ordinary [timed live pulls][timeout] have a 5 s expiry. Chain and caller-timed requests use separate controls. The [session watchdog][initial] allows 15 s. [FLOW][reservations] preallocates the [negotiated][negotiated] number of [native slots][open-slots] per binding, up to 51, with a 16 MiB in-flight charge, separate reorder allowance and 256 recent ordinals. Lookup and deadline checks can walk the list. Cancellation retains credit until retirement. | [Reuse][slot-test], [cancellation][commit-test] |
| [Metadata][tempo] | [Authorized][grants], playing, event-free 512-frame requests without flags, extensions or sidechain carry scalar BPM. One to four plain on, off, parameter or panic events retain a map and [ordered interval checks][event-check]. General events can require capability and alias checks and a second check if normalization changes the list. [JS][js-check] and [compiled][compiled-check] receivers check map event timing again. [FLOW][meta] uses bounded snapshots or the canonical codec for complex values. | [Tied events][ties], [event costs][cost], [carrier costs][metadata-test] |
| [Private port][keycheck] | Per direction, record, 12-field body, transfer list, packet and receiver wrappers, byte views per plane. Check keys, lengths, disjointness, limits and clocks. Trusted structured clones permit the ordered key check. Synthetic or reordered input takes descriptor checks. | [Transfers][transfer-test] |
| [Run][executor] and [publish][settlement] | Work descriptor, closure, callback block, [render contexts][renderer] per span, two clock reads, result and notice. Up to 64 encoded callback signals totaling 256 KiB can accompany the result. Check the entire batch and PCM before ordered publication. [Recheck ownership][listener] around callbacks. Ordinary results need no positive ACK. | [Reports][reports], [vetoes][receipt-test], [receipts][presentation] |

## Differences by execution environment

At launch, [Studio][module] obtains [fresh embedded Wasm bytes][artifact] or slices the signed cache entry. [FLOW][wasm-open] snapshots and transfers the artifact to a private worker. [Admission][wasm-launch] verifies the digest, [copies to the verifier][wasm-check] unless reusing a matching direct preflight, and copies a rewritten program for metered execution. These [admission costs][check-artifact] occur outside processing.

| Path | Additional work and reason | Regression |
|---|---|---|
| [Iframe dispatch][deferred] | All [50 current built-ins][registry] qualify for a [guarded callback][guarded] when their pins match. The callback runs in the receiving task, including for [Torus](./torus/). Historical documents wait for the private event to clear. Their deferred queue holds up to 256 nodes and 16 MiB, drains up to 16 per task and enforces a 1 s deadline. | [Registry][registry-test], [queue][private-test] |
| [Reviewed processor worker][choice] | A fresh project qualifies at 32 eligible active Saturate inserts. Select at most four at indices `floor(k × eligible / 4)` for k = 0…3. [Both document and worker pins][placement] must match. Existing sessions stay put. The [two data deliveries][worker] bypass the supervisor. It [probes][worker-watch] 500 ms after each reply and allows 1 s to respond. [Overlapping admissions][worker-slots] during cancellation can require reload. | [Placement and retry][gate-test], [browser][workers] |
| [Restricted HTML][strict] | Dedicated QuickJS worker, page-owned session. Full metadata uses JSON, handles and strings. Each input copies into private VM storage and again into the [metered heap][facade], joining there. At least three output moves protect against retained aliases. Copy the zeroed target into the VM, the fresh guest result into the target and the target back out. Busy and idle messages, watchdog and [display approval][display] protect publication. | [Isolation][strict-test], [display][strict-effect] |
| [Direct or verified metered Wasm][regions] | Four region reads around one processing call check for stable disjoint memory. Per invocation, [24-byte prefix][mailbox], DataView, 0–7 padding bytes, output view and measurement. Cache one number and one map of up to 256 bytes and 16 fields. Encode on cache misses. [SDK][zero] clears the destination once. [Wubl guest][rust-call] checks main finiteness. [Supervision][supervisor] adds begin and end messages and a timer. | [Mailbox][region-test], [metering][meter-test], [Rust guest allocation][alloc] |
| Compiled interpreter and archives | Interpreter adds 1 [combined ingress][vm-entry] and 1 [egress][vm-exit] for nonempty payloads. Compiled archives retain maps over [native transport][grants]. | [Guest rejection][guest-check] |
| [Historical packed HTML][packed] | An insert with main input alone has **7 copies, 4 scans**. Pack main and [record][wire], isolate guest input and unpack. Write, pack and unpack the result. Input conversions validate as they copy. [Result checks][pcm] precede writing and accompany reading. A valid sidechain adds 4 input moves and 3 scans. | [Packed profile][message-test] |

The [native Rust guest fixture][alloc] counts zero allocations for scalar calls and only the decoder’s allocations for tested maps. Its scope ends at the guest call. Browser allocation and scheduling remain separate. JS duration covers the callback. Compiled duration also covers mailbox work and memory checks.

## Follow each graph edge

[Startup pacing][wakeup] dispatches the first block immediately. It can defer three blocks and schedule a microtask after delivery. A newer clock invalidates that wakeup.

| Edge | Work beyond the processor | Regression |
|---|---|---|
| [Plan][graph], [taps][level] and [delivery][last-reader] | Stage source IDs, keys, gains, sends and delay controls. Reuse graph rows. No PCM import with zero readers. Each enabled level tap runs one peak scan. Deliver the unprocessed strip input to sidechains before the strip and mixer. Flag a bus input as detachable only when that same complete backing goes to the Web mixer. Other live slices require one exact copy at the mixer boundary. | [Detachment by sink][detach] |
| [Static bus][sum] | One fresh zeroed destination per bus. Multiply and add in ring order, rounding to f32 on every contribution. [After synchronous callbacks and reentry][settle], copy a moving producer once only if readers remain. Stable native and export views stay borrowed. | [Last reader][bus-test], [nine reads, two snapshots, three destinations and zero imports][bus-count], [shared 8,200-byte parent][bus-parent] |
| [Gain ramp or compensation][ramp] | One import per source into reusable Rust storage, shared with static siblings. Interpolate ramps per frame. One cleared Rust sum and one return copy per affected bus. Each [positive delay edge][rust-delay] copies into reusable scratch or clears silence, then swaps or rotates history. | [Mixed bus counters][bus-mixed] |
| [Slot][slot] and [strip][strip] | Identity stereo and idle strip reuse input. Preserve stereo dry with a borrowed wet input. Mid/side encoding costs 1 ingress and 1 return. Active blend or decode costs 2 ingresses and 1 return. Delayed dry and active strip each add 1 ingress and 1 return through [shared scratch][scratch]. | [Signal parity][signal-test], [dry path][slot-dry] |
| [Optional sink chains][chains] | One start and one completion. [Independent worker][sink] adds two page deliveries per stage. Combined mode adds two [relay deliveries][forward] per iframe, none per compiled endpoint. Exact grants move. Retained dry aliases need a clone. Stage arrays, duplicate-channel searches, time keys, jobs and monitoring support limits of 2,048 chains and 32 per route. Strict and report-capable FLOW bindings stay outside chains. | [Worker][chain-test], [forwarding][forward-test] |
| [Optional page requests][host-worker] | Two extra worker deliveries, plus the same page relay for combined iframe sessions. Two views per input, one copy per slice, one logical clone per borrowed backing per hop. The session owner performs sample checks and peak retention. | [Geometry][host-copy], [reentry][host-test] |
| [FLOW stage metadata][stages] | [Empty lists share a constant][stage-events]. Small scalar lists are borrowed until the synchronous post after a bounded field and descriptor walk. Complex or over-budget data uses an exact codec snapshot before cloning. A fixture extracts 3 bytes from a 4 MiB parent. Its encoded metadata occupies 58 bytes. Historical Kehto stages retain their own cloning behavior. | [Both worker modes][stage-cost], [mixed protocols][stage-mixed] |

A worker with a current [mixer lease][lease] can [send directly][sink-end]. Web transfers the final plane. A nontransferring mixer port gets a logical clone. The direct completion carries no PCM. A callback delivery instead transfers the plane back to the page. [The direct and callback controls][sink-ownership] check detachment and identity. [Mixed chain tests][hops] cover both worker modes. [Studio’s delivery counter][governor] ends at dispatch or completion. Confirm ring coverage, device output and input onset independently. The [controlled benchmark relay][relay] adds two deliveries per iframe round trip to estimate routing cost at fixed placement. It exists only in [staged measurements][relay-test].

## Sidechain ordering and expiry

| Situation | Ownership, work and lifetime | Regression |
|---|---|---|
| Ordered track input | [Studio][receiver] lazily allocates one [FIFO][order] and its callbacks per receiver. Each track wait adds a callback and a job reference. [Subscribers][sides] share a callback array per key. A ready head borrows the producer until synchronous dispatch, with zero extra graph copies or scans. Transport still protects borrowed storage. | [Ordered input][ordered-control], [delivery][side-test] |
| Ready behind a gap | One `Float32Array.slice()` per deferred track delivery, 4,096 bytes at 512 frames. Deferred listeners in the same fan-out share that snapshot, including across nested callbacks. Live capture uses reusable scratch and needs one slice per delayed receiver per interval. A silent replacement stays in order without allocating PCM. | [Nested fan-out][side-retain], [capture and sharing][live-snapshot] |
| Cancellation | [Batch removal][retire] clears the held render before advancing the FIFO. A queued job has used no device credit. A stale subscription can retain its callback, job and effect metadata until source settlement, failure, expiry or teardown. Queue shifts and searches cost more at depth. Repeated arbitrary removals can take quadratic work. | [Removal and refusal][side-remove], [batched retirement][side-batch] |

**Bounds.** A [live pump][pump] plans at most [64 intervals per call][burst]. The FIFO has no independent byte cap. Earlier jobs can remain pending and device credits apply only after dispatch. [Offline backpressure][backpressure] runs after dispatch when [more than 32 positions are incomplete][window]. A missing head can therefore leave 32 ready followers, or 131,072 snapshot bytes for one receiver at 512 frames. This is a calculation for that pattern, excluding other stores.

**Expired controls.** [Live expiry][expiry] scans pending jobs and bus plans, retires blocks ending [strictly more than one second behind][cutoff] and supplies silence for overdue inputs. [Before dropping an unsent render][remember], the receiver may allocate a set of up to 128 distinct releases or retain one panic, plus a map of up to 256 current base values. [Recovery][expired-controls] searches new events, checks base values and builds a temporary list. A playing render with a nonempty matching automation lane suppresses replay of the base even when no new parameter event arrives. [Instrument ordering][rank] places releases before parameters and attacks. The matched session consumes it before posting and restores it on refusal. Skipped attacks, commands, automation and audio are excluded. Offline requests bypass live recovery. [Receiver regressions][expiry-test] cover ordering, superseded edits, refusal, reentry and limits.

**Clock gaps in the planner.** In the first window after a jump, [tracks with held voices][voices] release overdue notes before new attacks. For each candidate lock restore the planner searches later events for the same parameter at the restart frame. Removing a superseded restore shifts the following entries. Together these operations can take quadratic work in the event count. If [no tick fits][empty-gap], a jump still checks overdue voices across tracks and defers queued transitions. See [restart ordering][resume-test] and [empty-window cases][gap-test].

## Optional sink worker recovery

A [sink failure][worker-loss] with a surviving session owner can reopen eligible [bundled processors][resume]. Losing the session owner closes those routes. This is separate from the four reviewed processor workers.

1. [Freeze old channels and prepare queues][reconnect] before releasing abandoned intervals. The host snapshots routes and keys, builds a set, filters keys per route and sorts the abandoned times. [Failed chains][failed-chain] retain their original sidechain or master obligation even after an edit. [Both route orders][reconnect-studio], [reentrant closure][reconnect-host] and [master-only loss][reconnect-bus] exercise this ordering. [Delivery and cancellation controls][restart] cover the surviving routes.
2. [The journal][recovery] tracks references to controls for up to 32 blocks and 4,096 events. On disconnect it allocates reconciliation lists and maps. Ambiguous renders are never resent. Opaque unconfirmed state, overflow or a second disconnect require remounting. The host's route timer is 2 s. [Studio][restore] requires matching hello within 500 ms, using serialized hello comparisons.
3. **Remaining whole-buffer copy.** Until hello, the trusted page [clones each new message][resume-clone] into a queue of at most 32 entries per recovering session. This preserves borrowed PCM. A tiny view can clone its entire backing, including unrelated bytes. The cap bounds message count only. This page-local clone precedes FLOW’s span isolation and grants no guest access to neighboring bytes. Replaying through the [original handle][resume-send] can incur the ordinary clone again because the queue drops the transfer hint. Configuration and sample loads close the fallback. [Borrowed-audio and refusal tests][restore-test] exercise safety. Peak retained bytes and allocation cost for this queue remain unmeasured.

## Mixing, input and retained audio

| Surface | Copies, scans and storage lifetime | Regression |
|---|---|---|
| [Web mixer][mixer] | Transfer a whole plane or copy a slice first. An accepted write copies one plane into the Rust ring. Over four 128-frame quanta, [clear, sum, meter, apply master and clamp][ring], then make [eight planar writes][worklet] totaling one stereo plane. Listening adds a tap and one transferred slice. | [Worklet parity][web-test] |
| Desktop and [Wubl Live][live] | [Bridge][bridge] scans finiteness and copies once into a 4,110-byte packet, 4,118 with lease. [Rust][decoder] reuses input storage, decodes once with finite checks and queues inline samples. [Mixer][native-mix] assigns the ring slot, sums, meters, clips and converts for the device. IPC and compiler moves remain uncounted. Live shares the build path. Boot and hardware need separate checks. | [Routing][native-test], [Live signal fixture][live-test] |
| [Capture][capture] | Web interleaves and measures peak into one fresh transferred plane. [Native][input] slices a packet and scans peak. The [FIFO][fifo] [primes four blocks and holds sixteen][prime]. Copy once per input and once out per available interval into shared scratch. A delayed receiver also needs its own [snapshot][live-snapshot]. | [Web][capture-test], [native][native-capture] |
| [Takes][record] and [sample storage][take-store] | Retain one slice per chunk, scan selected peaks and concatenate once. A [rate change][sample-rate] adds one Rust ingress, interpolation and one return. [Optional trim][take-trim] scans peak and edges. New takes and freezes [hash all PCM][sample-id] and cache the original. First storage in IndexedDB snapshots it. | [Takes][take-test], [rates][sample-rate-test] |
| [Sample loading][samples] | [Hold immutable backing][host-samples] up to 256 entries and 256 MiB. Reviewed JS makes four moves and two scans per chunk of up to 4 MiB. Check then encode, pack the signal, isolate guest bytes and decode with validation into the final allocation. Require a matching ACK within 1.5 s. | [Chunk order][upload-test] |
| [Workbench][driver] | [Quarantine][bench] batches up to eight, normally 4,096 frames each. Allocate silence when needed, slice f32 stimulus once for donation and write each reply once into the retained aggregate. No live mixer. | [Bench][bench-test] |
| [Offline groups][offline] | Qualified event-free intervals with matching tempo and state combine 2–8 blocks into one exchange. Exclude sidechains, recording, samples and reports. Track intervals and pending arrays. [Process subviews in order][spans]. Donate a complete checked parent, copy each component once for split groups or slice departing fragments to hide siblings. Recheck unknown replies and slice each block. | [Grouping][offline-test], [clock][span-test] |
| [Stems][bounce] | Preallocate outputs and retain references until the row completes. [Import][export] requested strip and raw taps separately even when identical. [Clear scratch, sum, optionally apply master][mix] and write once per output. Trim by view. | [Stems][stem-test] |
| [Freeze][freeze-trim] | Slice latency-adjusted audio. Import each inspected tail chunk of up to 32,768 frames into Rust for a [backward silence check][silence]. Slice again if shortened. [Playback][frozen] copies active ranges into fresh silence. | [Frozen playback][freeze-test] |
| [WAV][encode] | [Worker][render-job] receives each owned backing once by transfer. Retained analysis inputs need private copies. Each [65,536-word chunk][wav] needs one Rust ingress, quantization and one encoded part back. Browser Blob storage is opaque. | [Encoding][wav-test] |

[registry]: ../../../scripts/device-registry.ts#L4-L17
[guarded]: ../../../packages/host/src/build-devices.ts#L40-L56
[registry-test]: ../../../packages/host/test/build-devices.test.ts#L27-L48
[negotiated]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/negotiation.ts#L69-L86
[open-slots]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/session.ts#L184-L196
[timeout]: ../../../packages/host/src/device-flow.ts#L205-L258
[plan-window]: ../../../rust/planner/src/window.rs#L20-L55
[track-finish]: ../../../rust/planner/src/track.rs#L243-L263
[order-track]: ../../../rust/planner/src/event.rs#L34-L54
[order-params]: ../../../rust/planner/src/automation.rs#L191-L233
[clock-flag]: ../../../rust/planner/src/clock.rs#L114-L139
[pull]: ../../../packages/engine/src/scheduler.ts#L201-L209
[planner-next]: ../../../rust/planner/src/bindings.rs#L137-L143
[resolver]: ../../../rust/planner/src/bindings.rs#L34-L98
[plan-pack]: ../../../rust/planner/src/plan.rs#L26-L81
[plan-event]: ../../../rust/planner/src/event.rs#L56-L85
[plan-read]: ../../../packages/engine/src/planner-block.ts#L55-L108
[plan-data]: ../../../packages/engine/src/planner-block.ts#L110-L159
[plan-test]: ../../../packages/engine/test/planner-wasm.test.ts#L70-L160
[clip-grid]: ../../../rust/planner/src/score.rs#L123-L150
[score-grid]: ../../../rust/planner/src/score.rs#L235-L278
[scene-grid]: ../../../rust/planner/src/transport.rs#L188-L191
[scene-check]: ../../../packages/engine/src/scheduler.ts#L142-L147
[take-grid]: ../../../apps/studio/src/audio-work.ts#L356-L364
[signed-grid]: ../../../apps/studio/test/signed-project-frames.test.ts
[take-grid-test]: ../../../apps/studio/test/store-recording.test.ts#L109-L122
[grid]: ../../../rust/time/src/lib.rs#L42-L62
[edge]: ../../../rust/planner/src/clock.rs#L208-L261
[short-gate]: ../../../rust/planner/src/notes.rs#L59-L105
[edge-test]: ../../../rust/planner/src/tests/subticks.rs#L5-L62
[edit]: ../../../rust/planner/src/transport.rs#L117-L141
[note-floor]: ../../../rust/planner/src/track.rs#L85-L103
[source-floor]: ../../../rust/planner/src/window.rs#L436-L484
[history]: ../../../rust/planner/src/clock.rs#L300-L310
[partial]: ../../../rust/planner/src/window.rs#L93-L135
[edit-test]: ../../../packages/engine/test/fractional-playback.test.ts#L103-L177
[resume-edit]: ../../../rust/planner/src/tests/resume.rs#L217-L344
[piece]: ../../../rust/planner/src/clock.rs#L16-L94
[pieces]: ../../../rust/planner/src/clock.rs#L324-L389
[split]: ../../../rust/planner/src/window.rs#L180-L250
[timeline]: ../../../rust/planner/src/timeline.rs#L62-L154
[torus-grid]: ../../../rust/planner/src/torus.rs#L36-L147
[pulses]: ../../../rust/planner/src/clock.rs#L263-L298
[seek-test]: ../../../packages/engine/test/fractional-playback.test.ts#L228-L306
[end-test]: ../../../packages/engine/test/loop-limit.test.ts#L54-L134
[control-window]: ../../../rust/planner/src/window.rs#L253-L344
[prepare]: ../../../rust/planner/src/automation.rs#L330-L363
[lane-owner]: ../../../rust/planner/src/automation.rs#L109-L179
[curve]: ../../../rust/planner/src/automation.rs#L62-L95
[pending-grid]: ../../../rust/planner/src/track.rs#L29-L48
[lane-test]: ../../../packages/engine/test/automation-boundary.test.ts#L91-L122
[curve-test]: ../../../rust/planner/src/tests/automation_boundary.rs
[event-check]: ../../../packages/protocol/src/audio-flow.ts#L33-L71
[js-check]: ../../../packages/protocol/src/audio-flow-native.ts#L50-L74
[compiled-check]: ../../../flow-guests/device/src/render.rs#L147-L199
[ties]: ../../../packages/protocol/test/audio-flow-channel.test.ts#L136-L157
[pin]: ../../../vendor/flow.json#L1-L3
[stalled]: ../../../packages/host/test/flow-saturation.test.ts#L65-L113
[release-stall]: ../../../packages/host/test/flow-saturation.test.ts#L115-L177
[block-plan]: ../../../apps/studio/src/audio/studio.ts#L755-L800
[last-reader]: ../../../apps/studio/src/audio/studio.ts#L897-L914
[detach]: ../../../apps/studio/test/processor-ownership.test.ts#L168-L191
[bus-count]: ../../../packages/engine/test/routing-cost.test.ts#L214-L240
[bus-parent]: ../../../packages/engine/test/routing-cost.test.ts#L272-L320
[bus-mixed]: ../../../packages/engine/test/routing-cost.test.ts#L164-L212
[stage-events]: ../../../packages/protocol/src/audio-flow-host.ts#L10-L57
[stage-cost]: ../../../packages/host/test/flow-sink-cost.test.ts#L13-L153
[stage-mixed]: ../../../packages/host/test/flow-sink-cost.test.ts#L217-L240
[sink-end]: ../../../packages/host/src/sink-worker-core.ts#L149-L170
[sink-ownership]: ../../../packages/host/test/flow-sink-cost.test.ts#L242-L289
[receiver]: ../../../apps/studio/src/audio/module-router.ts#L203-L239
[order]: ../../../apps/studio/src/audio/sidechain-order.ts#L12-L59
[ordered-control]: ../../../apps/studio/test/sidechain-order.test.ts#L230-L251
[side-retain]: ../../../packages/engine/test/sidechain-retention.test.ts#L4-L40
[live-snapshot]: ../../../apps/studio/test/sidechain-order.test.ts#L378-L422
[retire]: ../../../apps/studio/src/audio/module-router.ts#L278-L304
[side-remove]: ../../../apps/studio/test/sidechain-order.test.ts#L252-L306
[side-batch]: ../../../apps/studio/test/sidechain-order.test.ts#L454-L489
[pump]: ../../../apps/studio/src/audio/studio.ts#L692-L715
[burst]: ../../../rust/time/src/horizon.rs#L65-L69
[backpressure]: ../../../apps/studio/src/audio/studio.ts#L2107-L2128
[window]: ../../../rust/export/src/render.rs#L106-L110
[expiry]: ../../../apps/studio/src/audio/studio.ts#L961-L977
[cutoff]: ../../../rust/routing/src/lifecycle.rs#L161-L170
[remember]: ../../../apps/studio/src/audio/module-router.ts#L427-L441
[expired-controls]: ../../../apps/studio/src/audio/expired-events.ts#L7-L48
[rank]: ../../../packages/engine/src/scheduler.ts#L256-L270
[expiry-test]: ../../../apps/studio/test/sidechain-order.test.ts#L67-L200
[voices]: ../../../rust/planner/src/window.rs#L358-L383
[resume-test]: ../../../rust/planner/src/tests/resume.rs#L8-L183
[empty-gap]: ../../../rust/planner/src/window.rs#L138-L156
[gap-test]: ../../../rust/planner/src/tests/projection.rs#L69-L117
[worker-loss]: ../../../packages/host/src/index.ts#L449-L488
[resume]: ../../../apps/studio/src/audio/studio.ts#L1435-L1452
[reconnect]: ../../../packages/host/src/sink-reconnect.ts#L12-L73
[failed-chain]: ../../../apps/studio/src/audio/module-router.ts#L350-L382
[reconnect-studio]: ../../../apps/studio/test/sidechain-order.test.ts#L314-L377
[reconnect-host]: ../../../packages/host/test/sink-reconnect-order.test.ts#L6-L83
[reconnect-bus]: ../../../apps/studio/test/sidechain-order.test.ts#L423-L453
[resume-clone]: https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/apps/studio/src/audio/restore-channel.ts#L58-L85
[resume-send]: ../../../packages/host/src/device-handle.ts#L139-L146
[restore-test]: https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/apps/studio/test/restore-channel.test.ts#L33-L92
[native]: ../../../packages/protocol/src/audio-flow-native.ts
[processor]: ../../../packages/host/src/flow-processor.ts#L120-L149
[envelope]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/native.ts#L134-L189
[owner-boundary]: ../../../tests/tooling/package-boundaries.test.ts
[static-graph]: ../../../packages/host/src/bundle-boundary.ts
[bundle]: ../../../packages/host/test/bundle-boundary.test.ts
[cost]: ../../../packages/protocol/test/audio-flow-cost.test.ts
[guest]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/guest.ts#L63-L84
[metadata-test]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/test/native-cost.test.ts
[destination]: ../../../packages/device/test/render-ownership.test.ts
[transfer-test]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/test/native-ownership.test.ts
[paired]: ../../../tests/e2e/flow-studio.mjs
[studio]: ../../../apps/studio/src/audio/studio.ts#L829-L914
[profile]: ../../../packages/protocol/src/audio-flow-spans.ts
[ownership]: ../../../packages/protocol/test/audio-flow-ownership.test.ts
[peaks]: ../../../packages/protocol/test/audio-flow-native.test.ts
[queue]: ../../../packages/host/src/flow-queue.ts
[slot-test]: ../../../packages/host/test/flow-slots.test.ts
[legacy]: ../../../packages/host/src/pcm.ts
[legacy16]: ../../../packages/protocol/src/index.ts#L557-L578
[receipt-test]: ../../../apps/studio/test/processor-ownership.test.ts
[witness]: ../../../packages/host/test/saturate-witness.test.ts
[route]: ../../../apps/studio/src/audio/module-router.ts#L445-L491
[scheduling]: ../../../packages/host/src/device-flow.ts
[initial]: ../../../packages/host/src/flow-processor.ts#L52-L74
[reservations]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/reservations.ts
[commit-test]: ../../../packages/host/test/flow-work.test.ts
[tempo]: ../../../packages/protocol/src/audio-flow-tempo.ts
[meta]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/native-meta.ts
[keycheck]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/native.ts#L56-L79
[executor]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/executor.ts#L114-L145
[settlement]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/session.ts#L246-L315
[renderer]: ../../../packages/device/src/block-renderer.ts#L46-L98
[listener]: ../../../packages/host/src/device-handle.ts#L71-L125
[reports]: ../../../packages/conformance/test/flow-work.test.ts
[presentation]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/test/native-presentation.test.ts
[module]: ../../../apps/studio/src/audio/module-source.ts#L32-L59
[artifact]: ../../../packages/host/test/artifact.test.ts
[wasm-open]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wasm.ts#L87-L123
[wasm-launch]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wasm/engine.ts#L40-L69
[wasm-check]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wasm/validation.ts#L24-L41
[check-artifact]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/test/wasm-description.test.ts
[deferred]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/private-dispatch.ts
[private-test]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/test/private-dispatch.test.ts
[choice]: ../../../apps/studio/src/audio/effect-placement.ts#L5-L65
[placement]: ../../../packages/host/src/flow-placement.ts
[worker]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/processor-realm.ts#L66-L85
[worker-watch]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/processor-supervisor.ts#L46-L78
[worker-slots]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/processor.ts#L33-L42
[gate-test]: ../../../apps/studio/test/group-readiness.test.ts
[workers]: ../../../tests/e2e/flow-processor.mjs
[strict]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/strict/interpreter.ts#L64-L81
[facade]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/strict/facade.ts#L141-L179
[display]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/strict/worker.ts#L31-L60
[strict-test]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/test/strict-interpreter.test.ts
[strict-effect]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/browser/strict-receipts.mjs
[regions]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wasm/direct.ts#L41-L81
[mailbox]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wasm/work.ts
[zero]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/crates/flow-guest/src/guest.rs
[rust-call]: ../../../flow-guests/device/src/render.rs#L33-L65
[supervisor]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wasm/supervision.ts
[region-test]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/test/wasm-direct.test.ts
[meter-test]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/test/wasm-fuel.test.ts
[alloc]: ../../../flow-guests/device/tests/processor/mailbox.rs
[vm-entry]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/crates/flow-meter/src/processor.rs#L80-L102
[vm-exit]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/crates/flow-meter/src/bridge.rs#L37-L54
[grants]: ../../../packages/host/src/flow-mount.ts#L51-L83
[guest-check]: ../../../flow-guests/tests/rejections.test.mjs
[packed]: ../../../packages/protocol/src/audio-flow.ts#L91-L164
[wire]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wire.ts
[pcm]: ../../../packages/protocol/src/audio-flow-pcm.ts#L25-L68
[message-test]: ../../../packages/protocol/test/audio-flow.test.ts
[wakeup]: ../../../apps/studio/src/audio/startup-pacing.ts#L42-L87
[graph]: ../../../packages/engine/src/routing.ts#L414-L480
[level]: ../../../apps/studio/src/audio/levels.ts
[sides]: ../../../packages/engine/src/sidechain.ts#L40-L90
[side-test]: ../../../packages/engine/test/sidechain.test.ts
[sum]: ../../../packages/engine/src/bus-input.ts
[settle]: ../../../rust/routing/src/planes.rs
[bus-test]: ../../../packages/engine/test/routing-ownership.test.ts
[ramp]: ../../../rust/routing/src/block.rs#L178-L245
[rust-delay]: ../../../rust/routing/src/delay.rs#L24-L50
[slot]: ../../../packages/engine/src/slot.ts
[strip]: ../../../packages/engine/src/strip.ts
[scratch]: ../../../packages/engine/src/signal-block.ts
[signal-test]: ../../../packages/engine/test/signal-parity.test.ts
[slot-dry]: ../../../packages/engine/test/strip.test.ts
[chains]: ../../../packages/host/src/index.ts#L315-L355
[sink]: ../../../packages/host/src/sink-worker-core.ts#L103-L169
[forward]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/forward.ts
[chain-test]: ../../../packages/host/test/sink-worker.test.ts
[forward-test]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/test/forward.test.ts
[host-worker]: ../../../packages/protocol/src/audio-flow-host.ts#L59-L82
[stages]: ../../../packages/host/src/sink-chain-request.ts#L24-L61
[host-copy]: ../../../packages/protocol/test/audio-flow-host.test.ts
[host-test]: ../../../packages/host/test/flow-native.test.ts
[lease]: ../../../apps/studio/src/audio/module-router.ts#L241-L277
[hops]: ../../../tests/e2e/flow-host-browser.mjs
[governor]: ../../../apps/studio/src/audio/load.ts#L202-L266
[relay]: ../../../tests/bench/standalone/relay/bridge.ts
[relay-test]: ../../../tests/bench/standalone/relay.test.mjs
[mixer]: ../../../packages/worklet/src/mixer.ts#L84-L115
[ring]: ../../../rust/worklet/src/render.rs#L137-L188
[worklet]: ../../../packages/worklet/src/memory.ts#L79-L118
[web-test]: ../../../packages/worklet/test/parity.test.ts
[live]: ../../../iso/build.sh
[bridge]: ../../../apps/desktop/bridge.cjs#L62-L75
[decoder]: ../../../apps/desktop/audio/src/main.rs#L228-L264
[native-mix]: ../../../apps/desktop/audio/src/mixer.rs#L689-L803
[native-test]: ../../../apps/desktop/test/bridge-routing.cjs
[live-test]: ../../../iso/test/flow-playback.test.mjs
[capture]: ../../../packages/worklet/src/capture.ts
[input]: ../../../apps/desktop/bridge.cjs#L195-L206
[fifo]: ../../../rust/routing/src/fifo.rs#L116-L164
[prime]: ../../../apps/studio/src/audio/studio.ts#L67-L68
[capture-test]: ../../../packages/worklet/test/capture.test.ts
[native-capture]: ../../../apps/desktop/test/bridge-pipe.test.cjs#L50-L69
[record]: ../../../apps/studio/src/audio-work.ts#L422-L513
[take-store]: ../../../apps/studio/src/samples.ts#L146-L174
[sample-rate]: ../../../rust/sample/src/pcm.rs#L19-L48
[take-trim]: ../../../apps/studio/src/audio-clips.ts#L331-L345
[sample-id]: ../../../packages/engine/src/audio.ts#L168-L185
[take-test]: ../../../apps/studio/test/record-take.test.ts
[sample-rate-test]: ../../../packages/engine/test/audio.test.ts#L100-L105
[samples]: ../../../packages/protocol/src/audio-flow-samples.ts
[host-samples]: ../../../packages/host/src/device-samples.ts
[upload-test]: ../../../packages/protocol/test/audio-flow-samples.test.ts
[recovery]: https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/apps/studio/src/audio/sink-events.ts#L3-L145
[restore]: https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/apps/studio/src/audio/restore-channel.ts#L24-L85
[restart]: ../../../apps/studio/test/sink-recovery.test.ts
[driver]: ../../../apps/studio/src/bench/driver.ts#L47-L70
[bench]: ../../../apps/studio/src/audio/studio.ts#L1348-L1375
[bench-test]: ../../../apps/studio/test/bench.test.ts
[offline]: ../../../apps/studio/src/audio/offline-spans.ts
[spans]: ../../../packages/device/src/offline-spans.ts
[offline-test]: ../../../apps/studio/test/offline-spans.test.ts
[span-test]: ../../../packages/device/test/offline-spans.test.ts
[bounce]: ../../../packages/engine/src/offline-render.ts
[export]: ../../../rust/export/src/web.rs#L10-L58
[mix]: ../../../rust/export/src/mix.rs#L142-L178
[stem-test]: ../../../packages/engine/test/export-offline.test.ts
[freeze-trim]: ../../../apps/studio/src/state.svelte.ts#L1748-L1776
[silence]: ../../../rust/export/src/freeze.rs#L20-L28
[frozen]: ../../../packages/engine/src/tempo.ts#L143-L160
[freeze-test]: ../../../packages/engine/test/frozen-playback.test.ts
[encode]: ../../../apps/studio/src/audio/wav-export.ts
[render-job]: ../../../apps/studio/src/audio/render-worker.ts#L95-L148
[wav]: ../../../packages/engine/src/wav.ts#L8-L29
[wav-test]: ../../../packages/engine/test/export-wav.test.ts

The [warm Wasm copy probe](verification/wasm-moves/) counts carrier allocations and bytes for direct, metered and interpreted processing. The [busy editor replay](verification/hot-scene/) measures exceptional validation witnesses in an actual graph.
