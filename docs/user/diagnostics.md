# Maintenance, power, and diagnostics

Restarts, sleep, and where to look when something is slow or fails.

## After a restart

Chats that were working go on by themselves. If one cannot, it says what was lost and offers **Start again**. Background commands end with the server, and Concordia never repeats them by itself.

Before an update or when you close the app, Concordia lists the chats that still work and offers to wait for them.

To decide each time, turn off **Settings → Advanced → Maintenance → Continue chats after restarts**.

## Background activity and power

These are in **Settings → Advanced → Maintenance**:

| Setting                          | What it does                                              |
| -------------------------------- | --------------------------------------------------------- |
| **Keep awake while agents work** | The computer does not go to sleep while an agent works    |
| **Background activity**          | When Concordia looks for news in Git and at the providers |

| Background activity | Pauses                                                              |
| ------------------- | ------------------------------------------------------------------- |
| **Balanced**        | When nobody uses the app, the computer is locked, or it saves power |
| **Battery saver**   | Also on battery                                                     |
| **Performance**     | Never while a device is connected                                   |
| **Advanced**        | As you choose, with your own intervals                              |

## Where the time of a turn goes

Open **Worked for** above a finished turn. It shows the time for getting ready, the model, tools, hooks and waiting for you, and names the slowest hook. Only Claude and Codex report hooks.

## When something fails

**Settings → Advanced → Maintenance → Diagnostics** shows the latest failures, the slowest operations and the programs of the server. **Open logs folder** leads to the logs. In a terminal, `concordia trace summary --since 30m` shows the operations of the last 30 minutes.

If the desktop app itself stopped responding, the logs folder has `main-hangs.ndjson`, with what the app was doing and for how long. Attach it to a bug report.

If the whole computer is slow, see [What the computer is busy with](./computer-load.md).

## Export diagnostics to your own OpenTelemetry receiver

Concordia sends no logs anywhere unless you set `CONCORDIA_OTLP_TRACES_URL`, `CONCORDIA_OTLP_METRICS_URL` or `CONCORDIA_OTLP_LOGS_URL` for the server. `CONCORDIA_OTLP_PROTOCOL` and `CONCORDIA_OTLP_HEADERS` are for receivers that need them.
