import {
  LEGACY_SERVICE_LAUNCHER_CONTEXT_ENV,
  SERVICE_LAUNCHER_CONTEXT_ENV,
} from "../cloud/serviceProtocol.ts";

// Agents inside a managed Concordia service inherit its home and launcher context; CI has neither.
for (const name of [
  "CONCORDIA_HOME",
  "CONCORDIA_BOOT_SERVICE_UNIT",
  SERVICE_LAUNCHER_CONTEXT_ENV,
  LEGACY_SERVICE_LAUNCHER_CONTEXT_ENV,
]) {
  delete process.env[name];
}
