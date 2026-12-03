# mission-control

A pane for the Claude desktop app. It shows one orchestrator session, its manager sessions, and their child sessions. One click moves a session into the main view or into its own window. From a manager session, one click takes you back to the orchestrator.

The mod is for a setup with one top session (the orchestrator) that starts other sessions (the managers), and managers that start sessions of their own (children).

## Install

```
claude plugin install mission-control --marketplace RoryGraman/claude-mods
```

Pick the user scope. The pane then opens in every session whose title matches the orchestrator pattern.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| Orchestrator title | `orchestrator` | A word or pattern in the title of the orchestrator session. Case does not matter. |
| Sections to show | `Current Tasks, Pending Completion, Todo` | Sidebar section names, in order, separated by commas. A section matches when its name contains the text. |
| Refresh seconds | `15` | How often the pane reads the session list. |

## What it shows

The pane opens by itself in the orchestrator session. In any other session, the slash command `/mission-control` opens it.

```
MISSION CONTROL  09:14  1 need input  7 sessions   [Refresh] [Orchestrator large]

* Shop Orchestrator               working     PR 12 open    2m  main

CURRENT TASKS
? Checkout flow                   needs input PR 14 open    5m        [Large] [Pop out]
   |- Checkout tests              working                   1m
   `- Checkout docs               idle                      3h
* Pricing page                    working                   45s       [Large] [Pop out]

PENDING COMPLETION
- Login fix                       idle        PR 11 merged  2h        [Large] [Pop out]
```

Each row shows:

- A glyph and a color for the state. `*` working, `?` needs input, `!` failed, `+` unread, `-` idle.
- The session title.
- The state as a word.
- The pull request number and its state, when the session has one.
- The time since the last activity.
- Where the session shows now: `main`, `split`, or `window`.

Sections follow the sidebar. A manager is a top-level session, or a session nested under the orchestrator. A child is a session nested under a manager. A child with no section of its own takes its parent's section. Managers sort by need: needs input, then failed, then working, then unread, then idle.

The header shows the time, how many sessions need input, and the session count.

## Actions

In the orchestrator session:

- **Large** on a manager row moves that manager into the main view. The orchestrator moves out of it.
- **Pop out** on a manager row opens that manager in its own window.
- **Orchestrator large** (hotkey `o`) brings the orchestrator back into the main view.
- **Refresh** (hotkey `r`) reads the session list now.

In a manager session:

- A one-line band above the prompt shows the orchestrator's state and how many sessions need input.
- **Back to orchestrator** opens the orchestrator session. On macOS it uses the app's own `claude://` link. On other systems it shows the link in a toast.
- **Board** opens the full pane in that session.
- **Open** on a manager row opens that session through its link.

## Limits

These come from the app's rules for mods and from the mod API. The first group was tested on Claude desktop 2.1.334. The second group comes from the API docs and the tool docs.

Tested:

- **Only sessions the orchestrator started can move.** The window tools move the calling session and the sessions it started. A manager cannot move the orchestrator or a sibling into the main view or a window. In a manager, the pane shows **Open** instead of **Large** and **Pop out**.
- **Split needs your click.** A split of a session the orchestrator did not start opens only after you approve it on a card in the app. The mod does not show Split buttons on rows. You can still split from the sidebar: right-click a session, then Open in, then Split view.
- **Window actions work only while the orchestrator is on screen.** If you look at another session, the actions do nothing. The pane says so in its note line.
- **Large results are cut.** The app cuts a tool result over a size limit and saves it to a file. With many sessions, one full list hits the cap. The mod reads the list per sidebar section instead, and reads the saved file when a result is cut.
- **The session list leaves out the calling session.** The mod reads its own session with a second call.
- **No fixed pane width.** The open call has a `columns` request. The desktop app ignores it. Drag the pane edge to the width you want. The app keeps that width.
- **Large is refused while your cursor is in a text field.** The app refuses to swap the main view while you type in the prompt box or a terminal. A click on the pane button works because the click leaves the text field first.
From the docs:

- **No control of the pane side.** A mod cannot put a pane on the left of the chat. The app seats mod panes in the side panel on the right. You can pop the pane out into its own window and place that window where you want.
- **The state mark is the app's own.** "Needs input" means the app marks the session so, as the dot in the sidebar does. The mod cannot tell a question on a card from a question in text, and the mark stays until the session's next turn.
- **No close of pop-out windows.** A mod cannot close a pop-out window. Close it yourself.
- **The mod sees only what the app shows.** State, section, nesting, pull request, and last activity come from the app's session list. A detached manager carries no "started by" link. Whether a detached manager still counts as started by the orchestrator is not verified.
- **No pixel spacing.** Box spacing is in character cells or in named steps. The row gap uses the smallest step.

## Files

- `hooks/register.tsx`: the hooks module. It reads the session list, draws the pane and the band, and runs the actions.
- `hooks/model.ts`: pure functions that build the board from the session rows.
- `types/index.d.ts`: the state contract and the row types.
- `hooks/*.test.*`: tests. Run them with `claude plugin test mission-control`.
