import { fromLenientJson } from "@concordia/shared/schemaJson";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as Schema from "effect/Schema";

const decodeInlineConfig = Schema.decodeOption(fromLenientJson(Schema.Unknown));

/** The inline config with these compaction keys set, or undefined when it is not one we can edit. */
export function withCompactionConfig(
  content: string | undefined,
  compaction: { readonly auto?: false; readonly background?: false },
): string | undefined {
  const config = Option.getOrUndefined(decodeInlineConfig(content ?? "{}"));
  if (
    !P.isReadonlyObject(config) ||
    (config.compaction !== undefined && !P.isReadonlyObject(config.compaction))
  )
    return undefined;
  return JSON.stringify({ ...config, compaction: { ...config.compaction, ...compaction } });
}

/**
 * The inline config with OpenCode's own session titles off. Concordia names its chats itself, and
 * OpenCode sends the first message to `small_model`, which can belong to another company. Inline
 * config outranks the person's files and holds for the started server alone. Both generations read
 * `agent.title.disable`; in OpenCode 2 a native `agents.title` entry would replace it.
 */
export function withoutSessionTitles(content: string): string {
  const config = Option.getOrUndefined(decodeInlineConfig(content));
  if (!P.isReadonlyObject(config)) return content;
  const withTitle = (agents: unknown, off: object) => {
    const known = P.isReadonlyObject(agents) ? agents : {};
    return { ...known, title: { ...(P.isReadonlyObject(known.title) ? known.title : {}), ...off } };
  };
  return JSON.stringify({
    ...config,
    agent: withTitle(config.agent, { disable: true }),
    ...(P.isReadonlyObject(config.agents) && config.agents.title !== undefined
      ? { agents: withTitle(config.agents, { disabled: true }) }
      : {}),
  });
}
