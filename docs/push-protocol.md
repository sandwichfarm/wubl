# Push MIDI and display protocol

The physical controller and the virtual panel share a decoder, the Studio control surface and a feedback frame. [protocol.ts](../apps/studio/src/push/protocol.ts) contains the MIDI codecs. [display.ts](../apps/studio/src/push/display.ts) draws the Push 2 and 3 screens and handles their optional USB connections.

See the [player guide](../site/guide/guides/ableton-push.md) for gestures and the [test matrix](push-testing.md) for hardware-free checks and physical follow-up.

## MIDI ports

Choose the same unit and port for input and output. Close other applications using the controller first. Prefer **Live** for standalone use. On Push 1, this can appear as **Ableton Push** on Windows or **Ableton Push (Live Port)** on macOS. [Ableton explains why both directions matter](https://help.ableton.com/hc/en-us/articles/209775745-Push-1-pads-do-not-light-up-while-playing-but-control-still-works).

Push 2 starts in Live mode. Its User button reports a press to the host. The host changes the active port with a device-wide SysEx command. Wubl can select Live or User with permission. Without SysEx, the paired port must already be active. Regular pad and button feedback uses standard MIDI. The [Push 2 interface manual, §§2.1–2.5](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc) and the [Push 1 mode reference](https://zcxcore.com/preview/lessons/porting/#sysexpy) describe these messages.

| Model | Port selection in hexadecimal, with `mm` = 00 for Live or 01 for User |
| --- | --- |
| Push 1 | `F0 47 7F 15 62 00 01 mm F7` |
| Push 2 and 3 | `F0 00 21 1D 01 01 0A mm F7` |

On Push 2, [Device Inquiry](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc#213-device-inquiry) sends `F0 7E 01 06 01 F7` and expects a 23-byte reply on the requesting port. The decoder checks Ableton's manufacturer ID, the Push family and member 2. It returns the firmware version without retaining the serial number. The 14-bit build number is least-significant byte first. For example, `01 00 3C 00` means version 1.0.60. The mode reply goes to both ports. [Ableton recommends waiting for any expected reply before sending another command](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc#24-sysex-commands) to avoid dropping responses.

### Push 3 in Control Mode

Connect Push 3 by USB-C to the host running wubl. See [Ableton's Push 3 MIDI FAQ](https://help.ableton.com/hc/en-us/articles/26201367296924-Push-3-MIDI-FAQ) for the port roles. The implementation targets the controller configuration, including a Standalone unit switched to Control Mode. It does not install or run software on Push.

| MIDI cable | Core MIDI | WinMM | wubl |
| --- | --- | --- | --- |
| 1 | Live Port | Ableton Push 3 MIDI | Preferred controller pair |
| 2 | User Port | MIDIIN2 / MIDIOUT2 | Alternate controller pair |
| 3 | External Port | MIDIIN3 / MIDIOUT3 | Ordinary instrument input, excluded from pairing and LED feedback |

With SysEx, wubl sends `F0 7E 7F 06 01 F7`. The 26-byte identity reply starts with `F0 7E 01 06 02 00 21 1D 69 32 03 00`. Family `69 32` decodes to `1969` hex, member 3. The displayed version is the software/build field from this reply. It may differ from the release label on the unit. A different identity stops pairing before mode or LED writes. A single unambiguous pair may continue if a bridge drops the reply.

Live and User can both carry input in Dual mode (`0A 02`). Only the selected input drives the surface. The companion is reserved to avoid duplicate notes. A conflicting mode report stops the session without clearing another host's LEDs or changing its settings.

The pad mode query is `F0 00 21 1D 01 01 1F F7`. The reply inserts one byte before `F7`, with `00` for channel pressure, `01` for poly pressure or `02` for MPE. **Enable MPE** is opt-in and requires a known prior mode. The write uses `1E 02`, followed by a delayed read because the first read can be stale. Disconnect restores the previous pad mode while the output is available. A pulled cable can prevent that write.

These packet layouts and the following control map are adapted from [yuki-is-taka's Push3Spec](https://github.com/yuki-is-taka/Push3Spec/tree/793bc49824960196251a6554249cd8aa08bb1405/docs) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). That project reports measurements from one unit. The gesture assignments, synthesis and virtual controls are wubl's own design.

## Controls and feedback

The application uses zero-based screen coordinates from the top left. The controls use MIDI channel 1 and count rows from the bottom. Push 3 MPE pads also use channels 2–16. The [Push 2 hardware diagram](https://github.com/Ableton/push-interface/blob/main/doc/MidiMapping.png), [Push 1 MIDI reference](https://chor.ist/push/midi.html) and [Push 1 button map](https://chor.ist/push/button-ccs.txt) are the basis for the earlier fixtures. To check the Push 2 addresses independently, compare the tests with the `Parts` section of [Ableton's JSON map](https://github.com/Ableton/push-interface/blob/main/doc/Push2-map.json). It lists 64 pads, 65 buttons including 30 RGB buttons, 11 encoders and the strip contact.

| Control | Addresses and data, in decimal |
| --- | --- |
| Pads | Note `92 - 8*y + x`. Top left is 92, bottom left is 36. Note Off or Note On with velocity 0 releases a pad. |
| Scene buttons | CC 43 at the top through 36 at the bottom. Button down is 127, up is 0. |
| Display buttons | CC 20–27 for tracks and 102–109 for contextual actions. Both rows are below the Push 1 LCD, with the track row first. On Push 2 and 3 the actions sit above the screen. |
| Encoders | CC 71–78 for the eight lanes, 79 for master, 14 for tempo. Push 1 and 2 have a separate CC 15 swing knob. Relative movement uses seven-bit two's complement, so 127 is −1. |
| Touch sensors | Notes 0–7 for the lanes, 8 for master, 9 for separate swing, 10 for tempo and 12 for the strip. |
| Expression | Channel or polyphonic pressure, pitch bend or CC 1 for the strip, CC 64 and 69 for pedals. |

### Push 3 differences

| Control | Decimal addresses |
| --- | --- |
| Jog wheel | Turn CC 70, left/press/right CC 93/94/95, touch note 11 |
| Clickable knobs | Press CC 15 for tempo/swing and CC 111 for main/track volume |
| Direction pad | Centre CC 91, touch note 13 |
| Browser and display | Add 32, Swap 33, Session screen 34. Session pads remain CC 51. |
| Project and performance | Sets 80, Learn 81, Save 82, Lock 83, New 92, Capture 65 |

On member channels 2–16, Note On binds the raw pad to a finger. CC 74 is local Y, pitch bend is X and channel pressure is Z. Initial Y can precede Note On. A release only frees a matching member and pad. The panel and physical device have separate member assignments. On channel 1 the same CC 74 turns the fourth encoder and pitch bend still belongs to the strip.

wubl uses a ±48 semitone bend range (about 171 counts per semitone), consistent with the [measured sweep](https://github.com/yuki-is-taka/Push3Spec/blob/793bc49824960196251a6554249cd8aa08bb1405/docs/02-controls.md). Poly accepts a live `data` event with action `expression`, mapped MIDI note, bend in semitones, slide in −1…1 and pressure in 0…1. It smooths pitch, filter and gain changes by voice. Pads mapped to the same pitch share a voice. Pressure also sets Repeat velocity. Recorded clips and Capture retain notes and velocities only.

Push 3 feedback targets 64 pads and 71 buttons. The 34 RGB buttons include Main, Capture, Lock and the direction pad centre. The five jog and knob press addresses receive no light writes. See [Push3Spec's LED measurements](https://github.com/yuki-is-taka/Push3Spec/blob/793bc49824960196251a6554249cd8aa08bb1405/docs/03-leds.md).

Each new session sends a full LED frame. Changes send only differing wire values. Wubl drives blinking through those updates because Push 2 can require a separate MIDI Start message to animate in User mode. See the [animation rules in §2.6.8](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc#268-led-animation).

Push 1 has four-color track and scene buttons, an RGB action row and dim/bright buttons elsewhere. Wubl uses the [Push 1 pad color chart](https://chor.ist/push/pad-colors.txt). Push 2 has separate RGB and monochrome palettes. Wubl uses [Ableton's documented presets](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc#265-default-color-palettes) including green 126 and red 127. Secondary hues are approximate. For example, [push2-python](https://github.com/ffont/push2-python/blob/master/push2_python/constants.py) and an [earlier community color chart](https://cycling74.com/forums/push-2-color-codes) disagree on yellow and turquoise. Wubl follows push2-python for those hues and uses index 3 for both orange and amber. The hardware's firmware, power and current palette affect the result. Wubl leaves palette programming, calibration and flash storage alone.

## Displays

**Push 1** uses four rows of 68 printable characters. Each row is a separate 77-byte SysEx packet, including its framing. Wubl converts unsupported characters to safe ASCII before rendering the virtual LCD or transmitting a row. MIDI without SysEx still supports pads, buttons and encoders.

**Push 2 and 3** use a separate [WebUSB](https://developer.chrome.com/docs/capabilities/usb) permission in a supporting secure context. The chooser filters by the paired model, `2982:1967` for Push 2 or `2982:1969` for Push 3. Wubl claims only interface 0 and sends to bulk OUT endpoint 1. See [push-tethered-app's display notes](https://github.com/federico-pepe/push-tethered-app/blob/5bb4be81a30989a89084617e3180365dacf0be83/docs/protocol/display.md) for the shared wire format. Some machines require a compatible USB driver or OS permission for this interface. A rejected request, unavailable interface or failed USB write leaves MIDI available.

The [Push 2 backlight](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc#212-display-backlight) is controlled separately over MIDI SysEx. Command `09` reads the brightness and `08` sets it without a reply. The value ranges from 0 to 255, split into seven low bits and one high bit. USB power alone limits the setting to 100 and reduces backlight current.

When the user enables the USB display with SysEx available, wubl checks brightness. Only an explicit reply of zero triggers a temporary setting of 100. On normal release wubl restores zero. With no reply, an existing nonzero setting, or when another host takes control, wubl leaves the setting alone.

The [Push 2 manual, §3](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc#3-display-interface) specifies the only frame format this driver sends. Each frame starts with a fixed 16-byte header. The payload contains 160 rows of 960 little-endian BGR565 pixels and 128 padding bytes per row, XORed with the repeating bytes `E7 F3 E7 FF`. Twenty 16 KiB writes carry exactly 640 full 512-byte USB packets. A short write or stalled endpoint stops the stream. Wubl serializes frames, keeps only the latest pending update, and repeats a static screen once per second to prevent the hardware's two-second timeout.

If a frame takes longer than one second, Wubl [closes the USB device](https://wicg.github.io/webusb/#dom-usbdevice-close) to abort the transfer and releases the display while MIDI stays active. Each cleanup step has a one-second deadline. A late USB response cannot restart a cancelled frame.

## Reproduce the wire tests

Run `pnpm exec vitest run --project unit apps/studio/test/push-protocol.test.ts apps/studio/test/push-display.test.ts` from the repository root. The fixtures check input bytes, identity and backlight replies, output deltas, LCD text, pixel layout, transfer ordering and cleanup. A real unit is still needed to check OS port naming, firmware response, LED brightness, LCD alignment and USB performance.
