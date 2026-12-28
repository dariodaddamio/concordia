import {
  ProviderSetupError,
  type ProviderHook,
  type ProviderInstanceId,
  type ProviderRulesReport,
  type ProviderRulesState,
  type ProviderRulesStatuses,
  type ProviderRulesTrustInput,
  type ProviderRulesTrustResult,
  type ProviderSetupInput,
} from "@concordia/contracts";
import type { ProviderInstance } from "@concordia/provider-core/server/driver";
import type { ProviderRulesController } from "@concordia/provider-core/server/rules";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as RcRef from "effect/RcRef";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { ChildProcessSpawner } from "effect/process";

import * as ProviderInstanceRegistry from "../ProviderInstanceRegistry.ts";
import * as RulesProgramCli from "./RulesProgramCli.ts";
import { rulesState } from "./rulesProgramHooks.ts";

/**
 * Whether each account follows the rules of a person's own rules program, and the two things that make it so: installing the
 * hooks and accepting them. Accepting is for a person looking at the hooks, so neither the MCP
 * tools nor scheduled tasks call this service: an agent must not lift its own restrictions, or
 * approve a command that then runs outside its sandbox.
 */
export class ProviderRulesService extends Context.Service<
  ProviderRulesService,
  {
    /** Follows every account while someone is subscribed, and asks a provider only after a change. */
    readonly subscribe: Stream.Stream<ProviderRulesStatuses>;
    readonly read: (
      input: ProviderSetupInput,
    ) => Effect.Effect<ProviderRulesReport, ProviderSetupError>;
    /** Runs the program's own installer for this account alone. The hooks still have to be accepted. */
    readonly install: (
      input: ProviderSetupInput,
    ) => Effect.Effect<ProviderRulesReport, ProviderSetupError>;
    /**
     * Accepts exactly the hooks named, or nothing if the account's hooks are no longer those. The
     * outcome is what the provider reports afterwards, never what was sent to it.
     */
    readonly trust: (
      input: ProviderRulesTrustInput,
    ) => Effect.Effect<ProviderRulesTrustResult, ProviderSetupError>;
  }
>()("concordia/provider/rules/ProviderRulesService") {}

const CHECK_INTERVAL = "5 seconds";
// Below the interval, so the first retry comes with the next look.
const FIRST_RETRY_MS = 2_500;
const MAX_RETRY_MS = 60_000;

type RunningHooks = ReadonlyMap<string, ProviderHook["owner"]>;

interface Known {
  readonly controller: ProviderRulesController;
  /** The files behind the answer, as they were before it was read. */
  readonly signature: string;
  readonly state: ProviderRulesState;
  /** The hooks the provider ran when it last said so, and whose. Undefined: it was never asked. */
  readonly running: RunningHooks | undefined;
  /** Failed checks in a row. No file has to change for the next one to succeed. */
  readonly failures: number;
  readonly retryAt: number | null;
}
type Statuses = ReadonlyMap<ProviderInstanceId, Known>;

const needsTrust = (hook: ProviderHook) => hook.trust === "new" || hook.trust === "changed";

const hookKey = ({ id, hash }: Pick<ProviderHook, "id" | "hash">) => `${id}\n${hash}`;

const runningHooks = (report: ProviderRulesReport): RunningHooks =>
  new Map(
    report.hooks
      .filter((hook) => hook.enabled && !needsTrust(hook))
      .map((hook) => [hookKey(hook), hook.owner]),
  );

/** The rules' hooks left the file, so the same ones coming back must count as new. */
const withoutRules = (running: RunningHooks | undefined): RunningHooks | undefined =>
  running && new Map([...running].filter(([, owner]) => owner !== "rules"));

