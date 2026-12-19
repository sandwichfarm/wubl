---
title: "Play with Ableton Push"
description: "Play and sequence notes, launch scenes, mix and automate a song from a Push 1, 2 or 3. Try the virtual controllers on screen without hardware."
---

# Play with Ableton Push

Open **MIDI → PUSH 1 / 2 / 3** in the studio. Choose **VIRTUAL PUSH 1**, **2** or **3** to play the song you have open without MIDI permission. You can also press **/** and find **Ableton Push**.

## Try a groove

1. In **SESSION**, press a lit pad to launch its clip. Press the button at the right end of a row to launch the whole [scene](/guides/clips-and-scenes). Green pads show what is playing. Amber pulses mark a launch or stop waiting for the next boundary.
2. Press a track button near the display, then **NOTE**. Play the bottom left pad. On a melodic track, move right to climb the scale. On drums, try the lower left block.
3. Turn the eight encoders above the display to adjust track volumes. Press **DEVICE** to control the selected module. Press **PLAY** to stop playback.

![Virtual Push 2 in SESSION, with the second scene playing across four green pads and the eight track volumes on the display.](/img/push-session.webp)

Drag an encoder up or down, scroll over it, or focus it and use the arrow keys. **Shift** gives finer control. The **VEL** slider sets how hard you play. To hold a button with a mouse, right-click it, then press the other control. Right-click the held button again to cancel. You can also use two fingers on a touch screen.

Press **3D** to play the same controller as a 3D model. Drag its body to turn it, scroll to zoom and double-click the body to reset the view. The pads, buttons, encoders and touch strip work as they do in the flat view. Use the flat view to play from the keyboard.

Use **1**, **2** and **3** to switch models. The arrow in the title bar moves the panel to the other side. **Esc** closes a virtual controller and releases its notes. Edits stay in the song. **UNDO** reverses an edit and **Shift + UNDO** redoes it.

## Connect hardware

1. Close Live and other apps using the controller. Connect Push by USB. For Push 3, use the USB-C port in [Control Mode](https://www.ableton.com/en/push/manual/). wubl runs on the computer. Open the desktop app or use a browser with Web MIDI, such as Chrome over HTTPS.
2. Choose **MIDI → PUSH 1 / 2 / 3 → FIND PUSH**. Allow MIDI and system exclusive messages (SysEx). SysEx lets wubl switch ports and write the Push 1 display.
3. Pick the input and output for the **same unit and port**, then press **CONNECT**. Prefer **Live**. On Push 3, **External** is for other instruments. With MIDI alone, choose the port that is already active.
4. On Push 2 or 3, choose **ENABLE DISPLAY** to send the screen over USB. The display has its own permission and may need an OS driver. You can keep using the pads and the on-screen display if USB access fails.

The physical connection stays active when you hide the panel. Open it again from **MIDI** and choose **DISCONNECT** to release the ports. wubl connects to one Push at a time. If you unplug it, wubl releases held notes and waits for the same ports. If the port names or IDs change, disconnect and pair again. Enable the USB display again after reconnecting.

## Play Push 3

Select a **Poly** track, press **NOTE** and hold a chord. Move one finger sideways to bend just that pitch. Move up to brighten it or down to soften it. Pressure adds level. The dots follow each finger, and the display shows pitch in semitones, slide (**Y**) and pressure (**Z**) for the last finger you moved. The virtual pads support a mouse, touch and pressure-sensitive pens.

![A held note on Virtual Push 3 with a finger marker and live pitch, slide and pressure readings.](/img/push-expression.webp)

Hardware sends these gestures in **MPE** mode. If wubl can read the current pad setting and MPE is off, choose **ENABLE MPE**. Use **DISCONNECT** before unplugging so wubl can restore the previous setting. If the option is missing, you can still play and use pressure with Repeat. The virtual Push 3 always sends MPE.

To keep an idea you played with recording off, press **CAPTURE** while it is green. wubl puts the recent notes in an empty slot on the same track, even if the transport was stopped. **FIXED LEN** sets the window and the buttons beside the pads set the grid. Changing tracks or instruments clears the phrase. Both Capture and MIDI recording save the notes, timing and velocities. Bends, slide and pressure are live performance controls.

| Push 3 control | What to try |
| --- | --- |
| Jog wheel | Turn to select a scene, press to launch it. Tilt left or right to select a track. On screen, use the arrows beside the wheel. The centre button in the direction pad launches the selected clip. |
| Upper **Session** (**SCENE** on screen) | Launch individual clips in the selected scene from the eight buttons above the display. Keep playing notes below. The lower **SESSION** switches the pads back to clips. |
| **SWAP**, **+ ADD** | Browse presets or add a device. Turn the wheel to highlight an entry, tilt to change pages and press to load. Press the same browser button again to cancel. **Shift + ADD** creates a track. |
| Volume and tempo knobs | Press Volume to switch between main and track volume. Press Tempo to switch between BPM and swing. Click the knob on screen. |
| **LOCK** | Assign the track row to Stop. Tap Mute, Solo or Stop to change the assignment. Press Lock again to return to selecting tracks. |
| **SETS**, **SAVE**, **SETUP**, **LEARN** | Open projects, save a version, open MIDI settings or open MIDI Learn. The hardware **USER** button hides or reopens the panel. |

## Launch and edit clips

Each column in **SESSION** is a track. Each row is a scene. Use the arrows to move one track or scene and **Shift + arrow** to move eight. Hold **Shift** on Push 1 or **LAYOUT** on Push 2 or 3 and press a pad to jump to a block of eight tracks and eight scenes.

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

1. Select the recorded take or another audio clip in **GROOVE**. Press **CONVERT** on Push 2 or 3, or **Shift + CLIP** on any model. **WAVE** opens. The first three encoders control gain, reverse and snapping cuts to zero crossings.
2. Hold **Shift** and press an action button. In order, the choices are transients, 4, 8 or 16 equal slices, quarter notes, eighth notes, sixteenths, and off. Slicing replaces the clip's trigger notes. **UNDO** restores the previous pattern.
3. Play the slices on the lower left pads. Each pad selects its own row in **STEPS**. Use the upper pads to edit the rhythm. For a sample with more than 16 slices, **OCT+** moves to the next bank.

On Push 1 the action buttons are the second row below the LCD. Hold **SELECT** to read their names. On Push 2 and 3 they sit above the screen.

## Mix, shape sounds and arrange

The track buttons are directly below the display. **MASTER** (**MAIN** on Push 3) selects the master chain. The master encoder controls overall volume.

| Control | What to try |
| --- | --- |
| **MIX** or **TRACK** | Cycle volume, pan and sends. Push 1 also has **VOL** and **PAN/SEND**. |
| **MUTE**, **SOLO**, **STOP** | Hold one and press a track button. A tap acts on the selected track on Push 2 and 3. On Push 1 it assigns the action row in the mixer. |
| **DEVICE** | Select a module with the action buttons. Press **DEVICE** again to see more parameters. **MUTE** + module toggles bypass. **DELETE** + encoder touch resets a value. |
| **BROWSE** or **+ DEVICE** | Browse presets or add a module. Page through the choices, then press the action button for one. **+ TRACK** adds a track. |
| **CLIP** | Edit pitch, grid and cue. The action buttons include legato, octave shifts, loop and return to timeline. **Shift** + action 7 or 8 places the clip or scene at the cue. This can replace overlapping regions. |
| **AUTOMATE** + encoder touch | Show the [automation lane](/guides/automation-and-follow-actions) for a track mixer or module control. Include **Shift** to write the current value at the cue. |

These controls follow wubl's song, modules and undo history. Hardware support is experimental. Lighting, pressure and display behavior still need checks on physical units.
