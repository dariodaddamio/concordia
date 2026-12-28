// The one place that says which issues wait for a decision (`readScope`) and what an answer
// writes (`answer`). Nothing here runs by itself: every write is one click of a person.
import {
  type IssueDecision,
  type IssueDecisionAnswerInput,
  type IssueDecisionAnswerResult,
  type IssueDecisionInput,
  type IssueDecisionList,
  type IssueError,
  IssueOperationError,
  IssueUnavailableError,
  ProjectId,
  threadIssueKeyOf,
} from "@concordia/contracts";
import { resolveProjectSettings } from "@concordia/shared/projectSettings";
import * as SourceControlRateLimit from "@concordia/source-control-core/server/SourceControlRateLimit";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as IssueService from "./IssueService.ts";

const READ_CONCURRENCY = 4;

/** The projects that are turned on, as a cache key: a changed setting is a new read. */
const Selection = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ id: ProjectId, title: Schema.String, label: Schema.String })),
);
type Selected = (typeof Selection.Type)[number];
const encodeSelection = Schema.encodeSync(Selection);
const decodeSelection = Schema.decodeSync(Selection);

const gone = (operation: string) =>
  new IssueOperationError({
    operation,
    reason: "not-found",
    detail: "This issue no longer waits for a decision. Nothing was written.",
  });

export class IssueDecisions extends Context.Service<
  IssueDecisions,
  {
    readonly list: Effect.Effect<IssueDecisionList, IssueError>;
    readonly answer: (
      input: IssueDecisionAnswerInput,
    ) => Effect.Effect<IssueDecisionAnswerResult, IssueError>;
    /** Takes the label off, and never comments. */
    readonly finish: (input: IssueDecisionInput) => Effect.Effect<void, IssueError>;
    readonly close: (input: IssueDecisionInput) => Effect.Effect<void, IssueError>;
  }
>()("concordia/issue/IssueDecisions") {}

