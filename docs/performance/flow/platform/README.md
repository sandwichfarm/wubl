# Wubl Live and desktop package checks

These [pull request](https://github.com/sandwichfarm/wubl/pull/208) jobs test x64 packages
and the bootable image. The job links identify CI outcomes. Each artifact link points to a
time-limited download. The [checksums](SHA256SUMS) cover this report and its local JSON records.

**W4 failed the Linux package job during 64-module playback.** Its previously verified
archive remained available for the image build. The separate Live boots exercise smaller
projects. Each row counts successful jobs or boots for that revision alone.

| Revision | Linux | Windows | Image | Firmware jobs | Offline boots |
| --- | ---: | ---: | ---: | ---: | ---: |
| W2 | 1/1 | 1/1 | 1/1 | 2/2 | 8/8 |
| W3 | 1/1 | 1/1 | 1/1 | 2/2 | 8/8 |
| W4 | 0/1 | 1/1 | 1/1 | 2/2 | 8/8 |
| W8 | 1/1 | 1/1 | 1/1 | 2/2 | 8/8 |

## [W2 · run 51928225900](https://github.com/sandwichfarm/wubl/actions/runs/51928225900)

[PR head `47a0d07af09b`](https://github.com/sandwichfarm/wubl/commit/47a0d07af09be4a8eae13d9b162fd82712f02100) was tested through the synthetic merge
`f969712a26472f4b883fb89ceaee133805617416` with base [`fcdf6ae9cbc8`](https://github.com/sandwichfarm/wubl/commit/fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2).
[Raw receipts](w2.json) include every boot, the artifact identities and expiry dates.
The [Live fixture description](https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/iso/README.md#mixed-flow-playback) records the intended projections.

| Job | Status | Recorded checks | CI artifact |
| --- | --- | --- | --- |
| [Linux x64](https://github.com/sandwichfarm/wubl/actions/runs/51928225900/job/160554348675) | success | Install twice, reopen, device checks and matching WAV | [17905461103](https://github.com/sandwichfarm/wubl/actions/runs/51928225900/artifacts/17905461103) |
| [Windows x64](https://github.com/sandwichfarm/wubl/actions/runs/51928225900/job/160554348741) | success | Install twice, reopen, device checks and matching WAV | [17906090105](https://github.com/sandwichfarm/wubl/actions/runs/51928225900/artifacts/17906090105) |
| [Live image](https://github.com/sandwichfarm/wubl/actions/runs/51928225900/job/160558790393) | success | Linux bundle, ISO digest and readback from a file | [17905348543](https://github.com/sandwichfarm/wubl/actions/runs/51928225900/artifacts/17905348543) |
| [BIOS](https://github.com/sandwichfarm/wubl/actions/runs/51928225900/job/160560236893) | success | 5 boots, mixed replay and virtual output | [17905319041](https://github.com/sandwichfarm/wubl/actions/runs/51928225900/artifacts/17905319041) |
| [UEFI](https://github.com/sandwichfarm/wubl/actions/runs/51928225900/job/160560236891) | success | 3 boots, mixed replay and virtual output | [17905252739](https://github.com/sandwichfarm/wubl/actions/runs/51928225900/artifacts/17905252739) |

The [shared Studio input](https://github.com/sandwichfarm/wubl/actions/runs/51928225900/artifacts/17904173209) yielded Studio tree SHA-256
`f7a5e08ef488d50a21f28bfac7c8ca21ceae236ddfdf27835e56d66d40e31c44` in both packages and the Live package receipt.
Electron / Chromium 45.7.0 / 156.0.8078.129 used the Rust mixer with a simulated driver.
Both package smoke exports matched `40174f524ad4e5844997fba872e9a626e65d0e1fd44f5221258533a91b1bb2ce`.
The ISO `wubl-live-0.31.0-amd64.iso` has 618,067,968 bytes and SHA-256
`ab15e20bf0999a93a4938013dbf205e3ffa46eb75bba7a61c0b699915258fa59` according to the image and boot checks.

| Firmware | Mixed boot | Studio port | Peak dBFS | Left drop dB | Right rise dB |
| --- | --- | ---: | ---: | ---: | ---: |
| BIOS | first | 43503 | -15.7 | 18.0 | 18.0 |
| BIOS | second | 43503 | -15.7 | 18.1 | 17.9 |
| UEFI | first | 43503 | -15.7 | 18.0 | 18.0 |
| UEFI | second | 43503 | -15.7 | 17.9 | 18.1 |

The extra BIOS drive boots both opened port 46719.

## [W3 · run 51932069482](https://github.com/sandwichfarm/wubl/actions/runs/51932069482)

[PR head `81748594207b`](https://github.com/sandwichfarm/wubl/commit/81748594207bc90dd94021ddac05911f2245bc6f) was tested through the synthetic merge
`5c041cd16a7f8a398d3f218e52a6e3cf54e670eb` with base [`fcdf6ae9cbc8`](https://github.com/sandwichfarm/wubl/commit/fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2).
[Raw receipts](w3.json) include every boot, the artifact identities and expiry dates.
The [Live fixture description](https://github.com/sandwichfarm/wubl/blob/81748594207bc90dd94021ddac05911f2245bc6f/iso/README.md#mixed-flow-playback) records the intended projections.

| Job | Status | Recorded checks | CI artifact |
| --- | --- | --- | --- |
| [Linux x64](https://github.com/sandwichfarm/wubl/actions/runs/51932069482/job/160565320763) | success | Install twice, reopen, device checks and matching WAV | [17906044735](https://github.com/sandwichfarm/wubl/actions/runs/51932069482/artifacts/17906044735) |
| [Windows x64](https://github.com/sandwichfarm/wubl/actions/runs/51932069482/job/160565320818) | success | Install twice, reopen, device checks and matching WAV | [17907180547](https://github.com/sandwichfarm/wubl/actions/runs/51932069482/artifacts/17907180547) |
| [Live image](https://github.com/sandwichfarm/wubl/actions/runs/51932069482/job/160570070065) | success | Linux bundle, ISO digest and readback from a file | [17905644971](https://github.com/sandwichfarm/wubl/actions/runs/51932069482/artifacts/17905644971) |
| [BIOS](https://github.com/sandwichfarm/wubl/actions/runs/51932069482/job/160571395043) | success | 5 boots, mixed replay and virtual output | [17906872894](https://github.com/sandwichfarm/wubl/actions/runs/51932069482/artifacts/17906872894) |
| [UEFI](https://github.com/sandwichfarm/wubl/actions/runs/51932069482/job/160571395021) | success | 3 boots, mixed replay and virtual output | [17907356583](https://github.com/sandwichfarm/wubl/actions/runs/51932069482/artifacts/17907356583) |

The [shared Studio input](https://github.com/sandwichfarm/wubl/actions/runs/51932069482/artifacts/17905917596) yielded Studio tree SHA-256
`f7a5e08ef488d50a21f28bfac7c8ca21ceae236ddfdf27835e56d66d40e31c44` in both packages and the Live package receipt.
Electron / Chromium 45.7.0 / 156.0.8078.129 used the Rust mixer with a simulated driver.
Both package smoke exports matched `40174f524ad4e5844997fba872e9a626e65d0e1fd44f5221258533a91b1bb2ce`.
The ISO `wubl-live-0.31.0-amd64.iso` has 618,067,968 bytes and SHA-256
`7c540a53f9239dd19d2f1123d3c9af6f029aff1dfe788ad27017371c34fd1601` according to the image and boot checks.

| Firmware | Mixed boot | Studio port | Peak dBFS | Left drop dB | Right rise dB |
| --- | --- | ---: | ---: | ---: | ---: |
| BIOS | first | 35195 | -15.7 | 17.9 | 18.0 |
| BIOS | second | 35195 | -15.7 | 17.9 | 18.1 |
| UEFI | first | 35195 | -15.7 | 18.1 | 17.9 |
| UEFI | second | 35195 | -15.7 | 18.0 | 18.0 |

The extra BIOS drive boots both opened port 38493.

## [W4 · run 51937447035](https://github.com/sandwichfarm/wubl/actions/runs/51937447035)

[PR head `3b59dea84f92`](https://github.com/sandwichfarm/wubl/commit/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571) was tested through the synthetic merge
`d71d41f4da79975d8a2eac206f0899aecce6e517` with base [`fcdf6ae9cbc8`](https://github.com/sandwichfarm/wubl/commit/fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2).
[Raw receipts](w4.json) include every boot, the artifact identities and expiry dates.
The [Live fixture description](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/iso/README.md#mixed-flow-playback) records the intended projections.

| Job | Status | Recorded checks | CI artifact |
| --- | --- | --- | --- |
| [Linux x64](https://github.com/sandwichfarm/wubl/actions/runs/51937447035/job/160582984064) | failure | 64-module playback stopped after the package checks | [17909450747](https://github.com/sandwichfarm/wubl/actions/runs/51937447035/artifacts/17909450747) |
| [Windows x64](https://github.com/sandwichfarm/wubl/actions/runs/51937447035/job/160582983979) | success | Install twice, reopen, device checks and matching WAV | [17908754779](https://github.com/sandwichfarm/wubl/actions/runs/51937447035/artifacts/17908754779) |
| [Live image](https://github.com/sandwichfarm/wubl/actions/runs/51937447035/job/160588482855) | success | Linux bundle, ISO digest and readback from a file | [17908647870](https://github.com/sandwichfarm/wubl/actions/runs/51937447035/artifacts/17908647870) |
| [BIOS](https://github.com/sandwichfarm/wubl/actions/runs/51937447035/job/160589830871) | success | 5 boots, mixed replay and virtual output | [17910005038](https://github.com/sandwichfarm/wubl/actions/runs/51937447035/artifacts/17910005038) |
| [UEFI](https://github.com/sandwichfarm/wubl/actions/runs/51937447035/job/160589830924) | success | 3 boots, mixed replay and virtual output | [17908683304](https://github.com/sandwichfarm/wubl/actions/runs/51937447035/artifacts/17908683304) |

The [shared Studio input](https://github.com/sandwichfarm/wubl/actions/runs/51937447035/artifacts/17907979357) yielded Studio tree SHA-256
`b768b35a9e710f5a67b84d1148b4756f6c3c17a9f6aa81b82fca4d3f4f678d73` in both packages and the Live package receipt.
Electron / Chromium 45.7.0 / 156.0.8078.129 used the Rust mixer with a simulated driver.
Both package smoke exports matched `40174f524ad4e5844997fba872e9a626e65d0e1fd44f5221258533a91b1bb2ce`.
The ISO `wubl-live-0.31.0-amd64.iso` has 618,217,472 bytes and SHA-256
`580b810dfce8a7bffff31704eacffd27c63cd85bb8a2bd7c0eda026485ca0b38` according to the image and boot checks.

| Firmware | Mixed boot | Studio port | Peak dBFS | Left drop dB | Right rise dB |
| --- | --- | ---: | ---: | ---: | ---: |
| BIOS | first | 38823 | -15.7 | 17.9 | 18.0 |
| BIOS | second | 38823 | -15.7 | 18.1 | 18.0 |
| UEFI | first | 38823 | -15.7 | 18.1 | 18.0 |
| UEFI | second | 38823 | -15.7 | 18.2 | 18.0 |

The extra BIOS drive boots both opened port 44327.

## [W8 · run 51957953949](https://github.com/sandwichfarm/wubl/actions/runs/51957953949)

[PR head `acd831bfd5ab`](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4) was tested through the synthetic merge
`b675f1fedf8d7aed7efda075c386c60cd2d849ed` with base [`fcdf6ae9cbc8`](https://github.com/sandwichfarm/wubl/commit/fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2).
[Raw receipts](w8.json) include every boot, the artifact identities and expiry dates.
The [Live fixture description](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/iso/README.md#mixed-flow-playback) records the intended projections.

| Job | Status | Recorded checks | CI artifact |
| --- | --- | --- | --- |
| [Linux x64](https://github.com/sandwichfarm/wubl/actions/runs/51957953949/job/160647835652) | success | Install twice, reopen, device checks and matching WAV | [17916133769](https://github.com/sandwichfarm/wubl/actions/runs/51957953949/artifacts/17916133769) |
| [Windows x64](https://github.com/sandwichfarm/wubl/actions/runs/51957953949/job/160647835642) | success | Install twice, reopen, device checks and matching WAV | [17916987899](https://github.com/sandwichfarm/wubl/actions/runs/51957953949/artifacts/17916987899) |
| [Live image](https://github.com/sandwichfarm/wubl/actions/runs/51957953949/job/160653026454) | success | Linux bundle, ISO digest and readback from a file | [17917406004](https://github.com/sandwichfarm/wubl/actions/runs/51957953949/artifacts/17917406004) |
| [BIOS](https://github.com/sandwichfarm/wubl/actions/runs/51957953949/job/160654258943) | success | 5 boots, mixed replay and virtual output | [17917427529](https://github.com/sandwichfarm/wubl/actions/runs/51957953949/artifacts/17917427529) |
| [UEFI](https://github.com/sandwichfarm/wubl/actions/runs/51957953949/job/160654259004) | success | 3 boots, mixed replay and virtual output | [17917570503](https://github.com/sandwichfarm/wubl/actions/runs/51957953949/artifacts/17917570503) |

The [shared Studio input](https://github.com/sandwichfarm/wubl/actions/runs/51957953949/artifacts/17916321933) yielded Studio tree SHA-256
`721ba7c8f2764fb3e3177b356cc426726613e3fb007df4e876cdfe4b296f7f74` in both packages and the Live package receipt.
Electron / Chromium 45.7.0 / 156.0.8078.129 used the Rust mixer with a simulated driver.
Both package smoke exports matched `40174f524ad4e5844997fba872e9a626e65d0e1fd44f5221258533a91b1bb2ce`.
The ISO `wubl-live-0.31.0-amd64.iso` has 618,072,064 bytes and SHA-256
`cafa7f454d3d825c8f6b1ad323aa4cdc1896886352f2ee3ff73a9292070dca61` according to the image and boot checks.

| Firmware | Mixed boot | Studio port | Peak dBFS | Left drop dB | Right rise dB |
| --- | --- | ---: | ---: | ---: | ---: |
| BIOS | first | 43995 | -15.7 | 18.1 | 17.9 |
| BIOS | second | 43995 | -15.7 | 18.1 | 18.1 |
| UEFI | first | 43995 | -15.7 | 17.9 | 18.0 |
| UEFI | second | 43995 | -15.7 | 18.2 | 18.0 |

The extra BIOS drive boots both opened port 38435.

The W8 desktop workflow verified these package files inside the linked artifact ZIPs.

| W8 package | Archive SHA-256 from the job |
| --- | --- |
| `wubl-linux-x64.tar.gz` | `8331248c98644d334c50fc254c748098518d059c885506aaf46e605e2a00329c` |
| `wubl-windows-x64.zip` | `6e6cbaf99a676bfc8c993fb73e8a8524fe0329d55ca9b3b23966061cee43f647` |

The [local W8 macOS build](../desktop/w8/) has a different Studio digest. The Linux
and Windows results here cover the shared CI build. The separate browser checks
are outside this desktop workflow.

## W4 Linux playback failure

[Issue #226](https://github.com/sandwichfarm/wubl/issues/226) tracks this failure. The [Linux job](https://github.com/sandwichfarm/wubl/actions/runs/51937447035/job/160582984064)
exited with code 1. Its
[64-module check](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/tests/e2e/headroom.mjs#L90-L99) confirmed that all 64 processors
had reached streaming before playback. The
[playback guard](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/tests/e2e/fixtures/headroom.mjs#L119-L139) then caught a stop
on track 0, slot 1. Saturate had 407 replies and
21 outstanding requests. Its
[watchdog](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/apps/studio/src/audio/health.ts#L33-L47) reported “no audio for 1501 ms”.
This describes a gap in replies. The test used a simulated driver and did not identify
the cause. It stopped before switching editor views or running its two scene exports.

| Observation after the stop | Streaming | Starved | Stopped |
| --- | ---: | ---: | ---: |
| Engine | 12 | 51 | 1 |
| Published UI | 10 | 53 | 1 |

Both sidechain inputs were detected. The guard never confirmed a common interval
with all 64 replies, above-limit mixer input and nonzero master output. The snapshot
recorded 3,759 jobs, a 150 ms horizon and a rise of
80,228 in the accumulated ring starvation counter. Multiple rings
can miss the same quantum. This counter does not give a count of physical dropouts.
The [raw observation](w4-linux-headroom.json) preserves all 11,533 original
JSON bytes, including every processor mismatch. Its SHA-256 is `6946be2d2036e7f22d50114e34aeab1333d7cf908edceed08b7aa87eebd3d7e4`.

Saturate appears in 1 of the 54 distinct device mismatches.
Even counting all 10 unlisted modules as Saturate gives at most 11 eligible inserts.
That falls below the [worker threshold](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/apps/studio/src/audio/effect-placement.ts#L5-L52)
of 32. This bound comes from the module identities. The snapshot contains no worker trace.

The [failure artifact](https://github.com/sandwichfarm/wubl/actions/runs/51937447035/artifacts/17909400450) preserves the earlier, smaller
smoke checks. All four projection pairs reported matching reference PCM and export
hashes. Each snapshot read 18 on the cumulative XRUN counter. These readings
share a session and must not be added together. The Linux smoke produced the mixed
Live seed on port 38823. The [W4 receipt](w4.json) includes the artifact
digest, individual report hashes and the observations that preceded the failure.

## What the Live checks cover

Each firmware booted offline in QEMU with KVM. The ordinary boot and both mixed boots
loaded into RAM. Reports show the virtual USB stick attached and then absent at a later
guest uptime while Studio, the audio engine, Cage and PipeWire were running. All boots
reported nonzero output after Space and exited successfully.

The two mixed boots reused one disposable profile per firmware. The synthetic song pairs
Wasm Acid with iframe Saturate on the left and iframe Acid with Wasm Saturate on the right.
The image job takes the seed from the Linux smoke artifact. The seeded Studio port
persisted. The first IndexedDB log appeared as the previous log
on boot two and the new log differed. **BIOS alone** ran an additional pair of direct
USB boots to check profile persistence while the stick remained attached.

The mixed tables report the original virtual sound card checks. A separate read of each complete
mixed WAV also found L/R/L/R, at least four 25 ms windows per note, 425–575 ms beat spacing
and the two opposite 15–21 dB changes. Its windows start at file origin. The exact byte
offset of Space was not recorded. The final WAV continues through shutdown, so these two
measurements have different origins. Sound alone cannot identify a projection. The W4 incident ZIP supplies the earlier Linux guest checks and seed port.

## Scope of verification

For each run, the offline check verified both boot ZIPs against their recorded SHA-256 values, compared
the extracted records with their ZIP members and checked the job logs against the workflow
and artifact metadata. The package archives and ISO were checked in CI. Their hashes here
come from those receipts. An artifact ZIP digest covers a different object from the package
or ISO inside it. The Linux PR job includes mixed, historical and 64-module regression steps.
For successful Linux jobs the conclusion is job-level evidence. The logs supply
no equivalent per-processor success snapshot. The Windows job has a separate smoke path.

The JSON retains the boot result fields with runner paths reduced to basenames, structured
guest reports, source hashes and image provenance. Audio, screenshots, database contents
and console text are omitted. Report times and guest memory samples describe VM state only.
These checks provide no physical hardware, microphone, latency, throughput or capacity result.
