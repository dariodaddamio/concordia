import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2SkillUse,
  OrchestrationV2TurnItem,
  RunId,
} from "@concordia/contracts";
import { skillSignals } from "@concordia/shared/skillUses";
import * as DateTime from "effect/DateTime";

import type { ProviderClientDefinition } from "@concordia/provider-core/client";
import type { ProviderMentionSkill } from "./providerSkills.ts";

/** One skill in one turn. */
export interface TurnSkillUse extends Pick<
  OrchestrationV2SkillUse,
  "threadId" | "runId" | "entryId" | "name" | "path" | "at" | "subagent"
> {
  /** `read` when the agent only opened the skill's file, which it can do for other reasons. */
  readonly how: "used" | "read";
  readonly askedBy: "user" | "agent";
  readonly count: number;
}

const usesByItem = new WeakMap<OrchestrationV2TurnItem, ReadonlyArray<OrchestrationV2SkillUse>>();

function itemSkillUses(item: OrchestrationV2TurnItem) {
  const known = usesByItem.get(item);
  if (known !== undefined) return known;
  const uses = skillSignals(item).map((signal) => ({
    threadId: item.threadId,
    runId: item.runId,
    entryId: item.type === "user_message" ? item.messageId : item.id,
    at: item.startedAt ?? item.updatedAt,
    ...signal,
  }));
  usesByItem.set(item, uses);
  return uses;
}

/** What the loaded rows say, and what the server says about the rest. */
export function mergeSkillUses(
  rows: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
  fromServer: ReadonlyArray<OrchestrationV2SkillUse>,
): ReadonlyArray<OrchestrationV2SkillUse> {
  const loaded = rows.flatMap(({ item }) => itemSkillUses(item));
  if (fromServer.length === 0) return loaded;
  const known = new Set(
    rows.map(({ item }) => String(item.type === "user_message" ? item.messageId : item.id)),
  );
  return [...fromServer.filter((use) => !known.has(use.entryId)), ...loaded].toSorted(
    (left, right) => DateTime.toEpochMillis(left.at) - DateTime.toEpochMillis(right.at),
  );
}

/**
 * The skills each turn used, in the order they came. A mention counts by itself only where the
 * agent is sure to be handed the skill; elsewhere it only says who asked for what was then loaded.
 */
export function resolveTurnSkillUses(input: {
  readonly uses: ReadonlyArray<OrchestrationV2SkillUse>;
  readonly skills: ReadonlyArray<ProviderMentionSkill>;
  readonly mentionsOf: (runId: RunId | null) => ProviderClientDefinition["mentionedSkills"];
}): ReadonlyArray<TurnSkillUse> {
  const catalog = new Map(input.skills.map((skill) => [skill.name, skill]));
  const lastMention = new Map(
    input.uses.flatMap((use) =>
      use.how === "mentioned" && catalog.has(use.name) ? [[use.entryId, use.name] as const] : [],
    ),
  );
  const isHandedOver = (use: OrchestrationV2SkillUse) => {
    const mentions = input.mentionsOf(use.runId);
    return (
      mentions !== undefined &&
      catalog.has(use.name) &&
      (use.command !== true || mentions.asCommand) &&
      (mentions.handedOver === "all" || lastMention.get(use.entryId) === use.name)
    );
  };
  const bySkill = new Map<string, OrchestrationV2SkillUse[]>();
  for (const use of input.uses) {
    const key = JSON.stringify([use.threadId, use.runId ?? use.entryId, use.name]);
    const group = bySkill.get(key);
    if (group === undefined) bySkill.set(key, [use]);
    else group.push(use);
  }
  return [...bySkill.values()].flatMap((group) => {
    const loads = group.filter(({ how }) => how === "loaded");
    const mention = group.find(({ how }) => how === "mentioned");
    const shown =
      loads[0] ??
      (mention && isHandedOver(mention) ? mention : group.find(({ how }) => how === "read"));
    if (shown === undefined) return [];
    const path = shown.path ?? group.find((use) => use.path)?.path ?? catalog.get(shown.name)?.path;
    return [
      {
        threadId: shown.threadId,
        runId: shown.runId,
        entryId: shown.entryId,
        name: shown.name,
        at: shown.at,
        ...(path === undefined ? {} : { path }),
        ...(shown.subagent === undefined ? {} : { subagent: shown.subagent }),
        how: shown.how === "read" ? ("read" as const) : ("used" as const),
        askedBy: mention === undefined ? ("agent" as const) : ("user" as const),
        count: Math.max(1, loads.length),
      },
    ];
  });
}

export interface ThreadSkillUse extends Pick<TurnSkillUse, "name" | "how" | "count"> {
  readonly last: TurnSkillUse;
}

/** Each skill once, the last used first. A subagent's stay apart from the chat's own. */
export function summarizeSkillUses(
  uses: ReadonlyArray<TurnSkillUse>,
): ReadonlyArray<ThreadSkillUse> {
  const bySkill = new Map<string, ThreadSkillUse>();
  for (const use of uses) {
    const key = JSON.stringify([use.subagent === undefined ? null : use.threadId, use.name]);
    const before = bySkill.get(key);
    // A file that was read adds nothing to a skill that was used.
    if (before?.how === "used" && use.how === "read") continue;
    const adds = before?.how === use.how ? before.count : 0;
    bySkill.delete(key);
    bySkill.set(key, { name: use.name, how: use.how, count: adds + use.count, last: use });
  }
  // Reversed first, so that of two used at the same moment the later one also leads.
  return [...bySkill.values()]
    .toReversed()
    .toSorted(
      (left, right) => DateTime.toEpochMillis(right.last.at) - DateTime.toEpochMillis(left.last.at),
    );
}
