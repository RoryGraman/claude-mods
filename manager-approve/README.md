# manager-approve

A pane for the Claude desktop app. It lists each manager session with a session card that waits for you, and gives each one an **Approve** button.

It fits an orchestrator process in which a manager posts a session card (`start_session`, `own_initiative`) for each child or critic.

## The cards file

Each manager adds one JSON line to a cards file for each change of a card. The default file is `orchestrator/cards.jsonl` in the root of the main checkout. The newest line for a task wins.

```json
{"ts":"2026-12-13T05:00:00Z","task":"task_05e2bbea","manager":"local_947c…","title":"Test: count Earn docs pages","state":"waiting"}
```

`state` is one of `waiting`, `started`, `withdrawn` or `refused`. A card waits while its newest line says `waiting`. A card older than 7 days is skipped, because the app lets it expire.

## What the pane shows

- One row for each manager with a card that waits: the manager title, its state, and the title of each card.
- "No card waits for you." when there is none.
- The pane reads the file again every 20 seconds, and when you press **Refresh**. No file means no card.

## What Approve does

1. It sends the manager `REPOST CARD: <title>`, with the old task id, one time for each card. The manager posts the card again at the end of its chat, withdraws the old card, and adds a `withdrawn` line and a `waiting` line for the new task id.
2. It opens the manager in split view beside this chat.

Then you click the new card there. Only your click can start a card. A message from another session cannot.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| Open in | `orchestrator` | A word in the title of the session where the pane opens by itself. Empty: only `/approve-managers` opens it. |
| Cards file | `orchestrator/cards.jsonl` | The cards file, relative to the root of the main checkout, or absolute. |
| Refresh seconds | `20` | How often the pane reads the cards file. |

## Limits

- The mod API has no hook for the sidebar rows, so the button is in a pane, not next to the sidebar title.
- A `claude://` link is drawn as plain text in a desktop pane, so Approve is a button that calls `open_session_in`.
- The app can ask you once before it opens a session that this session did not start.
