import { BesideChatShow, OrchestratorMcpFailure, ShowBesideChatInput } from "@concordia/contracts";
import { BESIDE_CHAT_OUTPUT_KEY, SHOW_BESIDE_CHAT_TOOL_NAME } from "@concordia/shared/besideChat";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as BesideChat from "../../../besideChat/BesideChat.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// This affects only the caller's thread, not its workspace, so read-only sandboxes and plan mode may use it.
const ShowBesideChatTool = Tool.make(SHOW_BESIDE_CHAT_TOOL_NAME, {
  description:
    "Show the user something in a tab beside this chat: a page, pictures or GIFs, a video, a Mermaid diagram, a note, or a web address such as a dev server. Use it instead of drawing in text or giving a file path. Things to compare go in one call, as items of one tab: give pictures that belong together, such as before and after, the same `group`, and never join them into one wide picture. The tab is narrow and tall, about 600 by 800 pixels, so make pictures and pages readable at that width. To change a mockup, call again with the same `id`, so tabs don't pile up. Before a question about it, show it first, then pass its `id` as `about` to ask_question. Don't describe what the user can already see.",
  parameters: ShowBesideChatInput,
  success: Schema.Struct({
    [BESIDE_CHAT_OUTPUT_KEY]: BesideChatShow,
    message: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BesideChat.BesideChat,
  ],
})
  .annotate(Tool.Title, "Show beside the chat")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const BesideChatToolkit = Toolkit.make(ShowBesideChatTool);
