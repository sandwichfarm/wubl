---
title: "Undo and the history"
description: "Undo and redo one step at a time, open the history to jump to any earlier point, and undo everything an agent did in one turn."
---

# Undo and the history

wubl remembers every change you make to the song, and every change the agent makes, as a list of steps. You can step back and forward one at a time, or jump straight to any point. This page shows both.

## Undo and redo

- **⌘Z** undoes the last step, and **⌘⇧Z** redoes it.
- The **↶** and **↷** buttons in the header do the same. They're greyed out when there's nothing to undo or redo.

One drag is one step, however long you hold it, and a quick run of encoder turns on the same control merges into one step too.

## Open the history

Click **HISTORY** in the header, or press **⌘⇧H**. On a narrow window the button shows only **◷**. You can also find **History** with **/**.

![The HISTORY panel open under the header: HISTORY · 6 STEPS, then rows OPEN first wubl, YOU tempo 118 BPM, YOU rename clip, YOU rename track, YOU new clip B5 on ACID, YOU add 2 notes, and YOU swing 20% marked NOW, with CLEAR at the foot.](/img/history.webp)

The panel is headed **HISTORY** and the number of steps. Each row is one step:

- the first column says who made it: **YOU** or **AGENT**. The top row, **OPEN**, is the song as it was opened.
- the middle names the change in plain words, such as "volume Bass -3.0 dB" or "add 3 notes · clip".
- the right column shows how long ago it was, **◀ NOW** for where you are, and **redo** for steps you've undone.

## Jump to a step

Click any row to jump there. The song goes back, or forward, to exactly that point. The steps after it stay in the list as **redo**, so you can jump forward again.

Making a new change after you jump drops the redo steps, as with ⌘Z.

Press **ESC**, or click outside the panel, to close it. **CLEAR** empties the whole list.

## How far back it goes

The history keeps the last 200 steps. It lives only while the studio is open: it isn't saved with the song, and a reload starts a fresh list. To keep a point you can go back to, save a version. See [Save and open projects](/guides/save-and-open).

## Undo what the agent did

Keep editing while the agent works. Its changes stay together in one **AGENT** step per action until you make an edit. Your step is marked **YOU**. If the same action makes another change after yours, you'll see another **AGENT** step below it.

You can undo during an action. If the agent was preparing a change that depends on the earlier history, it stops and can try again from the song you have now.

After a turn that changed the song, the AGENT view shows its actions and three buttons.

- **UNDO THIS TURN** takes the song back to before the turn, in one jump.
- **REDO THIS TURN** puts it back.
- **HISTORY** opens the history.

If you edited during the turn or changed the song since, **UNDO THIS TURN** is greyed out. Open **HISTORY** to review the individual steps. In **COLLAB**, you can reject a proposal and keep the changes you made while the agent worked.

## Related

- [Work with the agent](/guides/work-with-the-agent).
- [Every key](/reference/keys).
