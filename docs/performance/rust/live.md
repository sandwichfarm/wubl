# wubl live offline boot results

The [x86-64 build](https://github.com/sandwichfarm/wubl/actions/runs/51426173628) packaged the Linux archive from the same workflow. Its test merge `a56769e7455d` has the same tree as [378a8ed](https://github.com/sandwichfarm/wubl/commit/378a8ed3f84107c4860f6844817ce42412599885). The ISO grew by 5,515,264 bytes (0.91%). The [recorded measurements](runs/live.json) include artifact IDs, package and module digests, guest timestamps and captured sound lengths.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| v0.31.0 reference image | 604,403,712 | `17f3df25e264c289c0ba7ff21886ac852641d227933ed0eb70629e701b97d9a2` |
| Branch image | 609,918,976 | `604111d6146a7c2ba09a0f1001316d4fcd7bcf9924b3581168eded5f3043331c` |
| Linux package used by the build | 135,120,252 | `930c5e01e095f106b45583acbc592dbe9c11377416be470a7a955ec5c78f6c9b` |

## Starting from RAM and from the drive

The [boot test](../../../iso/test/boot.mjs) uses a virtual USB stick with no network adapter. Startup is guest uptime at the first report with Studio, Cage, the audio engine and PipeWire running. It excludes time before the kernel starts. RAM is whole-guest memory at that report. Peak memory is the highest active sample. The test removes the stick in RAM mode and waits for all four processes to report again with the stick gone. Ctrl+W must close the application and return to the session menu.

| Execution | Image | Mode | Firmware | Startup, s | RAM, MiB | After eject, MiB | Peak, MiB | Sound, dBFS |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| KVM | Port | RAM | BIOS | 13.83 | 1,249 | 1,284 | 1,335 | -12.9 |
| KVM | Port, boot 1 | drive | BIOS | 9.63 | 770 | — | 869 | -12.9 |
| KVM | Port, boot 2 | drive | BIOS | 9.54 | 730 | — | 857 | -12.9 |
| KVM | Port | RAM | UEFI | 13.52 | 1,236 | 1,281 | 1,320 | -12.9 |
| TCG | v0.31.0 | RAM | BIOS | 52.74 | 1,100 | 1,318 | 1,318 | Silent |
| TCG | v0.31.0 | RAM | UEFI | 51.88 | 1,092 | 1,310 | 1,332 | Silent |
| TCG | Port | RAM | BIOS | 50.98 | 1,087 | 1,291 | 1,322 | Silent |
| TCG | Port | RAM | UEFI | 52.20 | 1,115 | 1,298 | 1,331 | Silent |

The KVM tests ran on Linux x86-64. The space bar started playback and the virtual sound card captured audio on all four boots. In drive mode, [two successive boots](../../../iso/test/persistence.sh) opened the same IndexedDB on the ext4 data volume. Both saw the same Studio port. On the second boot the previous log matched the first log byte for byte and the new log differed.

For the local comparison, QEMU emulator version 11.1.2 emulated x86-64 on Apple silicon. The order was reference BIOS, port BIOS, port UEFI and reference UEFI. We used a short temporary directory alias for the QEMU control socket after the longer path exceeded the local socket name limit. The earlier attempts ended before any guest ran. Software emulation can miss real-time audio deadlines. Use KVM for the audio check and compare timings only within the same execution mode. Physical USB devices, Secure Boot and audio interfaces remain unverified.

## Repeat the RAM test

Follow the [Live build instructions](../../../iso/README.md) and select the ISO. Use an empty output directory with a short path. Select `kvm` on a Linux host with KVM support or `tcg` for software emulation.

```sh
node iso/test/boot.mjs --iso "$image" --offline --accel "$accel" --firmware bios --out "$dir/bios"
node iso/test/boot.mjs --iso "$image" --offline --accel "$accel" --firmware uefi --out "$dir/uefi"
```

## Second KVM run

[e615845](https://github.com/sandwichfarm/wubl/actions/runs/51454696959) passed all four boots again. The BIOS and UEFI reports carry identical [image and package data](runs/live-repeat.json). Both name test merge `6a215ee177cd`. The digests for Studio, all four Wasm files, the audio helper, the relay and the verifier matched the first run. The two Linux archives and images have different digests. The second image has the same size and reported SHA-256 `ce03b2b6ae7cfc3a7c74f2839e6e01fd66416421ca3f1753b14d5aaec866f9c0`. We checked the second pair of boot archives locally and took the image digest from their records.

| Boot | Firmware | Startup, s | RAM, MiB | After eject, MiB | Peak, MiB | Sound, dBFS |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| RAM | BIOS | 16.74 | 1,207 | 1,251 | 1,330 | -12.9 |
| Drive 1 | BIOS | 15.07 | 726 | — | 829 | -12.9 |
| Drive 2 | BIOS | 15.37 | 728 | — | 862 | -12.9 |
| RAM | UEFI | 15.89 | 1,210 | 1,280 | 1,348 | -12.9 |

All four audio captures contain signal. Both RAM boots stayed active after eject. The two drive boots again shared the Studio port and the second loaded the exact preceding IndexedDB log. Runner load was uncontrolled, so the timing difference alone cannot establish a change in startup performance.

## Third KVM run

[ee24d24](https://github.com/sandwichfarm/wubl/actions/runs/51471805152) passed all four boots again. The BIOS and UEFI reports carry identical [image and package data](runs/live-acid.json). Both name test merge `3841068d8ce2`. The digests for Studio, all four Wasm files, the audio helper, the relay and the verifier matched the first run. We checked the two boot archives locally. Both report the same image size as before and SHA-256 `7b49633ae49e20482139f3c8567f80ed37fc5b08530deaaed281b6fca6f7e896` for this image.

| Boot | Firmware | Startup, s | RAM, MiB | After eject, MiB | Peak, MiB | Sound, dBFS |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| RAM | BIOS | 13.83 | 1,238 | 1,278 | 1,333 | -12.9 |
| Drive 1 | BIOS | 9.70 | 741 | — | 823 | -12.9 |
| Drive 2 | BIOS | 9.61 | 724 | — | 805 | -12.9 |
| RAM | UEFI | 15.65 | 1,211 | 1,288 | 1,346 | -12.9 |

Both RAM boots continued after disk removal. The second drive boot loaded the saved log from the first. Ctrl+W shut down each session.
