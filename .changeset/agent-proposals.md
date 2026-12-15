---
"@wubl/studio": minor
---

COLLAB and AUTO now differ. In COLLAB every change the agent makes is a proposal: it plays at once and waits in the AGENT panel's PROPOSALS list, where the musician accepts or rejects each one (or all), auditions it A/B, and takes back the last decision with UNDO; the tracks it touches are highlighted, the agent stops and asks once 12 wait, and it hears what was decided in its next message and through the new `proposals` tool. In AUTO changes apply directly, the turn may run longer (100 steps), and a turn that changed the song without listening back is sent back once to render_preview and refine. Adds a real-model benchmark harness (`pnpm bench:models`, docs/real-models.md) that skips cleanly without provider keys.
