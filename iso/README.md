# wubl live

A bootable image for any 64-bit x86 PC. Flash it to a USB stick or SD card, start the machine from
it, and the boot menu loads wubl into memory. Once the screen says so, pull the stick out: wubl
keeps running full screen, with the whole machine to itself.

```
iso/build.sh                  # build iso/out/wubl-live-<version>-amd64.iso (Docker)
iso/flash/wubl-flash          # write it to a stick or card (macOS, Linux)
node iso/test/boot.mjs --iso iso/out/wubl-live-*.iso --firmware uefi   # boot it in QEMU, headless
```

On Windows, write the `.iso` with Rufus ("DD image" mode) or balenaEtcher.

## Download

Every release carries the image, built from that release's Linux build and booted under BIOS and
UEFI before it is attached:
[wubl-live-amd64.iso](https://github.com/sandwichfarm/wubl/releases/latest/download/wubl-live-amd64.iso)
and its checksum,
[wubl-live-amd64.iso.sha256](https://github.com/sandwichfarm/wubl/releases/latest/download/wubl-live-amd64.iso.sha256).
The image comes last in a release, some minutes after the desktop builds. Check it before
flashing:

```
sha256sum -c wubl-live-amd64.iso.sha256     # Linux
shasum -a 256 -c wubl-live-amd64.iso.sha256 # macOS
```

`wubl-flash` does the same check on its own when the `.sha256` is beside the image. The release's
`SHA256SUMS` lists the image too.

## Checking a pull request

The desktop workflow supplies its tested Linux x64 package to `iso-verify.yml`. Before building
the image, `check-bundle.mjs` checks the commit, version, archive, native executables and studio
assets against the package manifest and validates the Wasm files. To repeat this with a downloaded
`wubl-linux-x64-<commit>` artifact extracted to `linux/`, start at the repository root on the same
commit and choose a fresh output directory.

```sh
node iso/check-bundle.mjs linux unpacked
iso/build.sh --bundle unpacked/wubl-linux-x64
node --test iso/test/*.test.mjs
```

CI checks the image digest, boots offline with KVM under BIOS and UEFI, removes the virtual USB
stick after loading into RAM and requires nonzero samples at the virtual sound card after pressing
Space. The BIOS job also boots twice directly from the stick with a disposable ext4 `WUBLDATA`
disk. It checks that the studio reopens IndexedDB on the same local port after shutdown.

### Mixed FLOW playback

The Linux desktop smoke also supplies `desktop/flow-live.json` from the same package. It creates a
blank browser partition with just one synthetic song, then reopens that song in a fresh profile.
The packaged Rust mixer uses a simulated output clock. Its report in `desktop/flow.json` includes
the four projection pairings, reference PCM and export hashes, the restored pins and the recorded
gain changes. Only the fixture's port and database files go into the temporary Live profile.

The BIOS and UEFI jobs each boot into RAM twice with the same disposable data disk. Each boot
removes the virtual USB stick before playing this song offline. The test checks the seeded port
and verifies that the second boot rotated the first boot's IndexedDB log.
Acid alternates left and right at 120 BPM. The left track runs Wasm Acid through iframe Saturate.
The right runs iframe Acid through Wasm Saturate. Between each track's two notes, the left insert
drops 18 dB and the right rises 18 dB. The test checks the order, spacing and relative levels at
the virtual sound card. This rejects the demo, a missing track and a bypassed insert. Equivalent
implementations produce identical audio, so the WAV alone cannot identify the projection used by
the guest. The desktop report checks each loaded projection against its saved artifact hash.

On a Linux host with KVM and e2fsprogs, use the matching desktop artifact and verified image.

```sh
iso/test/flow-live.sh iso/out/wubl-live-*.iso linux/desktop/flow-live.json test-results/iso/bios/flow bios
iso/test/flow-live.sh iso/out/wubl-live-*.iso linux/desktop/flow-live.json test-results/iso/uefi/flow uefi
```

In `flow/first/result.json` and `flow/second/result.json`, `checks.flow` records note onsets
and both gain changes. The QEMU WAV
recording tests playback through the guest OS. It gives no measurement of physical audio latency.

### Evidence artifacts

The `live-image-<commit>` artifact includes `provenance.json` with the image and Linux package
hashes. The top-level `bytes` counts the ISO. Each `iso-boot-<firmware>-<commit>` artifact includes
the last report with the stick attached and a newer report showing it gone while the studio,
engine, Cage and PipeWire still run from RAM. In `result.json`, `checks.processes` records the first
sample with all four running and peak whole-guest memory through playback. Uptime is measured
since kernel boot. The UI can take longer to paint. The artifact includes screenshots, logs and
recorded WAV. For a local software-emulated boot, pass `--offline --accel tcg` to `test/boot.mjs`.
TCG can be too slow to render audio in real time, so that run cannot certify sound.

## What happens when it boots

1. **Boot menu** (GRUB, BIOS and UEFI). It offers *load wubl into memory* (the default),
   *run wubl from this drive*, *safe graphics* (no display drivers), and a keyboard layout picker.
2. **Loader** (`rootfs/usr/lib/live/boot/9995-wubl.sh`). It copies the system image into RAM with a
   progress bar, shows speed and time left, then checks the copy against the SHA-256 written at
   build time. Then it lets go of the drive and says *you can remove the drive now*. With too little
   memory (image + 1.5 GiB) or a bad read, it says so and runs from the drive instead.
3. **Session** (`rootfs/usr/lib/wubl/session`). The performer is logged in automatically on the
   first console, and wubl starts full screen in [cage](https://github.com/cage-kiosk/cage), a
   Wayland compositor that shows one application and nothing else. When wubl closes, a menu
   offers: open wubl again, Wi-Fi, power off, restart, shell.

The console screens use the wubl palette (set with the console's own palette escape) and only
glyphs from the kernel's built-in font, so nothing renders as boxes. The boot menu's images are
drawn from the same block-character logo by `boot/render-assets.mjs`.

## Size

| part | size |
|---|---|
| wubl (Electron + the Rust audio engine, English locale only) | 284 MB unpacked |
| system image (squashfs, zstd 19) | about 500 MB |
| kernel + initramfs (with early display drivers) | about 75 MB |
| **ISO** | **about 600 MB**; fits any 1 GB stick |

Loading into memory needs roughly 2.1 GB of RAM, so 4 GB machines run from RAM comfortably. Below
that, it runs from the drive.

## Why Debian 13

wubl's desktop build is Electron (Chromium, glibc) plus a Rust engine that talks to ALSA through
cpal and reads MIDI through midir (the ALSA sequencer). The base has to run that well, on unknown
hardware, from RAM, and stay small.

| | Debian 13 + live-boot | Arch (archiso) | Alpine (diskless) | Ubuntu (casper) | NixOS |
|---|---|---|---|---|---|
| runs the Electron build (glibc) | yes | yes | no: musl | yes | yes |
| copy to RAM, maintained | `toram` | `copytoram` | native | `toram` | `copytoram` |
| release model | stable, 5 years with LTS | rolling | stable | stable | stable |
| PipeWire / rtkit / JACK | 1.4 | latest | yes | yes | yes |
| realtime kernel available | `linux-image-rt-amd64` | `linux-rt` | no | `linux-realtime` (Pro) | yes |
| non-free firmware, official | yes (`non-free-firmware`) | yes | partly | yes | opt-in |
| signed shim for Secure Boot | yes | no | no | yes | no |
| builds in an unprivileged container | yes (this repo) | needs privileges | yes | needs privileges | needs Nix |

Debian wins on predictability: the same packages on every build, security updates without
surprises, and the widest firmware coverage under an official section. Alpine's diskless mode is
the purest load-to-RAM design, but Electron does not run on musl. Arch has newer kernels, but a
rolling base makes every rebuild a different system. Ubuntu is Debian plus snaps and size.

## Audio and devices

What is in the image, and why:

- **PipeWire** with its ALSA, PulseAudio and JACK faces, and WirePlumber. The wubl engine opens the
  ALSA `default` device, which PipeWire serves, so wubl shares the interface with Chromium's audio
  and the microphone, follows hot-plugged USB interfaces, and JACK clients will work later. The
  graph defaults to 48 kHz at 256 frames (5.3 ms), with 44.1 / 88.2 / 96 kHz allowed so
  interfaces switch rate without resampling. Devices are never suspended, so there are no pops and
  no lost first notes.
- **Realtime**: the `audio` group gets rtprio 95 and unlimited memlock; rtkit is installed. The
  kernel boots with `preempt=full threadirqs` (low-latency scheduling on Debian's stock kernel)
  and `usbcore.autosuspend=-1`, so USB audio and MIDI interfaces are never put to sleep mid-take.
  Onboard HDA power saving is off.
- **MIDI**: ALSA sequencer and USB-MIDI modules are in the kernel. midir (wubl's engine) and
  Chromium's Web MIDI both read the sequencer, so a USB keyboard or controller works when wubl
  gains MIDI support, with nothing to add here.
- **Firmware**: Intel SOF (most laptop audio since 2019), Intel and AMD graphics, Realtek, Intel
  and Atheros Wi-Fi, and microcode for both vendors.
- **Input**: keyboards and mice through libinput in cage; layout from the boot menu
  (`wubl.keymap=`).
- **Displays**: Mesa (GPU rendering on Intel, AMD and nouveau), the kernel's simple framebuffer
  otherwise. When no GPU driver loads, cage renders on the CPU. Screens 2400 pixels or wider get
  1.5× or 2× scaling.
- **Storage**: USB sticks and SD cards mount themselves under `/media/<label>` (FAT, exFAT, NTFS,
  ext4), so wubl's save and export dialogs reach them.
- **Network**: wired connects by itself (systemd-networkd); Wi-Fi is joined from the session menu
  (iwd).

## Keeping your work

Everything runs in memory, **including your projects**: they are gone at power-off unless you
save them. Two ways:

- Export (FILE → save / export `.wubl.zip`) to a USB stick; it shows up under `/media`.
- Label a drive or partition `WUBLDATA` (ext4 or exFAT). When it is attached at boot, wubl keeps
  its whole profile (projects, settings) on it, across boots. On ext4, the performer (user ID
  1000) needs permission to create or write `wubl/profile` on the drive.

## Not done yet

- **Secure Boot**: the image boots with GRUB built by `grub-mkrescue`, which is not signed. Turn
  Secure Boot off in the firmware settings (the boot menu has an entry for them on UEFI machines).
  Debian's signed shim and GRUB are the way to fix this.
- Only 64-bit x86 (amd64). Electron does not ship 32-bit Linux builds.
- Tested in QEMU (SeaBIOS and OVMF, USB stick, intel-hda) only, not yet on real hardware.

## Files

| path | what |
|---|---|
| `build.sh` | fetches and checks the wubl release (or takes a local bundle), builds the image |
| `Dockerfile` | the system: Debian 13, packages, wubl in `/opt/wubl`, configuration |
| `make-iso.sh`, `Dockerfile.builder` | squashfs, boot menu fonts, `grub-mkrescue` |
| `rootfs/` | files laid over the system (audio, realtime, automount, session, loader) |
| `boot/` | boot menu config, theme, and the script that renders its images |
| `flash/wubl-flash` | the flasher |
| `test/boot.mjs` | headless QEMU boot test: menu, loader, stick removal, input, sound |
| `test/terminal-shot.mjs` | renders a recorded terminal session (the flasher) as an image |
