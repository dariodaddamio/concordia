// An eval helper, not server code: it runs the local Claude Code CLI.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { toJsonSchemaObject } from "@concordia/provider-core/server/textGenerationUtils";
import * as Schema from "effect/Schema";

const Reply = Schema.fromJsonString(
  Schema.Struct({
    is_error: Schema.optional(Schema.Boolean),
    result: Schema.optional(Schema.String),
    structured_output: Schema.optional(Schema.Unknown),
    total_cost_usd: Schema.optional(Schema.Number),
    usage: Schema.optional(
      Schema.Struct({
        input_tokens: Schema.Number,
        output_tokens: Schema.Number,
        cache_creation_input_tokens: Schema.optional(Schema.Number),
        cache_read_input_tokens: Schema.optional(Schema.Number),
      }),
    ),
  }),
);
const decodeReply = Schema.decodeUnknownSync(Reply);
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

export interface Spent {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}
export const spent = new Map<string, Spent>();

const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "handoff-map-eval-"));

const once = (model: string, prompt: string, schema: Schema.Top) =>
  new Promise<string>((resolve, reject) => {
    const child = NodeChildProcess.spawn(
      "claude",
      [
        "-p",
        "--output-format",
        "json",
        "--model",
        model,
        "--effort",
        "low",
        "--system-prompt",
        "You do one writing or reading task and answer in the requested structure.",
        "--tools",
        "",
        "--setting-sources",
        "",
        "--disable-slash-commands",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--json-schema",
        toJson(toJsonSchemaObject(schema)),
      ],
      {
        cwd: folder,
        stdio: ["pipe", "pipe", "pipe"],
        // As the server writes a brief: no prompt is read twice, so none is kept.
        env: {
          ...process.env,
          DISABLE_PROMPT_CACHING: "1",
          CLAUDE_CODE_DISABLE_TERMINAL_TITLE: "1",
        },
      },
    );
    let out = "";
    let error = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    child.stderr.on("data", (chunk) => (error += String(chunk)));
    child.on("error", reject);
    child.on("close", () =>
      out === "" ? reject(new Error(`claude wrote nothing: ${error.slice(0, 300)}`)) : resolve(out),
    );
    child.stdin.end(prompt);
  });

/** One answer in the shape of `schema`, from the local Claude Code login. Tries three times. */
export async function ask<S extends Schema.Top & { readonly DecodingServices: never }>(
  purpose: string,
  model: string,
  prompt: string,
  schema: S,
): Promise<S["Type"]> {
  let failure: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const reply = decodeReply(await once(model, prompt, schema));
      const total = spent.get(purpose) ?? { inputTokens: 0, outputTokens: 0, costUsd: 0 };
      const usage = reply.usage;
      total.inputTokens +=
        (usage?.input_tokens ?? 0) +
        (usage?.cache_creation_input_tokens ?? 0) +
        (usage?.cache_read_input_tokens ?? 0);
      total.outputTokens += usage?.output_tokens ?? 0;
      total.costUsd += reply.total_cost_usd ?? 0;
      spent.set(purpose, total);
      if (reply.is_error) throw new Error(reply.result?.slice(0, 300) ?? "claude failed");
      return Schema.decodeUnknownSync(schema)(reply.structured_output);
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

export async function eachLimited<T>(
  items: ReadonlyArray<T>,
  limit: number,
  run: (item: T) => Promise<void>,
) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: limit }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
    }),
  );
}
