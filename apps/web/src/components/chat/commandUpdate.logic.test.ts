import { EnvironmentId, type DesktopUpdateState } from "@concordia/contracts";
import { expect, it } from "vite-plus/test";

import { isSameUpdate, resolveUpdateOffer } from "./commandUpdate.logic";

const IDLE: DesktopUpdateState = {
  enabled: true,
  status: "up-to-date",
  channel: "latest",
  currentVersion: "1.0.0",
  hostArch: "x64",
  appArch: "x64",
  runningUnderArm64Translation: false,
  availableVersion: null,
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};
const server = (id: string, version = "1.0.0") => ({
  environmentId: EnvironmentId.make(id),
  version,
});
const READY = { ...IDLE, status: "downloaded", downloadedVersion: "2.0.0" } as const;

// A confirmed click restarts whatever it installs, so it must mean what the user read.
it.each([
  {
    name: "the app's download finishes over a server update",
    from: { desktop: { ...IDLE, status: "checking" }, server: server("desk") },
    to: { desktop: READY, server: server("desk") },
  },
  {
    name: "a newer download replaces the first",
    from: { desktop: READY, server: null },
    to: { desktop: { ...READY, downloadedVersion: "2.0.1" }, server: null },
  },
  {
    name: "the chat moves to another machine",
    from: { desktop: null, server: server("desk") },
    to: { desktop: null, server: server("laptop") },
  },
  {
    name: "the server's target changes",
    from: { desktop: null, server: server("desk") },
    to: { desktop: null, server: server("desk", "1.0.1") },
  },
] as const)("a confirmation does not carry over when $name", ({ from, to }) => {
  const asked = resolveUpdateOffer(from);
  expect(isSameUpdate(asked, resolveUpdateOffer(from))).toBe(true);
  expect(isSameUpdate(asked, resolveUpdateOffer(to))).toBe(false);
});
