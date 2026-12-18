---
title: "Play with Ableton Push"
description: "Play and sequence notes, launch scenes, mix and automate a song from a Push 1 or 2. Try both controllers on screen without hardware."
---

# Play with Ableton Push

Open **MIDI → PUSH 1 / 2** in the studio. Choose **VIRTUAL PUSH 1** or **VIRTUAL PUSH 2** to play the song you have open. Both work without MIDI permission. You can also press **/** and find **Ableton Push**.

## Try a groove

1. In **SESSION**, press a lit pad to launch its clip. Press the button at the right end of a row to launch the whole [scene](/guides/clips-and-scenes). Green pads show what is playing. Amber pulses mark a launch or stop waiting for the next boundary.
2. Press a track button near the display, then **NOTE**. Play the bottom left pad. On a melodic track, move right to climb the scale. On drums, try the lower left block.
3. Turn the eight encoders above the display to adjust track volumes. Press **DEVICE** to control the selected module. Press **PLAY** to stop playback.

![Virtual Push 2 in SESSION, with the second scene playing across four green pads and the eight track volumes on the display.](/img/push-session.webp)

Drag an encoder up or down, scroll over it, or focus it and use the arrow keys. **Shift** gives finer control. The **VEL** slider sets how hard you play. To hold a button with a mouse, right-click it, then press the other control. Right-click the held button again to cancel. You can also use two fingers on a touch screen.

Use **1** and **2** to switch models. The arrow in the title bar moves the panel to the other side. **Esc** closes a virtual controller and releases its notes. Edits stay in the song. **UNDO** reverses an edit and **Shift + UNDO** redoes it.

## Connect hardware

1. Close Live and other apps using the controller. Connect Push by USB. Open the desktop app or use a browser with Web MIDI, such as Chrome over HTTPS.
2. Choose **MIDI → PUSH 1 / 2 → FIND PUSH**. Allow MIDI and system exclusive messages (SysEx). SysEx lets wubl switch ports and write the Push 1 display.
3. Pick the input and output for the **same unit and port**, then press **CONNECT**. Prefer **Live**. With MIDI alone, choose the port that is already active.
4. On Push 2, choose **ENABLE DISPLAY** to send the screen over USB. The display has its own permission and may need an OS driver. You can keep using the pads and the on-screen display if USB access fails.

The physical connection stays active when you hide the panel. Open it again from **MIDI** and choose **DISCONNECT** to release the ports. wubl connects to one Push at a time. If you unplug it, wubl releases held notes and waits for the same ports. If the port names or IDs change, disconnect and pair again. Enable the Push 2 display again after reconnecting.

## Launch and edit clips

Each column in **SESSION** is a track. Each row is a scene. Use the arrows to move one track or scene and **Shift + arrow** to move eight. Hold **Shift** on Push 1 or **LAYOUT** on Push 2 and press a pad to jump to a block of eight tracks and eight scenes.

| Gesture | What happens |
| --- | --- |
| **SELECT** + pad or scene | Select it without launching it. |
| **NEW** + empty pad | Create a MIDI clip. **FIXED LEN** cycles the length for new clips. |
| **DUPLICATE** or **DELETE** + pad or scene | Copy or remove that clip or scene. |
| **STOP** + track button | Stop the track. **Shift + STOP** stops all clips. |
| **DOUBLE** | Repeat the contents of a MIDI clip and double its length. |
| **QUANTIZE** | Snap notes in the selected MIDI clip to the selected grid. |

## Play and record notes

On a melodic track, **SCALE** opens root and scale choices on encoders 1 and 2. Blue pads mark the root. **OCT−** and **OCT+** move by octaves. Press **NOTE** again to switch between playing and editing steps. In the melodic step editor, pitch runs up the grid and time runs to the right.

On drums, choose a sound at the lower left. The top four rows show up to 32 steps for that sound. Press a step to add or remove it. **Shift** + an existing step cycles its velocity. The lower right block selects a page. **Shift + NOTE** changes that block into 16 velocity levels. Play a level to hear the sound and set the velocity for new steps.

![Push 1 showing 16 VEL on the LCD, the kick pattern at the top, drum voices at lower left and velocity levels at lower right.](/img/push-steps.webp)

The eight buttons beside the pads choose the step and repeat rate, from a quarter note to a thirty-second-note triplet. Use the page buttons to move through the clip. **ACCENT** plays at full velocity. Hold **REPEAT** with a pad to retrigger it. Pad pressure changes the velocity of subsequent hits. **Shift** + the touch strip sets keyboard velocity.

To record MIDI, launch a clip, switch to **NOTE**, turn on **REC** and play. The grid at the start of each note sets its recording resolution. Turn **REC** off when you finish.

For an audio take, hold **REC** and press a track button to arm it. Allow microphone access if prompted. With **REC** on, launch an empty pad on the armed track to start recording. Use an empty track to keep the take there. If a track already plays MIDI notes, wubl can move the take to protect its instrument. Press the pulsing red pad to finish at the next launch boundary. Press **REC** + the armed track button again to disarm.

## Slice a sample

1. Select the recorded take or another audio clip in **GROOVE**. Press **CONVERT** on Push 2 or **Shift + CLIP** on either model. **WAVE** opens. The first three encoders control gain, reverse and snapping cuts to zero crossings.
2. Hold **Shift** and press an action button. In order, the choices are transients, 4, 8 or 16 equal slices, quarter notes, eighth notes, sixteenths, and off. Slicing replaces the clip's trigger notes. **UNDO** restores the previous pattern.
3. Play the slices on the lower left pads. Each pad selects its own row in **STEPS**. Use the upper pads to edit the rhythm. For a sample with more than 16 slices, **OCT+** moves to the next bank.

On Push 1 the action buttons are the second row below the LCD. Hold **SELECT** to read their names. On Push 2 they sit above the screen.

## Mix, shape sounds and arrange

The track buttons are directly below the display. **MASTER** selects the master chain. The master encoder controls overall volume.

| Control | What to try |
| --- | --- |
| **MIX** or **TRACK** | Cycle volume, pan and sends. Push 1 also has **VOL** and **PAN/SEND**. |
| **MUTE**, **SOLO**, **STOP** | Hold one and press a track button. A tap acts on the selected track on Push 2. On Push 1 it assigns the action row in the mixer. |
| **DEVICE** | Select a module with the action buttons. Press **DEVICE** again to see more parameters. **MUTE** + module toggles bypass. **DELETE** + encoder touch resets a value. |
| **BROWSE** or **+ DEVICE** | Browse presets or add a module. Page through the choices, then press the action button for one. **+ TRACK** adds a track. |
| **CLIP** | Edit pitch, grid and cue. The action buttons include legato, octave shifts, loop and return to timeline. **Shift** + action 7 or 8 places the clip or scene at the cue. This can replace overlapping regions. |
| **AUTOMATE** + encoder touch | Show the [automation lane](/guides/automation-and-follow-actions) for a track mixer or module control. Include **Shift** to write the current value at the cue. |

These controls follow wubl's song, modules and undo history. Hardware support is experimental. Lighting, pressure and display behavior still need checks on physical units.
