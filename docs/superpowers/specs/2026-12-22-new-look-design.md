# New look: design

Date: 2026-12-22
Status: approved 2026-12-22
Part 2 of 3 of the next version (1 speed and memory, done; 2 new look; 3 motion).

## Why

Said by the user: today Tony looks like "a bad version of VS Code". It should feel comfortable and welcoming, never overwhelming, with all projects and agents running in one place. The look itself is agreed: `2026-12-22-new-look/mockup.html` (open it in a browser). This document says how it becomes the real app. Where the two differ, this document wins.

## Goals

1. Every screen in the mockup exists in the app, in dark and light.
2. The app shows which agent is working, which one needs you and which one is done, in every project, also those not on screen.
3. Nothing you can do today is lost, and nothing takes more clicks.
4. The app stays as fast as after part 1.

**Not in this part:** new motion (part 3; today's short transitions stay), restyling what agents draw inside their terminal, new features beyond those named here, renaming things in the code.

**It fails if** it is prettier but slower, if Tony the cat gets in the way of work, or if something important sits behind a browser page.

## Approaches

| | What | Trade-off |
|---|---|---|
| **A. Replace part by part (chosen)** | New colors first, then the frame, then panes, then windows. State, shortcuts and memory code stay. | A few days where old and new parts sit side by side on the branch. The app works after every step. |
| B. Rebuild the interface beside the old one | Clean start, switch over at the end. | Would redo pane, browser and keyboard handling that was only just made reliable. |
| C. Only new colors and icons | Quick. | Keeps the layout that makes it look like VS Code. |

## 1. Colors, type and shared parts

Colors live in `index.css` under names that say what they are for. Old names point to the new ones until the last component has moved, then go away.

| Use | Dark | Light |
|---|---|---|
| Window | `#0c0c0c` | `#e3e3e3` |
| List | `#131313` | `#f0f0f0` |
| Quiet pane | `#0d0d0d` | `#f6f6f6` |
| Active pane | `#1c1c1c` | `#ffffff` |
| Selected | `#262626` | `#dcdcdc` |
| Pop-up, its edge | `#202020`, `#3d3d3d` | `#ffffff`, `#d1d1d1` |
| Pop-up row under the mouse | `#343434` | `#e6e6e6` |
| Input | `#141414` | `#f3f3f3` |
| Text, second text, hint | `#eeeeee`, `#c1c1c1`, `#989898` | `#1b1b1b`, `#484848`, `#5f5f5f` |
| Line, strong line | `#252525`, `#484848` | `#d7d7d7`, `#a4a4a4` |
| Green, text on it | `#3dd190`, `#031b10` | `#0e6c43`, `#ffffff` |
| Error, red button | `#f7857d`, `#ba2b28` | `#b02b27`, `#b32322` |

- **Green means one of five things:** an agent needs you, the main button, the field you are typing in, a switch that is on, or where a pane will land. Nothing else is green. Today's blue goes away. Amber "idle" goes away too: idle is quiet gray.
- **Type:** Figtree for the interface, JetBrains Mono for terminals and code. Both ship inside the app, so nothing is fetched from the internet. 14 px base, 13 and 12 for small text, 18 for headings.
- **Terminal colors** follow the new surfaces, with a paler green for added lines. Every one of the 16 colors except black (white in light mode) reaches 4.5:1 on the active pane.
- **Shared parts** in `components/ui/`: button, icon button, input, switch, segmented control, menu, dialog, tooltip, meter, status mark. Menus and dialogs keep today's keyboard and focus behaviour.

## 2. Frame

```text
+--------------------------------------------------------------+
| o o o  [list]        Search ...        [layout][apps][usage][settings]
+------+--------------+----------------------------------------+
| tile | Project name | +----------------+ +-----------------+ |
| tile | branch       | | active pane    | | quiet pane      | |
| tile | session      | |                | |                 | |
|  +   | session      | |                | +-----------------+ |
|      | session      | |                | | quiet pane      | |
| Tony |              | +----------------+ +-----------------+ |
+------+--------------+----------------------------------------+
```

- **One 46 px top bar** replaces today's window bar and top bar. It still drags the window; double-click still maximizes.
- **Rail, 92 px:** a tile and name per project, in your order. The open project is a light circle. A small mark shows the most urgent thing in that project. Sleeping projects are outlines. It scrolls when there are many.
- **Sessions list, 262 px:** the open project's name, branch and sessions, each with one line on what it is doing. It can be hidden and shown with the same button and shortcut as today's sidebar, and the choice is remembered.
- **Long names:** two lines on the rail, then shortened, with the full name in a tooltip. The list wraps the full name.
- **At 960 px, the smallest window,** the list starts hidden if panes would be narrower than 420 px. The user can still open it.
- **The bottom bar goes away.** Its branch moves to the list.
- **Words on screen:** "project" and "session" instead of "workspace" and "pane". The code and `GLOSSARY.md` keep Workspace and Pane; the glossary gets a note.

Where today's controls go:

| Today | New place |
|---|---|
| Workspace menu, filter box | Rail, and Search (projects, sessions and commands in one) |
| Sort workspaces, New workspace | The + under the tiles |
| Rename, icon and color, keep awake, sleep, remove | Right-click a tile, or the menu key on it; F2 renames |
| Reorder by dragging or Alt+Up/Down | Same, on the tiles |
| New pane menu | + next to the project name |
| Theme button | Settings |
| Close, move and focus a pane | On the pane's header, as today |

**Every shortcut stays as it is today,** including ones the user changed. Shortcuts drawn in the mockup are examples only; the app shows the real ones.

## 3. Knowing what an agent is doing

The app has a "needs attention" field, but nothing sets it. Tested on this computer on 2026-12-22 with Claude Code 2.1.356 and Codex 0.179.0: both ask the terminal at start whether it understands a status signal, and stay silent if nobody answers.

```text
agent -> terminal   ESC ] 7501 ; ? BEL
terminal -> agent   ESC ] 7501 ; ? ; v=1 BEL
agent -> terminal   ESC ] 7501 ; state=working:app=claude-code BEL
                    ... state=blocked:app=claude-code:kind=permission:msg=<base64>
                    ... state=idle | done | clear   (Codex also sends id=...)
```

Tony answers the question. It changes no Claude or Codex settings and adds no start options.

| Signal | Shown as | Cat |
|---|---|---|
| working | turning ring, "Working" | calm |
| blocked | green mark, the question in one line | ears up, green eyes, if the session is not in front of you |
| done, not seen yet | check mark, "Done" | calm |
| idle, or done and seen | nothing | calm |
| process ended with an error | red mark, "Ended with code 1" | went wrong |

- Read in Rust from the live output, so it works for projects that are not on screen, and an old signal in saved history can never come back to life. It is split-safe: a signal can arrive in two pieces.
- Several `id`s can be open in one session; the most urgent wins, and `clear` removes one.
- The status goes away when the session ends, restarts or sleeps. It is not saved.
- **Any program can print this signal,** so it is treated as text only: question text is cut to 200 characters, control characters are removed, and it can never run or click anything.
- Agents that send nothing show "Running", as now. No guessing from their output.
- **Checked during the build** with `scripts/agent-status-probe.py`: Codex sends idle, working, done and its start-up question. It did not ask for an approval in that run, so that one signal has not been seen; if Codex does not send it, the session keeps showing "Working".
- The format is not published anywhere I could find. If it changes, statuses fall back to "Running" and nothing else breaks.

## 4. Tony the cat

- One component with six moods (calm, needs you, looking, asleep, done, went wrong) and three cats: **Tony, brown (default)**, Asteroid Destroyer, gray, and black and white. Chosen in Settings and remembered.
- **Green eyes only when an agent needs you.**
- **One cat on screen at a time.** Normally small, at the bottom of the rail. He moves to the middle for first start, empty project, sleeping project, waking up, an empty search and a page that cannot load.
- When an agent needs you he rises with a bubble: who is asking, in which project. Clicking it goes there. The bubble covers the rail and list only, never a pane. If the list is hidden, or that session is already in front of you, there is no bubble, only the mark on the tile and his eyes.
- Good and bad news use the same place. An error stays until closed.
- **App icon:** Tony in brown, with the terminal drawn solid from 48 px down. New files for Linux and Windows, made by a script from one drawing, so they can be made again.

## 5. Panes

- The active pane is lighter; the others step back. No outlines. The keyboard focus ring stays.
- One header: icon, title, status and actions. A browser pane's tabs move into the header; address and tools stay in one row below.
- Files, editor, system view, browser start page and error page follow the mockup. System view shows only what is measured today.
- **Browser pages are drawn above the interface.** So no menu, bubble or tooltip may rely on showing over one. Menus that would cross a page keep today's behaviour (the page is covered for that moment).

## 6. Windows and questions

Search, new project, settings, usage, project icon, open in another app, project switcher and the questions before closing, sleeping or removing are rebuilt from the shared parts, with the mockup's wording. What each one asks and protects stays the same.

## Accessibility

Text 4.5:1, icons and focus ring 3:1. No status by color alone: each has a shape and a spoken label. Everything works by keyboard. A new question is announced once to screen readers. With reduced motion the ring stands still.

## Memory statement (docs/memory-guideline.md)

1. **Holds:** one small status per session (under 1 KB), one cat drawing on screen, two font files. Goal: at most 10 MB more in the web process.
2. **Kind and loss class:** no new kind; unchanged. An agent that is working or asking counts as busy, so it is not put to sleep.
3. **Sleep and wake:** status is dropped on sleep and arrives again from the agent.
4. **Short and long sessions:** status goes with its Pane. The unfinished-signal buffer is capped at 4 KB per Pane.
5. **Measurement:** Tony Usage unchanged; `scripts/perf` before and after.
6. **Tests:** a working or asking agent is not slept; status is gone after sleep and back after wake.

## Order of work

Each step leaves a working app and has its own commits.

1. Colors, fonts, terminal colors, shared parts.
2. Agent status, starting with the Codex check. It can be seen in today's sidebar at once.
3. Top bar, rail and list.
4. The cat, his bubble, empty and waiting screens, app icon.
5. Panes.
6. Windows and questions.
7. Remove old colors and unused parts; measure; full check in both themes, at 960x620, 1380x860 and 2560x1600.

## How we know it works

- Tests first for status reading, urgency order, the control list above, and "one cat at a time". Today's behaviour tests stay; only names and places change.
- A test checks the contrast of every color pair, and another finds colors written directly in components.
- The real app in a hidden display, with screenshots next to the mockup. The user tries it before the pull request.
- Speed: idle under 3% of a core, busy no more than 10% above part 1's numbers.
- Windows: automated tests, plus new lines in `docs/windows-test-checklist.md`. Not tried by hand here.

## My calls, please check

- The bottom bar goes away.
- The cat's bubble stays quiet when the list is hidden.
- "Done" is only a check mark, without a bubble.
- An error a program ends with shows the "went wrong" cat only for the project you are in; elsewhere it is a red mark on the tile.
