# @wubl/host

Studio uses this private package to launch one processor per device instance. Each instance has one ordered [standalone FLOW](../../vendor/README.md) session. The [Wubl audio profile](../protocol/README.md) specifies intervals, stereo samples, events and reports. Studio chooses the graph, source, permissions and scheduling policy.

## Choose a source

| Selection | How the host admits it |
| --- | --- |
| New single-file HTML | The [frame policy](src/flow-placement.ts) sends an unpinned document to the restricted runner. Its script uses `window.flow.define` and synchronous callbacks. |
| Reviewed application HTML | A separate application pin must match the exact build. A processor worker also requires the reviewed document and program identities. |
| Wasm | The supervised worker checks the module, copies the authorized spans into private memory and returns only the exact output range. Unpinned code is metered. |
| Archived standalone build | [Archive lookup](src/history-store.ts) checks the selected address, protocol, projection, digest and decompressed size. A [permit](src/archive.ts) follows the verified source and matching handle. The [approved inventory](history/README.md) preserves the original packed or native HTML carrier. A native archive cannot select a processor worker. |
| Historical Napplet HTML | The [supervisor](src/legacy-supervision.ts) installs a guarded guest adapter in an opaque sandbox. Older inbound INC and NAP-FLOW callbacks use native Work and Result on the same FLOW session. |

A saved pin identifies a version. Only a host-owned registry can grant a reviewed execution policy. The [resolver](src/resolve.ts) rechecks signed events and blobs, including project copies. For a historical multi-file publication the [in-memory proof](src/legacy-publication.ts) ties the decoded index page to the signed aggregate. Copying an editor document cannot transfer this authority. Keep unavailable versions stopped until the user can restore the bytes or deliberately replace the module.

## Deliver an interval

1. [Mount the projection](src/flow-mount.ts) and wait for one valid introduction. Send `configure` and wait for the corresponding `ready`. The host [tracks each configuration](src/flow-processor.ts) through sample transfers and ignores superseded acknowledgements.
2. Submit the same absolute frame interval to each processor in the chain. Grant transfer only to a whole, exclusive main input after the final reader. The [bounded queue](src/flow-queue.ts) snapshots borrowed storage before returning to the caller. Preserve a private witness for any pass-through peak beyond ±4.
3. Check each Result against its reservation, including the ordinal, interval, sample count, sample values and reports. [Delivery](src/device-handle.ts) rechecks ownership between callbacks. Cancellation suppresses publication while outstanding work retains its credit until retirement.
4. On worker loss, [recover](src/sink-reconnect.ts) only unambiguous routes. A new configuration invalidates affected chains. Revoke the binding and dispose the projection on teardown.

Workbench uses [audition](src/device-audition.ts) and the [quarantine checks](src/device-trial.ts) off the mixer graph. The [architecture](../../docs/01-architecture.md#current-processor-path) describes how playback, live input and offline rendering use these boundaries.
