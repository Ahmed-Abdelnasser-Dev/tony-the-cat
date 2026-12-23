# Product

<!-- impeccable:product-schema 1 -->

> Draft, 2026-12-22. "Said by the user" is confirmed. "Proposed" is not agreed yet.

## Platform

web

(React in a Tauri desktop window. Linux/WebKitGTK first, Windows/WebView2 second.)

## Users

Said by the user: mostly its own developer, who loves using it and runs several agent sessions in one project, then opens another project with several more.

## Product Purpose

Said by the user: having all my projects and agents running in one place.

Success: opening it feels comfortable and welcoming, never overwhelming, and it stays fast over a long session.

## Positioning

Built around projects that are alive (agents, shells, pages, awake or asleep), not around files. Said by the user: today it looks like "a bad version of VS Code". That is the thing to get away from.

## Capabilities and Constraints

- Terms: see `GLOSSARY.md` (Cockpit, Workspace, Pane, Resource). The interface says "project" and "session" in the current mockups (proposed).
- Agents draw their own interface inside a terminal. The Cockpit cannot restyle their questions or buttons.
- Browser pages are native webviews above the main UI. HTML cannot be drawn over a page, and a page cannot take part in CSS animation.
- `needs_attention` exists in the data but nothing sets it yet. The design depends on it.

## Brand Commitments

- Name: Tony The Cat. Logo: `assets/tony-the-cat.png`, a grumpy tabby looking over the edge of a terminal, in black, white and gray.
- Said by the user: one strong primary. The base colors can be our own combination and need not follow Apple's grays.
- Said by the user: no yellow primary. It feels like a warning or something going wrong.
- Said by the user: rejected the tinted gray, green and pink palette of the first mockups.

## Product Principles

- Chosen by the user: a list on the left, sessions on the right. Each project keeps its own sessions together.
- Chosen by the user on 2026-12-22, open to adjustment: the "Night rail" layout (project tiles, then that project's sessions, then the panes) with neutral near-black surfaces.
- Said by the user on 2026-12-22: the violet is not the right primary. The user chose Supabase's green over a deep ink blue. Everything else stays as neutral as possible. Long project names must not break the sidebar. Collapsing and expanding the sidebar is wanted, to be designed later.
- Proposed: the session in use stands out and the rest step back.
- Proposed: Tony appears only when he has something to say, and never over work.
- Proposed: calm must not cost clicks or much screen space.

## Accessibility & Inclusion

Proposed: text at 4.5:1, icons and focus at 3:1, no status shown by color alone, reduced motion respected.

## Agreed on 2026-12-22

- Said by the user: the full redesign direction is settled and can be built on, with some refining still to do.
- Said by the user: Tony the cat should appear much more, in different states (loading, messages, empty screens), and be drawn with less detail because he is the logo.
- Said by the user: the first simplified Tony "looks super AI". Do not build him from circles, even strokes and mirrored shapes.
- Said by the user: the cat redrawn over the real logo's curves is the one. Tony in his real brown and black is the default cat for the app. Asteroid Destroyer (gray) and black and white are the other two. The user's own cat Tony is brown and black; his brother Asteroid Destroyer is gray, black and white.
- Seen in the user's photos: Tony is a muted warm brown tabby with a near-black crown, half-closed eyes, and a narrow white stripe that runs high and leans to the viewer's right. Asteroid Destroyer is a soft gray with faint marks, a wide white stripe, pink ears held out sideways and big round amber eyes.
- Proposed, not yet confirmed: the cat is chosen in Settings. The app icon is always Tony in brown, and a solid one-color cat from 48 px down. He holds the top edge of the card he is showing. Six moods (calm, needs you, looking, asleep, done, went wrong), green eyes only when an agent needs you, one cat on screen at a time.
