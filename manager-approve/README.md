# manager-approve

A pane for the Claude desktop app. It lists each manager session with a session card that waits for you, and gives each one an **Approve** button.

It fits the orchestrator process in which a manager posts a session card (`start_session`, `own_initiative`) for each child or critic and sends the orchestrator `CARD WAITING: <title>, <task_id>`.

## What the pane shows

- One row for each manager with a card that waits: the manager title, its state, and the title of each card.
- "No card waits for you." when there is none.
- The pane reads the sessions again every 60 seconds, and when you press **Refresh**.

## What Approve does

1. It sends the manager `REPOST CARD: <title>`, with the old task id. The manager posts the card again at the end of its chat, withdraws the old card, and sends the orchestrator the new task id.
2. It opens the manager in split view beside this chat.

Then you click the new card there. Only your click can start a card. A message from another session cannot.

## How it finds the cards

- It reads the last 400 messages of the orchestrator session.
- `CARD WAITING: <title>, <task_id>` from a manager opens a card.
- A later `CARD WAITING` with the same title and a new task id replaces the old one.
- `CARD STARTED`, `CARD WITHDRAWN`, `CARD DISMISSED` or `CARD REFUSED` from that manager (words may come before the colon) closes it. The orchestrator line `No card waits now` closes every card. A recent session with the card's title also closes it.
- Approve sends `REPOST CARD` one time for each task id. A second press on the same card only opens the manager.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| Open in | `orchestrator` | A word in the title of the session where the pane opens by itself. Empty: only `/approve-managers` opens it. |
| Orchestrator title | `orchestrator` | A word in the title of the orchestrator session. |
| Section | `Current Tasks` | A word in the name of the sidebar section that holds the managers and the orchestrator. |
| Refresh seconds | `60` | How often the pane reads the sessions. |

## Limits

- The mod API has no hook for the sidebar rows, so the button is in a pane, not next to the sidebar title.
- A `claude://` link is drawn as plain text in a desktop pane, so Approve is a button that calls `open_session_in`.
- The app can ask you once before it opens a session that this session did not start.
