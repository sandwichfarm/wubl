---
title: Publish and share songs
description: Publish a song for everyone, or share it unlisted with a link. How long uploads resume, what servers can see, and what to do when a link does not open.
---

# Publish and share songs

Sign in to publish. Opening someone's song needs no account.

## Listen before adding anything

Open **DISCOVER** with **⌘⇧D** on Mac or **Ctrl+Shift+D** on Windows and Linux. Choose a song to see its tempo, length and the parts of the timeline or scenes where each track plays. Older publications may have fewer details.

Click **Play** beside a clip or sample. With a result selected, use **↑** and **↓** to browse and **Space** to play or stop. Previewing leaves your song and sample library unchanged.

- **Note and drum clips** show the notes on a piano roll. Choose **Preview instrument** to hear them through a different instrument already loaded on a track. The track's effects, mute and solo settings apply. Changing the preview instrument leaves the destination of **Add** alone.
- **Samples and audio clips** show a waveform. Click anywhere on the large waveform to play from there. Select another result or close Discover to stop.

### Choose where waveforms come from

The **Waveforms** menu in the left column remembers a separate choice for each account and for signed-out browsing on this device.

| Setting | What happens when a result comes into view |
|---|---|
| **Auto** (default) | Use the publisher's waveform if available. Otherwise, draw one locally. Playing the audio replaces the hint with the measured waveform. |
| **Publisher only** | Show the supplied waveform when available. Skip automatic audio downloads. |
| **Local only** | Ignore supplied waveforms and draw from verified audio. |

A publisher can supply an inaccurate picture. Playback always checks the audio against its published file hash. Drawing locally may contact a file host as you browse. Discover waits for **Play** for large files and formats it can't safely decode in the background.

## Choose who can open it

Open **FILE › Publish…** (`⌘⇧P`) and pick one:

| | PUBLIC | UNLISTED |
|---|---|---|
| Who can open it | anyone | anyone who has the link |
| In DISCOVER and on your profile | yes | no |
| Its samples, modules and clips | published as items of their own | inside the song only |
| What servers store | readable files | encrypted parts |

A public song of more than 150 files keeps its samples and audio clips inside the song, because each one would need its own signature.

## Share an unlisted song

1. In **Publish**, choose **UNLISTED**, then **PUBLISH UNLISTED**.
2. Approve the request in your signer.
3. When the song is out, press **COPY LINK**. Later, find the same button in **PROJECTS** (`⌘O`).

::: warning A link can't be revoked
Anyone who has the link can open the song, pass it on and keep a copy, even if you delete the song later.
:::

The link holds the song's key, and the key is kept only in this browser. If you clear the browser's storage and have no copy of the link, nobody can recover it. Publishing the song again makes a new link. Old links may keep working.

### What servers can still see

The relays and file servers you use can see your public key, your IP address, when you uploaded, and roughly how big the song is. They can't see its title, its file names or what is in it. People who open the link show their own IP address to the same servers.

## Open a link

Click the link, or paste it into **FILE › Open link…**. In the desktop app, pasting is the only way. The song opens as a new project once every file has arrived and been checked. Until then, your open project stays as it is.

| Message | What to do |
|---|---|
| This link has no key | The end of the link is missing. Ask for the whole link. |
| The key in this link is wrong | The link was cut or changed. Ask for it again. |
| Files can't be found | Press **TRY AGAIN** later. Files that arrived are kept, so only the missing ones are fetched. |
| This song needs a newer wubl | Reload the page or update the desktop app. |

## If a transfer stops

wubl sends files over 2 MB in parts and remembers each part that is done. If the connection drops or you close the page, the upload continues where it stopped when you open wubl again. An interrupted download continues when you open the same link again.

In a public song of 150 files or fewer, a file over 2 MB goes up twice: in parts, so it can resume, and whole, so older versions of wubl can open it.
