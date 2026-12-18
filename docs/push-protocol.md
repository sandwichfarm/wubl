# Push MIDI and display protocol

The physical controller and the virtual panel share a decoder, the Studio control surface and a feedback frame. [protocol.ts](../apps/studio/src/push/protocol.ts) contains the MIDI codecs. [display.ts](../apps/studio/src/push/display.ts) draws the Push 2 screen and handles its optional USB connection.

See the [player guide](../site/guide/guides/ableton-push.md) for gestures and the [test matrix](push-testing.md) for hardware-free checks and physical follow-up.

## MIDI ports

Choose the same unit and port for input and output. Close other applications using the controller first. Prefer **Live** for standalone use. On Push 1, this can appear as **Ableton Push** on Windows or **Ableton Push (Live Port)** on macOS. [Ableton explains why both directions matter](https://help.ableton.com/hc/en-us/articles/209775745-Push-1-pads-do-not-light-up-while-playing-but-control-still-works).

Push 2 starts in Live mode. Its User button reports a press to the host. The host changes the active port with a device-wide SysEx command. Wubl can select Live or User with permission. Without SysEx, the paired port must already be active. Regular pad and button feedback uses standard MIDI. The [Push 2 interface manual, §§2.1–2.5](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc) and the [Push 1 mode reference](https://zcxcore.com/preview/lessons/porting/#sysexpy) describe these messages.

| Model | Port selection in hexadecimal, with `mm` = 00 for Live or 01 for User |
| --- | --- |
| Push 1 | `F0 47 7F 15 62 00 01 mm F7` |
| Push 2 | `F0 00 21 1D 01 01 0A mm F7` |

On Push 2, [Device Inquiry](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc#213-device-inquiry) sends `F0 7E 01 06 01 F7` and expects a 23-byte reply on the requesting port. The decoder checks Ableton's manufacturer ID, the Push family and member 2. It returns the firmware version without retaining the serial number. The 14-bit build number is least-significant byte first. For example, `01 00 3C 00` means version 1.0.60. The mode reply goes to both ports. [Ableton recommends waiting for any expected reply before sending another command](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc#24-sysex-commands) to avoid dropping responses.

## Controls and feedback

The application uses zero-based screen coordinates from the top left. The controller uses MIDI channel 1 and counts rows from the bottom. The [Push 2 hardware diagram](https://github.com/Ableton/push-interface/blob/main/doc/MidiMapping.png), [Push 1 MIDI reference](https://chor.ist/push/midi.html) and [Push 1 button map](https://chor.ist/push/button-ccs.txt) are the basis for the fixtures. To check the Push 2 addresses independently, compare the tests with the `Parts` section of [Ableton's JSON map](https://github.com/Ableton/push-interface/blob/main/doc/Push2-map.json). It lists 64 pads, 65 buttons including 30 RGB buttons, 11 encoders and the strip contact.

| Control | Addresses and data, in decimal |
| --- | --- |
| Pads | Note `92 - 8*y + x`. Top left is 92, bottom left is 36. Note Off or Note On with velocity 0 releases a pad. |
| Scene buttons | CC 43 at the top through 36 at the bottom. Button down is 127, up is 0. |
| Display buttons | CC 20–27 for tracks and 102–109 for contextual actions. Both rows are below the Push 1 LCD, with the track row first. On Push 2 the actions sit above the screen. |
| Encoders | CC 71–78 for the eight lanes, 79 for master, 14 for tempo and 15 for swing. Relative movement uses seven-bit two's complement, so 127 is −1. |
| Touch sensors | Notes 0–7 for the lanes, 8 for master, 9 for swing, 10 for tempo and 12 for the strip. |
| Expression | Channel or polyphonic pressure, pitch bend or CC 1 for the strip, CC 64 and 69 for pedals. Wubl leaves the hardware configuration unchanged. |

Each new session sends a full LED frame. Changes send only differing wire values. Wubl drives blinking through those updates because Push 2 can require a separate MIDI Start message to animate in User mode. See the [animation rules in §2.6.8](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc#268-led-animation).

Push 1 has four-color track and scene buttons, an RGB action row and dim/bright buttons elsewhere. Wubl uses the [Push 1 pad color chart](https://chor.ist/push/pad-colors.txt). Push 2 has separate RGB and monochrome palettes. Wubl uses [Ableton's documented presets](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc#265-default-color-palettes) including green 126 and red 127. Secondary hues are approximate. For example, [push2-python](https://github.com/ffont/push2-python/blob/master/push2_python/constants.py) and an [earlier community color chart](https://cycling74.com/forums/push-2-color-codes) disagree on yellow and turquoise. Wubl follows push2-python for those hues and uses index 3 for both orange and amber. The hardware's firmware, power and current palette affect the result. Wubl leaves palette programming, calibration and flash storage alone.

## Displays

**Push 1** uses four rows of 68 printable characters. Each row is a separate 77-byte SysEx packet, including its framing. Wubl converts unsupported characters to safe ASCII before rendering the virtual LCD or transmitting a row. MIDI without SysEx still supports pads, buttons and encoders.

**Push 2** uses a separate [WebUSB](https://developer.chrome.com/docs/capabilities/usb) permission in a supporting secure context. The chooser requests only USB ID `2982:1967`. Wubl claims interface 0 and sends to bulk OUT endpoint 1. Some machines require a compatible USB driver or OS permission for this interface. A rejected request, unavailable interface or failed USB write leaves MIDI available.

The [Push 2 backlight](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc#212-display-backlight) is controlled separately over MIDI SysEx. Command `09` reads the brightness and `08` sets it without a reply. The value ranges from 0 to 255, split into seven low bits and one high bit. USB power alone limits the setting to 100 and reduces backlight current.

When the user enables the USB display with SysEx available, wubl checks brightness. Only an explicit reply of zero triggers a temporary setting of 100. On normal release wubl restores zero. With no reply, an existing nonzero setting, or when another host takes control, wubl leaves the setting alone.

The [Push 2 manual, §3](https://github.com/Ableton/push-interface/blob/main/doc/AbletonPush2MIDIDisplayInterface.asc#3-display-interface) specifies the only frame format this driver sends. Each frame starts with a fixed 16-byte header. The payload contains 160 rows of 960 little-endian BGR565 pixels and 128 padding bytes per row, XORed with the repeating bytes `E7 F3 E7 FF`. Twenty 16 KiB writes carry exactly 640 full 512-byte USB packets. A short write or stalled endpoint stops the stream. Wubl serializes frames, keeps only the latest pending update, and repeats a static screen once per second to prevent the hardware's two-second timeout.

If a frame takes longer than one second, Wubl [closes the USB device](https://wicg.github.io/webusb/#dom-usbdevice-close) to abort the transfer and releases the display while MIDI stays active. Each cleanup step has a one-second deadline. A late USB response cannot restart a cancelled frame.

## Reproduce the wire tests

Run `pnpm exec vitest run --project unit apps/studio/test/push-protocol.test.ts apps/studio/test/push-display.test.ts` from the repository root. The fixtures check input bytes, identity and backlight replies, output deltas, LCD text, pixel layout, transfer ordering and cleanup. A real unit is still needed to check OS port naming, firmware response, LED brightness, LCD alignment and USB performance.
