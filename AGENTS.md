# Working in wubl

Read `DESIGN.md` before you touch the interface and `docs/01-architecture.md` before you move code between packages.

## The slop gate

`pnpm slop` checks what your change adds. It runs before every push (`.githooks/pre-push`, installed by `pnpm install`) and on every pull request. Run it while you work, not at the end.

It compares your branch with the one it left, so debt already in the repo is not yours and is never reported. **Do not clean up old code to please the gate**: other branches are in flight and will conflict.

| It holds | So instead |
|---|---|
| files over 500 lines, functions over 80, complexity over 20, nesting over 4, more than 5 parameters | Split by responsibility. Pass one options object. Replace a long `if` chain with a table. |
| a file or function already over a limit that grows | Write the new code in its own module and wire it in: 10 lines of room in a file, 5 in a function, none for complexity. |
| copy-paste of 10 lines or more | Find the existing function and share it. Search before you write. |
| exports, files and dependencies nothing uses | Delete them. Do not write code for later. |
| empty `catch {}` and `.catch(() => {})` | Handle it or report it. If dropping it is right, say why in a comment inside the braces. |
| `any`, `as unknown as T`, `@ts-ignore`, undescribed `@ts-expect-error` | Fix the type at its source or narrow with a guard. |
| `it.only`, `it.skip`, `it.todo`, commented-out code | Finish it or delete it. |
| names like `utils`, `helpers`, `misc`, `mixer-v2` | Name the file after what it does. Change the old code instead of adding a second version. |

wubl's own rules:

- **Packages import downwards only.** The allowed edges are `LAYERS` in `scripts/slop/limits.mjs`. Use `@wubl/<name>`, never a relative path into another package.
- **In the studio,** logic never imports `ui/`, and `music/` and `analysis/` are pure: they take data and return data.
- **Devices are guests:** no network, no storage, no `Math.random`, no `Date.now` (DESIGN.md rules 1, 2 and 7).
- **The studio is flat:** no blurred shadows, no gradients (rule 5).

### When it fails

Fix the design, not the number. Splitting a function into `partOne` and `partTwo`, or packing lines together, passes the gate and is still slop.

There is no way to switch a rule off in the code: `eslint-disable` is ignored. If a rule is wrong for wubl, say so in the pull request and change it in `eslint.config.mjs` or `scripts/slop/`, in a commit of its own. The gate warns the reviewer when a change edits it. Do not push with `--no-verify`: CI runs the same check.

A branch cut before the gate existed gets warnings only, until it merges `main`.

On a stacked branch, compare with the parent: `pnpm slop --base feat/parent`, and `SLOP_BASE=feat/parent git push`.