export const make = Effect.gen(function* () {
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const fileSystem = yield* FileSystem.FileSystem;
  const services = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  >();
  const statuses = yield* SubscriptionRef.make<Statuses>(new Map());
  const changes = yield* Semaphore.make(1);
  const checks = yield* Semaphore.make(1);

  // Untraced: runs for every file of every account each few seconds.
  const fingerprint = Effect.fnUntraced(function* (file: string) {
    return yield* fileSystem.stat(file).pipe(
      Effect.map(
        ({ ino, size, mtime }) =>
          `${Option.getOrElse(ino, () => 0)}:${size}:${Option.match(mtime, { onNone: () => 0, onSome: (date) => date.getTime() })}`,
      ),
      Effect.orElseSucceed(() => "none"),
    );
  });
  const signatureOf = Effect.fnUntraced(function* (
    controller: ProviderRulesController,
    locate: typeof RulesProgramCli.locate = RulesProgramCli.locate,
  ) {
    const program = yield* locate(controller);
    const files = program === null ? controller.files : [...controller.files, program];
    return [program, ...(yield* Effect.forEach(files, fingerprint))].join("\n");
  });

  const describe = Effect.fnUntraced(function* (
    instanceId: ProviderInstanceId,
    controller: ProviderRulesController,
  ) {
    const name = RulesProgramCli.displayName(controller.program);
    const installed = (yield* RulesProgramCli.locate(controller)) !== null;
    const listing = yield* Effect.result(controller.list);
    const hasRuleHooks = yield* controller.hasRuleHooks;
    const hooks = listing._tag === "Success" ? listing.success.hooks : undefined;
    const warnings = listing._tag === "Success" ? [...listing.success.warnings] : [];
    if (listing._tag === "Failure") {
      yield* Effect.logWarning("Could not list a provider's hooks.", { cause: listing.failure });
    }
    const [version, complete] = !installed
      ? [null, null]
      : yield* Effect.all(
          [
            RulesProgramCli.version(controller).pipe(Effect.orElseSucceed(() => null)),
            hasRuleHooks
              ? RulesProgramCli.isComplete(controller).pipe(
                  Effect.catch((error) =>
                    Effect.sync((): boolean | null => {
                      warnings.push(`${name}: ${error.detail}`);
                      return null;
                    }),
                  ),
                )
              : Effect.succeed(false),
          ],
          { concurrency: "unbounded" },
        );
    const program = { name, installed, version, complete };
    return {
      instanceId,
      state: rulesState({ hooks, hasRuleHooks, program }),
      asksForTrust: controller.trust !== undefined,
      program,
      hooks: hooks ?? [],
      unlisted: listing._tag === "Failure" ? listing.failure.reason : null,
      warnings: warnings.map((warning) => warning.slice(0, 2_000)),
    } satisfies ProviderRulesReport;
  });

  const publish = Effect.fnUntraced(function* (
    instanceId: ProviderInstanceId,
    known: Known,
    accepted?: ReadonlySet<string>,
  ) {
    const previous = (yield* SubscriptionRef.get(statuses)).get(instanceId);
    yield* SubscriptionRef.update(statuses, (current) => new Map(current).set(instanceId, known));
    // Also when a hook was accepted elsewhere: a running provider read them at its start. One that
    // is gone restarts nothing, so a session keeps the rules it has. A first answer cannot tell
    // which of the person's own hooks are new, so those count only when they were just accepted.
    const before = previous?.running;
    const startedToRun = [...(known.running ?? [])].some(([hook, owner]) =>
      before ? !before.has(hook) : owner === "rules" || accepted?.has(hook) === true,
    );
    if (startedToRun) {
      yield* known.controller.reload ?? Effect.void;
    }
  });

  /** Reads one account and publishes what it says. */
  const check = Effect.fn("ProviderRulesService.check")(function* (
    instanceId: ProviderInstanceId,
    controller: ProviderRulesController,
    accepted?: ReadonlySet<string>,
  ) {
    // First, so a change during the read is noticed by the next look at the files.
    const signature = yield* signatureOf(controller).pipe(Effect.provide(services));
    const report = yield* describe(instanceId, controller).pipe(Effect.provide(services));
    const previous = (yield* SubscriptionRef.get(statuses)).get(instanceId);
    const failures = report.state === "unknown" ? (previous?.failures ?? 0) + 1 : 0;
    const now = yield* Clock.currentTimeMillis;
    yield* publish(
      instanceId,
      {
        controller,
        signature,
        state: report.state,
        running:
          report.unlisted === null
            ? runningHooks(report)
            : report.state === "none"
              ? withoutRules(previous?.running)
              : previous?.running,
        failures,
        retryAt:
          failures === 0
            ? null
            : now + Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.min(failures - 1, 10)),
      },
      accepted,
    );
    return report;
  });

  // Untraced: most passes only compare file times.
  const checkChanged = Effect.fnUntraced(function* () {
    const accounts = (yield* registry.listInstances).filter(
      (instance): instance is ProviderInstance & { readonly rules: ProviderRulesController } =>
        instance.enabled && instance.rules !== undefined,
    );
    const present = new Set(accounts.map((account) => account.instanceId));
    yield* SubscriptionRef.update(statuses, (current) =>
      [...current.keys()].every((id) => present.has(id))
        ? current
        : new Map([...current].filter(([id]) => present.has(id))),
    );
    // Accounts mostly share one PATH, so one look through its folders answers for all of them.
    const located = new Map<string | undefined, string | null>();
    const locate = Effect.fnUntraced(function* (
      account: Parameters<typeof RulesProgramCli.locate>[0],
    ) {
      const seen = located.get(account.searchPath);
      if (seen !== undefined) return seen;
      const path = yield* RulesProgramCli.locate(account);
      located.set(account.searchPath, path);
      return path;
    });
    for (const { instanceId, rules } of accounts) {
      const known = (yield* SubscriptionRef.get(statuses)).get(instanceId);
      if (
        known?.controller === rules &&
        (known.retryAt === null || (yield* Clock.currentTimeMillis) < known.retryAt) &&
        known.signature === (yield* signatureOf(rules, locate).pipe(Effect.provide(services)))
      )
        continue;
      // An account that never had rules needs no provider process to say so.
      if (yield* rules.hasRuleHooks) yield* check(instanceId, rules);
      else {
        const signature = yield* signatureOf(rules).pipe(Effect.provide(services));
        yield* publish(instanceId, {
          controller: rules,
          signature,
          state: "none",
          running: withoutRules(known?.running),
          failures: 0,
          retryAt: null,
        });
      }
    }
  });
  const following = yield* RcRef.make({
    acquire: Effect.gen(function* () {
      const accountChanges = yield* registry.subscribeChanges;
      yield* Stream.merge(
        Stream.fromSchedule(Schedule.spaced(CHECK_INTERVAL)),
        Stream.fromSubscription(accountChanges),
      ).pipe(
        Stream.map(() => undefined),
        Stream.merge(Stream.succeed(undefined)),
        Stream.buffer({ capacity: 1, strategy: "sliding" }),
        Stream.runForEach(() =>
          checks.withPermit(checkChanged()).pipe(Effect.ignoreCause({ log: true })),
        ),
        Effect.forkScoped,
      );
    }),
    idleTimeToLive: "1 minute",
  });

  const getController = Effect.fnUntraced(function* (
    instanceId: ProviderInstanceId,
    operation: string,
  ) {
    const instance = yield* registry.getInstance(instanceId);
    if (instance?.rules) return instance.rules;
    return yield* new ProviderSetupError({
      instanceId,
      operation,
      detail: instance
        ? "Rules are not available for this account."
        : "This account is no longer available.",
    });
  });

  return ProviderRulesService.of({
    subscribe: Stream.unwrap(
      RcRef.get(following).pipe(Effect.as(SubscriptionRef.changes(statuses))),
    ).pipe(
      Stream.map((current) => ({
        accounts: [...current].map(([instanceId, { state, controller }]) => ({
          instanceId,
          state,
          program: RulesProgramCli.displayName(controller.program),
        })),
      })),
      Stream.changesWith(
        (left, right) =>
          left.accounts.length === right.accounts.length &&
          left.accounts.every(
            (account, index) =>
              account.instanceId === right.accounts[index]!.instanceId &&
              account.state === right.accounts[index]!.state,
          ),
      ),
    ),
    read: Effect.fn("ProviderRulesService.read")(function* ({ instanceId }) {
      return yield* check(instanceId, yield* getController(instanceId, "readRules"));
    }),
    install: Effect.fn("ProviderRulesService.install")(function* ({ instanceId }) {
      const controller = yield* getController(instanceId, "installRules");
      return yield* changes.withPermit(
        Effect.gen(function* () {
          yield* RulesProgramCli.install(controller).pipe(
            Effect.provide(services),
            Effect.mapError(
              (cause) =>
                new ProviderSetupError({
                  instanceId,
                  operation: "installRules",
                  detail: cause.detail,
                  cause,
                }),
            ),
          );
          yield* controller.afterInstall ?? Effect.void;
          return yield* check(instanceId, controller);
        }),
      );
    }),
    trust: Effect.fn("ProviderRulesService.trust")(function* ({ instanceId, owner, hooks }) {
      const controller = yield* getController(instanceId, "trustRules");
      const failure = (detail: string, cause?: unknown) =>
        new ProviderSetupError({
          instanceId,
          operation: "trustRules",
          detail,
          ...(cause === undefined ? {} : { cause }),
        });
      const { trust } = controller;
      if (!trust) return yield* failure("This provider runs its hooks without asking for trust.");
      if (owner === "other" && hooks.length !== 1) {
        return yield* failure("Hooks that are not part of the rules are accepted one at a time.");
      }
      return yield* changes.withPermit(
        Effect.gen(function* () {
          const listing = yield* controller.list.pipe(
            Effect.mapError((cause) => failure("Could not check the hooks. Try again.", cause)),
          );
          const accepted = new Map(hooks.map(({ id, hash }) => [id, hash]));
          const now = listing.hooks.filter((hook) => hook.owner === owner);
          const asShown = (hook: ProviderHook) => accepted.get(hook.id) === hook.hash;
          const allStillThere = now.filter(asShown).length === accepted.size;
          // A rule that appeared since is one nobody read, so the whole list is shown again.
          const nothingNew = owner === "other" || now.filter(needsTrust).every(asShown);
          if (!allStillThere || !nothingNew) {
            return { outcome: "changed" as const, report: yield* check(instanceId, controller) };
          }
          if (now.some((hook) => asShown(hook) && hook.undisclosed !== null)) {
            return yield* failure(
              "The provider does not show everything this hook does, so it cannot be trusted here.",
            );
          }
          if (now.some((hook) => asShown(hook) && needsTrust(hook))) {
            yield* trust(hooks).pipe(
              Effect.mapError((cause) =>
                failure("The provider did not save it. Try again.", cause),
              ),
            );
          }
          const report = yield* check(instanceId, controller, new Set(hooks.map(hookKey)));
          const confirmed = report.hooks.filter(
            (hook) => asShown(hook) && hook.trust === "trusted",
          );
          const outcome =
            confirmed.length === accepted.size
              ? ("trusted" as const)
              : report.hooks.some((hook) => accepted.has(hook.id) && !asShown(hook))
                ? ("changed" as const)
                : ("unconfirmed" as const);
          return { outcome, report };
        }),
      );
    }),
  });
});

export const layer = Layer.effect(ProviderRulesService, make);
