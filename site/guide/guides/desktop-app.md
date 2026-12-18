---
title: "The desktop app"
description: "What the wubl desktop preview adds on Linux, macOS and Windows: native audio, MIDI, live input, a local agent endpoint, and its own saved songs."
---

# The desktop app

The desktop app is the same studio as [wubl.one/app](https://wubl.one/app/), with a native audio engine in place of the browser's. Everything in this guide works in it the same way. This page covers what's different.

::: warning
The desktop app is a preview for Linux, macOS and Windows. There is no public download yet: you build it from the source code. The steps are in the project's [desktop README](https://github.com/sandwichfarm/wubl/blob/main/docs/native/README.md).
:::

## Check the audio

Open the app and press **SPACE** in the demo song. The status bar shows **NATIVE** while the native engine runs. Hover over it to see which audio driver it uses.

The app plays through your system's default output. Your operating system sets the output buffer. Inside the studio, the sample rate is always 48 kHz.

If the audio engine fails, the status bar shows **AUDIO OFF · RETRY** in yellow. You can still edit and export. Save your song, check your default output, and click **AUDIO OFF · RETRY** to reload the studio.

## Play from a MIDI keyboard

Notes from MIDI keyboards play the selected track. The header shows **MIDI** and the number of inputs. For general knob mapping, use MIDI learn in the web studio. See [Use a MIDI controller](/guides/midi-controllers).

For [Ableton Push 1, 2 or 3](/guides/ableton-push), choose **MIDI → PUSH 1 / 2 / 3**. The app asks for permission to handle Push ports separately. Other keyboards and the Push 3 External port keep playing through the native driver. All three virtual controllers work without MIDI access.

## Use the live input

Instruments with a sidechain, such as [vocoder](/reference/modules#vocoder), can listen to your microphone. Pick **LIVE** under **SIDECHAIN** in INSPECT, and the app asks before it opens the microphone. Click **OFF** in the same place to stop. Only arm the live input for modules you trust. See [Shape the sound](/guides/shape-the-sound#feed-one-track-into-another).

## Your songs on desktop

The app keeps its own saved song and layouts, separate from any browser's. To move a song between the web and the app, use **FILE → Export → Song file (.wubl)** in one and **FILE → Import → Song file (.wubl)…** in the other. See [Save and open projects](/guides/save-and-open).

## Connect an agent on this computer

The app can serve the studio's agent tools to an agent on the same computer, such as Claude Code.

1. Open the sidebar's **AGENT** view, then **CONNECT AN AGENT**.
2. Turn **MCP ENDPOINT** on.
3. Click **COPY claude mcp add …** and run the copied command, or give the **URL** and **TOKEN** to your agent.

The endpoint listens on this machine only and refuses requests without the token. The port and token stay the same between launches, so a connected agent keeps working. See [Work with the agent](/guides/work-with-the-agent).

## Related

- [How wubl keeps time](/concepts/time) explains the status bar's numbers.