const make = Effect.gen(function* () {
  const issues = yield* IssueService.IssueService;
  const projects = yield* ProjectService.ProjectService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  /** Issues with a written answer and the label still on, by when that label was put on. */
  const halfDone = new Map<string, string>();
  // One write at a time, so a second click or device meets what the first one wrote.
  const writing = yield* Semaphore.make(1);

  const readScope = (project: IssueService.SupportedProject, label: string) =>
    project.api.decisions!.list({
      cwd: project.project.workspaceRoot,
      host: project.host,
      scope: project.scope,
      label,
    });

  const readProject = Effect.fnUntraced(function* (selected: Selected) {
    const problem = (message: string, unsupported = false) => ({
      projectId: selected.id,
      projectTitle: selected.title,
      message,
      unsupported,
    });
    const own = yield* issues.ownScopes(selected.id).pipe(Effect.result);
    if (own._tag === "Failure") {
      return { selected, scopes: [], problems: [problem(own.failure.message)] };
    }
    const { supported, unimplemented } = own.success;
    const scopes = supported.filter((scope) => scope.api.decisions !== undefined);
    const other = supported.find((scope) => scope.api.decisions === undefined);
    const elsewhere = other?.host ?? unimplemented[0];
    return {
      selected,
      scopes,
      problems:
        scopes.length > 0
          ? []
          : [
              elsewhere === undefined
                ? problem("The project has no repository with issues.")
                : problem(elsewhere, true),
            ],
    };
  });

  const lists = yield* Cache.make({
    capacity: 4,
    // Windows that open together share a read; each keeps its own answer for longer.
    timeToLive: "5 seconds",
    lookup: Effect.fn("IssueDecisions.read")(function* (key: string) {
      const read = yield* Effect.forEach(decodeSelection(key), readProject, {
        concurrency: READ_CONCURRENCY,
      });
      const problems = read.flatMap((project) => project.problems);
      // Checkouts of one repository are separate projects; ask for its issues once.
      const scopes = new Map(
        read
          .flatMap(({ selected, scopes }) => scopes.map((scope) => ({ selected, scope })))
          .map((entry) => [
            JSON.stringify([
              entry.scope.host,
              entry.scope.scope.toLowerCase(),
              entry.selected.label.toLowerCase(),
            ]),
            entry,
          ]),
      );
      const found = yield* Effect.forEach(
        scopes.values(),
        ({ selected, scope }) =>
          readScope(scope, selected.label).pipe(
            Effect.map((items) =>
              items.map((item) => ({
                ...item,
                projectId: selected.id,
                projectTitle: scope.project.title,
                tracker: scope.tracker,
                host: scope.host,
                scope: scope.scope,
                label: selected.label,
              })),
            ),
            Effect.catch((error) =>
              Effect.sync(() => {
                problems.push({
                  projectId: selected.id,
                  projectTitle: scope.project.title,
                  message: IssueService.trackerDetail(error),
                  unsupported: false,
                });
                return [];
              }),
            ),
          ),
        { concurrency: READ_CONCURRENCY },
      );
      return {
        decisions: found.flat().sort((a, b) => Date.parse(a.since) - Date.parse(b.since)),
        problems,
      };
    }),
  });

  const list = Effect.gen(function* () {
    const unreadable = Effect.mapError(
      (cause: unknown) =>
        new IssueOperationError({
          operation: "decisions",
          detail: "The projects and their settings could not be read.",
          cause,
        }),
    );
    const settings = yield* serverSettings.getSettings.pipe(unreadable);
    const chosen = Object.keys(settings.projectSettingsOverrides)
      .map((id) => ProjectId.make(id))
      .filter((id) => resolveProjectSettings(settings, id).settings.issueDecisions.enabled);
    if (chosen.length === 0) return { decisions: [], problems: [] };
    const shells = yield* projects.listShells({ projectIds: chosen }).pipe(unreadable);
    const selection = shells.map((project): Selected => ({
      id: project.id,
      title: project.title,
      label: resolveProjectSettings(settings, project.id).settings.issueDecisions.label,
    }));
    if (selection.length === 0) return { decisions: [], problems: [] };
    const read = yield* Cache.get(lists, encodeSelection(selection));
    return {
      problems: read.problems,
      decisions: read.decisions.map((decision): IssueDecision => ({
        ...decision,
        answered: halfDone.get(threadIssueKeyOf(decision)) === decision.since,
      })),
    };
  }).pipe(Effect.withSpan("IssueDecisions.list"));

  const requireOwn = Effect.fnUntraced(function* (input: IssueDecisionInput, operation: string) {
    const { supported } = yield* issues.ownScopes(input.projectId);
    const project = supported.find(
      (candidate) =>
        candidate.tracker === input.tracker &&
        candidate.host === input.host &&
        candidate.scope.toLowerCase() === input.scope.toLowerCase(),
    );
    if (project === undefined) return yield* IssueService.readOnly(operation);
    if (project.api.decisions === undefined) {
      return yield* new IssueUnavailableError({
        reason: "tracker-unsupported",
        tracker: input.tracker,
      });
    }
    return {
      project,
      decisions: project.api.decisions,
      target: {
        cwd: project.project.workspaceRoot,
        host: project.host,
        scope: project.scope,
        key: input.key,
        label: input.label,
      },
    };
  });

  type Own = Effect.Success<ReturnType<typeof requireOwn>>;

  /** A write is seen through to its end even when the window that asked goes away. */
  const write =
    <I extends IssueDecisionInput, A>(
      operation: string,
      run: (input: I, own: Own) => Effect.Effect<A, IssueError>,
    ) =>
    (input: I) =>
      requireOwn(input, operation).pipe(
        Effect.flatMap((own) =>
          run(input, own).pipe(
            Effect.ensuring(
              Effect.andThen(
                Cache.invalidateAll(lists),
                issues.forgetDetail(own.project, input.key),
              ),
            ),
          ),
        ),
        writing.withPermits(1),
        Effect.uninterruptible,
        Effect.provideService(SourceControlRateLimit.Interactive, true),
        Effect.withSpan(`IssueDecisions.${operation}`),
      );

  const answer = write(
    "answer",
    Effect.fnUntraced(function* (input: IssueDecisionAnswerInput, { decisions, target }: Own) {
      const key = threadIssueKeyOf(input);
      const fail = IssueService.toIssueError("answer");
      const state = yield* decisions.read(target).pipe(Effect.mapError(fail));
      if (state === null) return yield* gone("answer");
      if (!state.canTakeLabelOff) {
        return yield* new IssueOperationError({
          operation: "answer",
          detail:
            "This account may not change labels in the repository, so nothing was written. Triage access is needed.",
        });
      }
      const body = input.body.trim();
      // An earlier try whose reply got lost may have written it: the same words go out once.
      if (!state.ownComments.some((comment) => comment.trim() === body)) {
        if (halfDone.get(key) === state.since) {
          return yield* new IssueOperationError({
            operation: "answer",
            detail: "This issue is answered already. Only its label is still on.",
          });
        }
        const { label: _label, ...comment } = input;
        yield* issues.comment(comment);
      }
      halfDone.set(key, state.since);
      return yield* decisions.takeLabelOff(target).pipe(
        Effect.map(() => {
          halfDone.delete(key);
          return { labelRemoved: true };
        }),
        Effect.catch((error) =>
          Effect.logWarning("The label of an answered issue could not be taken off", error).pipe(
            Effect.as({ labelRemoved: false }),
          ),
        ),
      );
    }),
  );

  const finish = write("finish", (input: IssueDecisionInput, { decisions, target }) =>
    decisions.takeLabelOff(target).pipe(
      Effect.mapError(IssueService.toIssueError("finish")),
      Effect.map(() => void halfDone.delete(threadIssueKeyOf(input))),
    ),
  );

  const close = write("close", (input: IssueDecisionInput, { decisions, target }) =>
    decisions.close(target).pipe(
      Effect.mapError(IssueService.toIssueError("close")),
      Effect.map(() => void halfDone.delete(threadIssueKeyOf(input))),
    ),
  );

  return IssueDecisions.of({ list, answer, finish, close });
});

export const layer = Layer.effect(IssueDecisions, make);
