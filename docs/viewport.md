# Minimum viewport

wubl's studio needs a viewport of at least **1180 × 600** (`apps/studio/src/viewport.ts`). Below that, the studio isn't shown; a "too small" screen is.

![The too-small screen in a desktop window](screenshots/viewport-gate-desktop.png)

## How the numbers were found
The built studio was loaded headlessly at sizes from 800 × 520 to 1600 × 900. Two things were measured: whether the header overflows, and how much of the GROOVE pane is clipped.

- **Width: 1180.** This is the narrowest width the four panes fit side by side; below 1100 the browser already folds into a rail. Narrower than that, clip and track names truncate, and the header runs off screen.
  - The header used to overflow at most common widths (1280–1320 and 1400–1440 among them). Its breakpoints now match its measured widths: full about 1450 px, first compaction about 1325, second about 1185. A third compaction hides TAP below 1200.
  - It now fits at every width from 1180 up. `tests/e2e/viewport.mjs` checks 1180–1600.
- **Height: 600.** With the default bottom editor, the GROOVE pane shows all of its eight scene rows from about 700 px tall. At 600 the grid scrolls inside its pane, but stays usable. Going lower would gate common laptop windows, such as a 1366 × 768 screen with browser chrome.

## The too-small screen
- **Wording.** It says "screen" on a phone or tablet (touch-first, no hover) and "viewport" elsewhere. On a desktop it also shows the window's size against the minimum, and the bars turn green as you resize.
- **The studio doesn't start.** If the page opens too small, no modules, frames or audio load. It starts the moment the window is big enough. If the window shrinks after that, the screen covers the studio again, keeps keys from reaching it, and lifts with the studio intact.
- **Something to remember it by.** A three.js field of bars in wubl's eight track colours ripples on its own (`src/gate/scene.ts`).
  - The mouse, or a phone's tilt (`deviceorientation`), swings the camera.
  - Shaking the phone (`devicemotion`) bursts ripples.
  - Clicking or tapping a bar drops a ripple and plays a note.
  - On iOS, a button asks for the motion sensors, because iOS only grants them from a tap.
  - It respects `prefers-reduced-motion`.
  - Without WebGL, only the card shows.
- **Cost.** three.js is in its own chunk (about 134 kB gzipped). It loads only when the screen shows, so the studio never downloads it.

![The too-small screen on a phone](screenshots/viewport-gate-phone.png)
