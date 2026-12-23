# Motion, cat life and text zoom: design

Date: 2026-12-23
Status: approved 2026-12-23
Part 3 of 3 of the next version (1 speed and memory, 2 new look, 3 motion).

## Why

Said by the user: motion should improve the experience "without being noisy", and the cat should get behaviors "so it can give more life and identity". Added on 2026-12-23: larger and smaller text in terminals and agents. `2026-12-23-motion/preview.html` (open it in a browser) shows the feel. Where the two differ, this document wins.

## Goals

1. You see where a thing came from and where it went.
2. The cat shows what your agents are doing, and answers you when you touch him.
3. Text size can be changed for each terminal and agent.
4. The app stays as fast as after part 2.

**Not in this part:** moving terminal text, bouncing panels, hunger, scores or reminders to feed him, text zoom in files, sounds for anything but the cat.

**It fails if** you wait for a movement before you can go on, if the cat distracts from work, or if Tony uses noticeably more power while nothing happens.

## Approaches

| | What | Trade-off |
|---|---|---|
| **A. Quiet app, lively cat (chosen by the user)** | Short CSS moves, the cat drawn with the paths we have. | No library. Moves are simple. |
| B. Only the cat | Less work. | The app itself feels as before. |
| C. Springs everywhere, with a library | More showy. | Heavier, and tiring in something used all day. |

## 1. Rules for motion

- Three lengths: 120 ms (menus, presses), 200 ms (panes, windows, list), 300 ms (cat, bubble). Leaving takes 90 to 120 ms.
- One curve for the app, `cubic-bezier(.22, 1, .36, 1)`. Only the cat, his bubble and a new mark may overshoot a little.
- **What a key starts is instant**: search, switching, focus, expanding. The same action by mouse moves.
- Every movement can be interrupted. A click counts at once, never after the movement.
- Terminal text never moves. A terminal gets its new size once, not at every step of a move.
- A web page cannot follow smoothly, so it goes to its new place in one step.
- Nothing loops, except the sign for "working" and the loading line that exist today.

| Thing | Movement |
|---|---|
| Menu | grows from the button or pointer that opened it |
| Window (dialog) | fades in and rises 8 px |
| Search by mouse | as a window |
| Switching project | sessions arrive 10 px from the side of the rail you moved to |
| Selected session | the lighter row glides to it |
| Sessions list | slides out and in |
| New, closed, expanded pane | grows in, fades out, and changes size |
| New mark on a project | pops once |
| Buttons | shrink slightly while pressed |

## 2. The cat

One small state machine decides what he does; the drawing only follows it. All three cats behave the same. Highest first:

| When | He |
|---|---|
| You feed or pet him | see below, then goes back to the state he was in |
| An agent asks | climbs onto the message, eyes wide |
| News | done: a hop and a slow blink. Failed: ears flat |
| A session here failed | ears flat, looks aside |
| No mouse or key in Tony for 5 minutes | sleeps, also while agents work. The mouse coming close wakes him |
| An agent works | awake, and kneads for about 3 s, at most every 20 s |
| Otherwise | calm: blinks and flicks an ear now and then |

- **Mouse within 330 px:** his eyes follow it.
- **Click:** first a meow, further clicks a purr. More than 5 in 2.5 s: ears flat, "Enough.", and he ignores clicks for 1.4 s. Clicking him never answers or closes a question.
- **An error while the sessions list is hidden** shows small in the rail and opens on a click, so a web page beside it stays usable.
- **Right-click, or the menu key:** "Give a treat", "Pet him". A fish drops, he eats, then purrs. Treats are unlimited and nothing is counted.
- **Keyboard and screen readers:** he is a button named "Pet Tony" (or the chosen cat's name). His words are not read aloud, so they do not cover real messages.
- **Sound:** only after a click or a treat. Made by the app at first; if the user records the real Tony, that file replaces the meow. The sound device is let go after each sound.
- **Cost:** everything stops while the window is hidden or in the background, except a question or news arriving. The mouse is read at most once per frame, and only near him.

## 3. Text size in terminals and agents

- Two buttons, smaller and larger, left of Expand. They show like Expand does. In a pane too narrow for them they are left out, and the title's right-click menu still has them.
- That menu gets "Larger text", "Smaller text" and "Normal text size".
- Keys: `Ctrl` `+` larger, `Ctrl` `-` smaller, `Ctrl` `0` normal, also on the number pad. These are the keys web pages already use here. They act on the active session and can be changed in Settings. `Ctrl` `Shift` `-` still reaches the terminal, where it means undo.
- Steps of 1 px from 8 to 28. Normal is 13. At an end the button is disabled.
- **Each session has its own size.** It is kept after a restart and forgotten when the session is closed.
- The size changes at once, without animation. The program inside is told its new width, and the view stays at the bottom if it was there.
- In a web page these keys zoom the page, as today. In files and system panes they do nothing.

## 4. Settings

Under "Look": **Animations** (on) and **Cat sounds** (on). With Animations off, or when the system asks for less motion, things appear at once and the cat changes pose without moving. Petting and feeding still work.

## 5. Finishing the black page fix

The page now stays visible on Linux. Still to do: menus over a page keep their round corners, and the extra processor use goes down. Measured beside a very busy terminal: about 29% of one core, 25% before. Goal: at most 27%. Result: 31%, against 27% for part 2 in the same measurement; the faster ways showed black frames. If that cannot be reached without black frames, the visible page wins and the user is told. Windows keeps hiding the page.

## 6. Limits and checks

- Nothing happening: at most 0.5 points more processor use than part 2 (1.4%). Mouse moving near the cat: at most 3 points more.
- Memory: a few KB. One number per open session for text size. No new process or Resource kind, nothing to sleep.
- Tests first for: the cat's states and their order, clicks and "Enough", timers stopping in the background, instant by key, text size limits, keeping and forgetting it, keys in a terminal against a web page, both settings.
- Pictures of each movement in the real app, also with less motion and in the light theme. The stability and sleep checks from part 1 run again.

## Left to the builder

File layout, exact distances, how the ears blend between poses, and the wording of tooltips.
