import {
  FeedbackSendError,
  type FeedbackReport,
  type FeedbackSendInput,
  type FeedbackSendResult,
  type FeedbackTarget,
  SourceControlProviderKind,
} from "@concordia/contracts";
import { DEFAULT_FEEDBACK_REPOSITORY, parseFeedbackRepository } from "@concordia/shared/feedback";
import * as HostProcess from "@concordia/shared/HostProcess";
import { errorForSharing, redactForSharing } from "@concordia/shared/redactText";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import packageJson from "../../package.json" with { type: "json" };
import * as ServerConfig from "../config.ts";
import * as TraceDiagnostics from "../diagnostics/TraceDiagnostics.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as SourceControlBuiltInDrivers from "../sourceControl/builtInDrivers.ts";

declare const __CONCORDIA_FEEDBACK_REPOSITORY__: string | undefined;
const FEEDBACK_REPOSITORY =
  (typeof __CONCORDIA_FEEDBACK_REPOSITORY__ === "undefined"
    ? undefined
    : __CONCORDIA_FEEDBACK_REPOSITORY__) || DEFAULT_FEEDBACK_REPOSITORY;

const GITHUB = SourceControlProviderKind.make("github");
const REPORTED_MS = 10 * 60_000;

/** Feedback about Concordia itself, which goes to one GitHub repository named in the build. */
export class Feedback extends Context.Service<
  Feedback,
  {
    readonly target: Effect.Effect<FeedbackTarget>;
    /** This server's part of "What happened just now", with nothing private in it. */
    readonly report: Effect.Effect<FeedbackReport>;
    readonly send: (
      input: FeedbackSendInput,
    ) => Effect.Effect<FeedbackSendResult, FeedbackSendError>;
  }
>()("concordia/feedback/Feedback") {}

/** @public */
export const make = Effect.fn("Feedback.make")(function* (repository: string) {
  const config = yield* ServerConfig.ServerConfig;
  const drivers = yield* SourceControlBuiltInDrivers.SourceControlDrivers;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const traces = yield* TraceDiagnostics.TraceDiagnostics;
  const platform = yield* HostProcess.Platform;
  const architecture = yield* HostProcess.Architecture;
  const home = yield* HostProcess.HomeDirectory;

  const destination = parseFeedbackRepository(repository);
  const github = drivers.get(GITHUB).pipe(Effect.map((driver) => driver?.feedback));

  const report = Effect.gen(function* () {
    const since = (yield* Clock.currentTimeMillis) - REPORTED_MS;
    const { latestFailures, latestWarningAndErrorLogs } = yield* traces.read({
      traceFilePath: config.serverTracePath,
      maxFiles: config.traceMaxFiles,
    });
    const errors = [
      ...latestFailures.map((failure) => ({
        at: failure.endedAt,
        text: `${failure.name}: ${failure.cause}`,
      })),
      ...latestWarningAndErrorLogs
        .filter(({ level }) => /^(?:error|fatal)$/iu.test(level))
        .map((log) => ({ at: log.seenAt, text: `${log.spanName}: ${log.message}` })),
    ]
      .filter(({ at }) => DateTime.toEpochMillis(at) >= since)
      .toSorted((left, right) => DateTime.toEpochMillis(right.at) - DateTime.toEpochMillis(left.at))
      .map(({ at, text }) => `${DateTime.formatIso(at)} ${errorForSharing(text, [home])}`);
    const agents = (yield* providers.getProviders)
      .filter(({ installed }) => installed)
      .map(({ driver, version }) => `${driver} ${version ?? "(version unknown)"}`);
    return {
      text: [
        redactForSharing(
          [
            `Server: ${packageJson.version} on ${platform} ${architecture}`,
            `Agents: ${agents.length === 0 ? "none installed" : [...new Set(agents)].join(", ")}`,
          ].join("\n"),
          [home],
        ),
        "",
        "Server errors in the last ten minutes:",
        ...(errors.length === 0 ? ["none"] : errors),
      ].join("\n"),
    };
  });

  return Feedback.of({
    target: github.pipe(
      Effect.flatMap((feedback) =>
        destination === null || feedback === undefined
          ? Effect.succeed({ status: "unreachable" as const, visibility: null })
          : feedback.target(destination.host, destination.repository),
      ),
      Effect.map((target) => ({ repository, ...target })),
      Effect.withSpan("Feedback.target"),
    ),
    report: report.pipe(Effect.withSpan("Feedback.report")),
    send: Effect.fn("Feedback.send")(function* (input) {
      const feedback = yield* github;
      return yield* destination === null || feedback === undefined
        ? new FeedbackSendError({ reason: "unreachable" })
        : feedback.send(destination.host, destination.repository, input);
    }),
  });
});

export const layer = Layer.effect(Feedback, make(FEEDBACK_REPOSITORY));
