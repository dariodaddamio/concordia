# Observability

Server observability has three outputs: pretty stdout logs (not persisted locally, except SSH-managed launches at `~/.concordia/ssh-launch/<state>/server.log`), a local NDJSON trace file (always on), and optional OTLP export (traces, metrics, logs).

## Local traces and event-loop stalls

Default trace paths (`server.trace.ndjson`):

- Production / explicit `--home-dir` / `CONCORDIA_HOME`: `<home>/userdata/logs/server.trace.ndjson`
- Linked worktree dev run: `<worktree>/.concordia/userdata/logs/server.trace.ndjson`
- Non-worktree dev run: `~/.concordia/dev/logs/server.trace.ndjson`

Summarize counts, rates, and latency percentiles offline (even while a server is stalled or stopped):

```sh
concordia trace summary --since 30m --limit 40
# Set CONCORDIA_TRACE_FILE=/path/to/server.trace.ndjson for dev or copied traces
```

Logs emitted inside an active span (`Effect.log*`) attach as span events unless `CONCORDIA_OTLP_LOGS_URL` is configured (which exports all log records directly to avoid duplicates).

Event-loop stalls (>2 s) write `server.eventLoop.stall` spans and append to `event-loop-stalls.ndjson` beside the trace file. SQLite spans carry `db.connection` (`writer`/`reader`) and `db.lock_wait_ms` (queue wait off the event loop—subtract it before blaming query speed). Metrics live only in-process unless OTLP export is enabled.

At trace level Info or above (the default), with timing enabled, the local server file samples routine spans: SQLite, workflow runs (step code, retry schedules, cleanup and the agent threads a run starts are excluded; spans an author adds in the workflow body itself are sampled), and spans marked with `routineSpan` from `@concordia/shared/observability` (high-volume lookups and sweeps). A routine span that succeeds in under 10 ms without events is kept only when its own span ID ends in `00` (about one in 256). The key is per span, not per trace or parent, because background fibers share the server's boot trace and recurring ticks reuse one parent span. Counts and averages for these spans in the local file and Settings → Advanced → Maintenance → Diagnostics are therefore a biased sample. `CONCORDIA_TRACE_MIN_LEVEL=Debug` keeps everything. This sampling does not apply to OTLP export.

## Hangs of the desktop main process

When the Electron main process stops responding for 5 seconds, a thread of its own appends to `main-hangs.ndjson` beside `desktop.trace.ndjson`. The record survives a kill. It starts with the spans that were open and the latest ones that ended, because `desktop.trace.ndjson` holds quiet spans in memory for up to ten minutes and a killed process loses those. Later lines say how long the hang has lasted, and `hang-ended` means it recovered. Nothing is written while the process responds.

- Times are exact to about two seconds. Time asleep does not count, and neither does a native dialog that waits for an answer.
- `processCpuMs` near zero means the main thread waits for something; near the length of the hang, it spins.
- Of a span it keeps only the name, without an HTTP path, the IPC channel, the times and whether it failed.
- Work outside a span does not show. Wrap a suspect with `duringMainActivity` from `apps/desktop/src/telemetry/MainActivity.ts` to name it.

## Ways a full chat went on

`node apps/server/scripts/handoff-comparison.ts --db <statev2.sqlite>` lists each move to a fresh session and each compaction in a database, with the tokens before and after, and a median for each way. It only reads that file. `--help` says what the numbers cannot show.

## Local OTLP stack (Grafana LGTM)

```sh
docker run --name lgtm -p 3000:3000 -p 4317:4317 -p 4318:4318 --rm -ti grafana/otel-lgtm
```

Open `http://localhost:3000` (`admin`/`admin`), export OTLP URLs in the shell, and restart the server from that same shell (packaged desktop apps launched from Finder/Dock/Start Menu do not inherit shell env vars):

```sh
export CONCORDIA_OTLP_TRACES_URL=http://localhost:4318/v1/traces
export CONCORDIA_OTLP_METRICS_URL=http://localhost:4318/v1/metrics
export CONCORDIA_OTLP_LOGS_URL=http://localhost:4318/v1/logs
export OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=development
vp run dev
```

## OTLP configuration and kill switches

- **Endpoints:** `CONCORDIA_OTLP_{TRACES,METRICS,LOGS}_URL` outrank standard `OTEL_EXPORTER_OTLP_{TRACES,METRICS,LOGS}_ENDPOINT` and `OTEL_EXPORTER_OTLP_ENDPOINT`. `CONCORDIA_OTLP_HEADERS` / `CONCORDIA_OTLP_PROTOCOL` (`http/json` default) apply only to `CONCORDIA_OTLP_*` endpoints; `OTEL_EXPORTER_OTLP_*` endpoints read `OTEL_EXPORTER_OTLP_*` headers/protocol (`http/protobuf` default). See [user telemetry](../user/diagnostics.md#export-diagnostics-to-your-own-opentelemetry-receiver) for Settings precedence.
- **Service names are fixed:** `t3code-server` (backend), `t3code-desktop` (Electron main, traces/logs only), and `t3code-web` (UI). `OTEL_SERVICE_NAME` is ignored—distinguish installs with `OTEL_RESOURCE_ATTRIBUTES` (e.g. `deployment.environment.name=staging`).
- **Kill switches:** `CONCORDIA_OTEL_SDK_DISABLED` (outranks `OTEL_SDK_DISABLED`, accepts standard boolean spellings; `OTEL_SDK_DISABLED` only accepts `true`) disables all OTLP export in server and desktop while keeping local traces and stdout intact. `OTEL_{TRACES,METRICS,LOGS}_EXPORTER=none` disables a single signal unless overridden by `CONCORDIA_OTLP_*_URL`.
- **Trace tuning:** `CONCORDIA_TRACE_FILE`, `CONCORDIA_TRACE_MAX_BYTES`, `CONCORDIA_TRACE_MAX_FILES`, `CONCORDIA_TRACE_MIN_LEVEL`, `CONCORDIA_TRACE_TIMING_ENABLED`.
- **Instrumentation rules:** Trace operation boundaries via `Effect.fn("Service.operation")` (see [Effect services](../internals/02_effect-services.md)). Put high-cardinality IDs/paths on span attributes, never on metric labels.

## Heap snapshots

On macOS and Linux (not Windows), send `SIGUSR2` to the server PID from `server-runtime.json` (in the server's state dir beside `logs/`) to write `<logsDir>/server-<pid>-<timestamp>.heapsnapshot` for Chrome DevTools Memory tab:

```sh
pid="$(jq .pid "${CONCORDIA_HOME:-$HOME/.concordia}/userdata/server-runtime.json")"
ps -p "$pid" -o command=   # verify it is the Concordia server—never signal desktop or launcher
kill -USR2 "$pid"
```

- Writing pauses the server (up to a minute+ on large heaps) and needs roughly as much free RAM as the heap—send once, and avoid on a swapping host.
- Snapshots contain tokens, secrets, and thread content. Never share them publicly, and delete them manually when finished.
