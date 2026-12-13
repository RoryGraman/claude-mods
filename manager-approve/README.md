# manager-approve

A pane for the Claude desktop app. It lists each manager session with a session card that waits for you, and shows why the manager wants each agent, with **Approve** and **Close** buttons.

It fits an orchestrator process in which a manager posts a session card (`start_session`, `own_initiative`) for each child or critic.

## The cards file

Each manager adds one JSON line to a cards file for each change of a card. The default file is `orchestrator/cards.jsonl` in the root of the main checkout. The newest line for a task wins.

```json
{"ts":"2026-12-13T05:00:00Z","task":"task_05e2bbea","manager":"local_947c…","title":"Test: count Earn docs pages","state":"waiting"}
```

`state` is one of `waiting`, `started`, `withdrawn` or `refused`. A card waits while its newest line says `waiting`. A card older than 7 days is skipped, because the app lets it expire.

A `waiting` line can carry a `brief`, so you can read why the manager wants the agent. Each field is optional:

```json
"brief":{"why":"A test of the card flow","steps":["Count the docs pages","Send the number"],"limits":"Read only","kind":"child","folder":"main checkout","base":"none","model":"haiku","startOk":"yes","doneWhen":"It sends the number"}
```

`steps` is a list of strings. Every other field is a string. The pane ignores a field with the wrong type.

## What the pane shows

- One group for each manager with a request that waits: the manager title, its state and its number of requests.
- Under the manager: **Approve all** and **Go to manager**.
- Under those: one row for each request. The row shows the card title, the why line, **Approve** and **Close**.
- Click the card title to open or close its brief: Why, What it will do, Limits, then kind, folder, base branch, model, START OK, done when and the task id.
- The pane reads the file again every 20 seconds, and when you press **Refresh**. No file means no request.

## What the buttons do

- **Approve** sends the manager `REPOST CARD: <title>` with the old task id. The manager posts the card again at the end of its chat, withdraws the old card, and adds a `withdrawn` line and a `waiting` line for the new task id. Then the pane opens the manager in split view. You click the new card there. Only your click can start a card.
- **Approve all** does the same for each request of that manager.
- **Close** sends the manager `CLOSE CARD: <title>`. The manager dismisses the card and adds a `withdrawn` line. The pane hides the request at once.
- **Go to manager** opens the manager in split view and sends nothing.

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
