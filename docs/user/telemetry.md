# Telemetry

Concordia sends no usage statistics and no crash reports. Logs stay on this computer unless you set up an export.

For every connection the app makes, see [What leaves the computer](./behind-the-scenes.md#what-leaves-the-computer).

## Export diagnostics to your own OpenTelemetry receiver

Set CONCORDIA_OTLP_TRACES_URL, CONCORDIA_OTLP_METRICS_URL, or CONCORDIA_OTLP_LOGS_URL to your OpenTelemetry receiver. Set CONCORDIA_OTLP_PROTOCOL and CONCORDIA_OTLP_HEADERS if required by the receiver.

Choose which signals to export. An unset endpoint leaves that signal local.
