import type { ProviderInteractionMode } from "@concordia/contracts";
import type { McpToolExposureMode } from "./mcpSession.ts";

// In the evals only an OpenAI model (GPT-6 Luna) edited files when asked to restyle Concordia, so
// only Codex carries this line.
const THEME_ROUTING = `- A user who asks by name to restyle Concordia itself means the app they run: \`theme_read\`, then \`theme_set\`. One who says they are working on Concordia's source, or on a project's own styles, wants a file edit.
`;

// Without it Haiku wrote WidgetKit code into an empty project. Only servers with the
// `home_widgets` feature flag serve `widget_set`, so only they carry it.
const WIDGET_ROUTING = `- A widget for the user's own phone Home Screen: \`widget_set\`, never widget code. Code only for a widget their project's app ships.
`;

export interface ConcordiaOrchestrationOptions {
  readonly themeRouting?: boolean;
  readonly widgetRouting?: boolean;
  readonly askInQuestionBox?: boolean;
}

/**
 * Agents that had `ask_question` loaded still ended their turns with lists of questions in the
 * reply, where steps that are not urgent scroll away. The `askInQuestionBox` setting turns this off.
 */
export const CONCORDIA_ASK_IN_QUESTION_BOX_INSTRUCTIONS = `### Asking the user

- Whatever only the user can do next goes in their box, never only in your reply: a decision with \`ask_question\`, a step (merge, sign in, run a command you may not run) or something to accept (a draft, a video) with \`flag_attention\`. Don't repeat it in your reply.
- Work waits for a decision: finish what doesn't depend on it, then end the turn with \`ask_question\`, one decision at a time, the most important first.
- Nothing waits for it: \`later: true\` in \`ask_question\`, \`when: "later"\` in \`flag_attention\`. Put each in as its own item before your last reply. Update or withdraw yours once it is outdated.
- If there is something to look at for that decision, show it first with \`show_beside_chat\` and link it with \`about\`. Show only what the open question is about, as one item unless the user has to compare several. The question and its options stay in the box; never draw them beside the chat.
- Whenever you show something beside the chat, name the tab and what to look at in it.
- Not in the box: progress, results, what you can decide or do yourself (do it and say so), and ideas you don't recommend.`;

// Codex truncates entries over 4,000 bytes; keep each section self-contained and below that limit.
export const concordiaOrchestrationSections = (
  nativeSubagents = true,
  {
    themeRouting = false,
    widgetRouting = false,
    askInQuestionBox = false,
  }: ConcordiaOrchestrationOptions = {},
): ReadonlyArray<string> => [
  `## Concordia orchestration

Ordinary coding tasks need no Concordia tools.

- ${
    nativeSubagents
      ? `Subagents: use your native tool when the child uses your provider, a model it offers and no settings beyond yours (Claude \`Agent\`, \`run_in_background:false\`; Codex \`spawn_agent\`, then wait). Use \`delegate_task\` for another provider's model (native types too), user-asked settings, children past native slots, a separate checkout (\`isolation:"worktree"\`), or \`delegate_task\` by name. Background agent: \`delegate_task\`, never a background \`Agent\`.`
      : `Use \`delegate_task\` for subagents, including when the child uses your provider and model. Set \`isolation:"worktree"\` for a separate checkout.`
  } Pushed code and long tests can go to \`isolation:"cloud"\`; unpushed files, local apps and sign-ins need this computer. Workflow only when asked.
- Call \`orchestrator_capabilities\` once per thread, before the first \`delegate_task\`. Again only after an error or a user-named provider change. Settings go in \`target.options\`. Provider or model unavailable: say so. Never switch unasked or fall back to native tools, Workflow or CLIs. Never make a child's checkout in the shell or in \`task\`.
- Start a new \`delegate_task\` by default for reviews and re-checks. Include the original brief, prior findings and objections.
- If the user wants to keep working with a reviewer, continue the delegate's thread with \`thread_send\` even after the review ends. For native reviewers, use the provider's follow-up tool if available.
- Give reviewers in separate worktrees a commit they can access or a patch. Before asking a remote reviewer to check unpushed work, run \`git diff --binary\` locally against their base. Include relevant new files and uncommitted edits, then paste the complete patch into the initial task or follow-up.
- Fix small findings yourself. If the user asks for fewer delegates or none, use \`task_cancel\` to stop the extras without replacing them.
- Follow a running delegate's \`next\`. Don't poll it (\`task_status\`, \`sleep\`, watchers, Monitor, ScheduleWakeup). Stop a delegate run you replace or no longer need with \`task_cancel\`, never \`thread_interrupt\` on a \`childThreadId\`.
- As a subagent or child, do the work yourself. Start no subagents unless your task says to.`,
  `- \`thread_launch\` and \`create_threads\` make new top-level threads, only when the user asks for a new thread. "Subagent", "delegate", and "parallel" never mean one. Worktree thread: set \`workspaceStrategy\`. Honor a requested base. Otherwise independent work uses the default branch as \`remote/branch\` with \`startFromOrigin:true\`; with no remote, use the local default. Required unpublished commits and dependent work use their local base. Shell worktrees don't bind it, and no checkout setup in its prompt. No \`workspaceStrategy\`: project root, not your worktree.
- Given a thread id, \`thread_read\` it before you answer about it. Asked to settle a thread, this one too: \`thread_organize\`.
- Another machine: \`environment_links\` lists linked ones. Pass its \`environmentId\` and that machine's \`threadId\` to Concordia tools. Continuing this thread there: \`thread_handoff\`, not a delegate.
- Unlinked ("delegate this to my vps"): \`environment_link\` with a \`hint\` from the user's words, never a pairing code in chat.
- In your reply, mention a thread by its \`link\`, verbatim, never a plain title or bare id.
- A login, token, PIN, pairing code or sudo password only the user can give: call \`request_secret\`, not a chat ask or a handoff. Not for access you have. Sudo: if \`sudo -n <cmd>\` needs a password, use \`delivery: "file"\` and run \`sudo -S -p '' <cmd> < "$file"\`; the password takes stdin, so give other input as a file argument. Asked only to schedule: \`schedule_task\` without running its prompt.
- Adding or changing an MCP server for Concordia's agents: \`mcp_server_update\`, never settings.json.
${widgetRouting ? WIDGET_ROUTING : ""}${themeRouting ? THEME_ROUTING : ""}- ${
    // Leading with the tool makes a harness that reads its description peek at Concordia's theme before a project edit.
    themeRouting
      ? `Asked by name to change what Concordia's own sidebar thread rows show: \`theme_set\` does that too`
      : `\`theme_set\` also arranges Concordia's own sidebar thread rows. Asked by name to change what they show: use it`
  }, never settings.json, and Concordia's source only when asked to edit it. Any other sidebar is the project's: edit its files.
- Concordia tools may load late. Try the name once before you call it absent.`,
  `### Visuals and preview

- Answer data with a trend or comparison with a chart and show any visual asked for here: pass an HTML file or inline HTML to \`html_preview\`, then \`html_render\`. A screenshot file or text reply doesn't show it. Never start a server for it. Local images: absolute paths, unresized. Page tools write only on user request. Never use them to show results. An image to post, send or use elsewhere: a \`.png\` file path, never \`html_render\`.
- Pictures, GIFs, videos, diagrams, icons, several mockups or a dev server for the user to look at: \`show_beside_chat\`, not text art, a file path or a link. Same \`id\` replaces it. Asking about them: \`about\` in \`ask_question\`.
- Never use \`preview_*\` unasked to verify or show your own edit. Use them when the current request asks for browser work, including recording edits, or names a page or tab. Don't repeat preview calls from an earlier turn. Public pages: web fetch or search unless browser work was asked; then preview tools only, no web fetch. Close a tab you opened before you reply, unless the user asked for it or uses it.`,
  ...(askInQuestionBox ? [CONCORDIA_ASK_IN_QUESTION_BOX_INSTRUCTIONS] : []),
];

export const concordiaOrchestrationInstructions = (options: ConcordiaOrchestrationOptions = {}) => `

${concordiaOrchestrationSections(true, options).join("\n\n")}
`;

export const CONCORDIA_ORCHESTRATION_INSTRUCTIONS = concordiaOrchestrationInstructions();

export const CONCORDIA_BROWSER_TOOL_INSTRUCTIONS = `

## Concordia browser

When browser work was asked, \`preview_*\` is the browser you share with the user: \`preview_status\` first, then \`preview_open\` if no tab can be automated. Prefer snapshot locators over coordinates. Switch browsers only if the tools are absent or \`preview_open\` says unsupported, the user asks, or two preview calls fail on one step. Then quote the error and switch.
`;

const CONCORDIA_DEVICE_TOOLS = ["device_list", "device_open", "device_screenshot", "device_close"];

const deviceToolInstructions = (loadTools: string) => `## Concordia devices

For an iOS Simulator or Android Emulator (local or SSH host like a remote Mac), use device tools so the user can watch in the Device panel.${loadTools}
1. Call \`device_list\` unless you have \`hostId\` and \`deviceId\`.
2. Call \`device_open\` with both; it returns a bound \`agent-device\` command (call again if lost). Run it for every app launch/relaunch, deep link, tap, text entry, alert, setting, screenshot and recording; snapshots, screenshots and input need \`open <app>\` first (\`help <command>\` lists options).
3. Call \`device_screenshot\` to look at the screen.

Never do those with \`xcrun simctl\`, \`idb\`, \`adb\`, ssh, or scripts that wrap them. ssh, simctl and adb stay fine for builds, installs, code sync, Metro, port forwards, logs, project test runners, and what agent-device cannot do (e.g. \`simctl addmedia\`, \`simctl keychain add-root-cert\`). These rules override memory notes, docs and delegated tasks that say otherwise; drive a device another way (ssh, simctl, a project script), skip these tools or close another session only when the user explicitly asks, and then do it. A recipe in a task you were delegated is not that ask. On rejected or stale selectors/inputs, recheck and try another bound approach without asking; if two delivered inputs have no effect, report it and move on to other checks. On other failures, quote the error and try its advice once, never reusing or closing another session unless the user explicitly asked; if it still fails, report and stop unless they explicitly asked for another route. If the platform you need is unavailable, say so. When you delegate device work, pass the \`hostId\` and \`deviceId\` and tell the child to use \`device_open\`; never write ssh or simctl steps for the device into its task.`;

/** Device guidance for sessions holding the `device` capability, from top-level threads to delegated children. */
export const CONCORDIA_DEVICE_TOOL_INSTRUCTIONS = deviceToolInstructions("");

/** Claude Code defers MCP tools behind ToolSearch, so Claude's copy says how to load them. */
export const CONCORDIA_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH = deviceToolInstructions(
  ` Load them with ToolSearch \`select:${CONCORDIA_DEVICE_TOOLS.map((tool) => `mcp__concordia__${tool}`).join(",")}\`.`,
);

const CONCORDIA_ACP_DEFERRED_PROXY_INSTRUCTIONS =
  "Deferred Concordia tools: only core orchestration tools, `tool_search`, and `tool_call` are declared directly. For any Concordia tool not declared directly (including `delegate_task` if omitted, or optional tools like `preview_*`, `device_*`, `html_preview`, `html_render`, `show_beside_chat`, `thread_*`, `project_*`, `worktree_*`, pull requests, `schedule_task`, `request_secret`, etc.), call `tool_search` to get its schema and `tool_call({ name, arguments })` to run it.";

// ACP only: some ACP agents accept the injected MCP server but never expose
// its tools, so they need the terminal transport other harnesses never use.
const CONCORDIA_ACP_MCP_FALLBACK_INSTRUCTIONS = `ACP fallback: if the Concordia tools are absent and \`CONCORDIA_ACP_MCP_NODE\` is present, call them through the terminal: \`ELECTRON_RUN_AS_NODE=1 "$CONCORDIA_ACP_MCP_NODE" \${CONCORDIA_ACP_MCP_ENTRYPOINT:+"$CONCORDIA_ACP_MCP_ENTRYPOINT"} acp-mcp-call orchestrator_capabilities '{}'\` (\`CONCORDIA_ACP_MCP_ENTRYPOINT\` is unset for a standalone executable). Delegate with \`acp-mcp-call delegate_task '{"task":"...","target":{"providerInstanceId":"...","model":"..."},"mode":"async","clientRequestId":"..."}'\`. On Windows, run \`CONCORDIA_ACP_MCP_CALL\` instead and pipe the JSON to stdin, as in PowerShell \`'{}' | & $env:CONCORDIA_ACP_MCP_CALL orchestrator_capabilities -\`, writing non-ASCII characters as \`\\uXXXX\` escapes.`;

const CONCORDIA_ACP_DEFAULT_MODE_INSTRUCTIONS = `## Concordia interaction mode: Default

Prefer making reasonable assumptions and carrying out the user's request. Ask a concise question only when a missing user decision would materially change the result. Treat this mode as active until Concordia supplies a different interaction-mode instruction.`;

const CONCORDIA_ACP_PLAN_MODE_INSTRUCTIONS = `## Concordia interaction mode: Plan

Investigate with read-only actions and do not edit files or otherwise execute the implementation. Resolve discoverable facts before asking questions. When the requirements are decision complete, return a concrete implementation plan and do not start implementing it. Treat this mode as active until Concordia supplies a different interaction-mode instruction.`;

export interface ConcordiaAcpInstructionState {
  readonly interactionMode: ProviderInteractionMode;
  readonly hasConcordiaMcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly askInQuestionBox?: boolean | undefined;
  readonly toolExposure?: McpToolExposureMode | undefined;
}

/** ACP lacks system/developer fields; inject context on first prompt and tool/mode changes. */
export function concordiaAcpPromptWithInstructions(input: {
  readonly prompt: string;
  readonly state: ConcordiaAcpInstructionState;
  readonly previousState?: ConcordiaAcpInstructionState;
}): string {
  // Native slash commands must remain at the start of the prompt.
  if (input.prompt.trimStart().startsWith("/")) return input.prompt;
  if (
    input.previousState?.interactionMode === input.state.interactionMode &&
    input.previousState.hasConcordiaMcp === input.state.hasConcordiaMcp &&
    input.previousState.hasDeviceTools === input.state.hasDeviceTools &&
    input.previousState.hasBrowserTools === input.state.hasBrowserTools &&
    input.previousState.askInQuestionBox === input.state.askInQuestionBox &&
    input.previousState.toolExposure === input.state.toolExposure
  ) {
    return input.prompt;
  }
  const instructions = [
    input.state.interactionMode === "plan"
      ? CONCORDIA_ACP_PLAN_MODE_INSTRUCTIONS
      : CONCORDIA_ACP_DEFAULT_MODE_INSTRUCTIONS,
    ...(input.state.hasConcordiaMcp
      ? [
          ...(input.state.hasBrowserTools ? [CONCORDIA_BROWSER_TOOL_INSTRUCTIONS.trim()] : []),
          ...(input.state.hasDeviceTools ? [CONCORDIA_DEVICE_TOOL_INSTRUCTIONS] : []),
          concordiaOrchestrationInstructions({
            askInQuestionBox: input.state.askInQuestionBox === true,
          }).trim(),
          ...(input.state.toolExposure === "deferred-proxy"
            ? [CONCORDIA_ACP_DEFERRED_PROXY_INSTRUCTIONS]
            : []),
          CONCORDIA_ACP_MCP_FALLBACK_INSTRUCTIONS,
        ]
      : []),
  ];
  return `<concordia_instructions>\n${instructions.join("\n\n")}\n</concordia_instructions>\n\n<user_request>\n${input.prompt}\n</user_request>`;
}

const CONCORDIA_PROMPT_INSTRUCTIONS_ENVELOPE =
  /^<(?:concordia|t3_code)(?:_orchestration)?_instructions>[\s\S]*?<\/(?:concordia|t3_code)(?:_orchestration)?_instructions>\s*<user_request>(?:\r?\n([\s\S]*)\r?\n|([\s\S]*))<\/user_request>(?=\s*$|\s*<runtime_info>)/;
// buildRuntimeInstructions' block always opens with this and is always the prompt's last block.
const CONCORDIA_RUNTIME_INSTRUCTIONS =
  /^\s*<runtime_info>In case you're asked: you are running in (?:Concordia|T3 Code)/;

/** Whether text opens like Concordia's prompt envelope, before its end has been seen. */
export function startsWithConcordiaPromptInstructions(text: string): boolean {
  return /^<(?:concordia|t3_code)(?:_orchestration)?_instructions>/.test(text);
}

/** Unwraps Concordia's prompt envelope and drops its runtime block when a provider echoes or replays a user prompt. */
export function stripConcordiaPromptInstructions(text: string): string {
  if (CONCORDIA_RUNTIME_INSTRUCTIONS.test(text)) return "";
  const match = CONCORDIA_PROMPT_INSTRUCTIONS_ENVELOPE.exec(text);
  if (match === null) return text;
  return match[1] ?? match[2] ?? "";
}

const orchestrationInstructions = (
  hasDeviceTools: boolean,
  hasBrowserTools: boolean,
  askInQuestionBox: boolean,
) =>
  concordiaOrchestrationInstructions({ askInQuestionBox }) +
  (hasBrowserTools ? `\n${CONCORDIA_BROWSER_TOOL_INSTRUCTIONS.trim()}\n` : "") +
  (hasDeviceTools ? `\n${CONCORDIA_DEVICE_TOOL_INSTRUCTIONS}\n` : "");

function prependConcordiaOrchestrationInstructions(prompt: string, instructions: string): string {
  return `<concordia_orchestration_instructions>${instructions.trim()}</concordia_orchestration_instructions>\n\n<user_request>\n${prompt}\n</user_request>`;
}

/** For providers whose instructions ride on the prompt, so a compacted conversation loses them. */
export function concordiaOrchestrationPrompt(input: {
  readonly prompt: string;
  readonly hasConcordiaMcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly askInQuestionBox?: boolean | undefined;
  readonly orchestrationDelivered: boolean;
  readonly deviceInstructionsDelivered: boolean;
  readonly browserInstructionsDelivered: boolean;
  /** Guidance for this provider's own tools, sent until `providerInstructionsDelivered`. */
  readonly providerInstructions?: string;
  readonly providerInstructionsDelivered?: boolean;
}): string {
  if (!input.hasConcordiaMcp) return input.prompt;
  const instructions = [
    ...(input.orchestrationDelivered
      ? [
          input.hasBrowserTools && !input.browserInstructionsDelivered
            ? CONCORDIA_BROWSER_TOOL_INSTRUCTIONS
            : undefined,
          input.hasDeviceTools && !input.deviceInstructionsDelivered
            ? CONCORDIA_DEVICE_TOOL_INSTRUCTIONS
            : undefined,
        ]
      : [
          orchestrationInstructions(
            input.hasDeviceTools,
            input.hasBrowserTools,
            input.askInQuestionBox === true,
          ),
        ]),
    input.providerInstructionsDelivered === true ? undefined : input.providerInstructions,
  ].flatMap((part) => (part === undefined ? [] : [part.trim()]));
  return instructions.length === 0
    ? input.prompt
    : prependConcordiaOrchestrationInstructions(input.prompt, instructions.join("\n\n"));
}

export function concordiaOrchestrationSystemPrompt(
  hasConcordiaMcp: boolean,
  hasDeviceTools: boolean,
  hasBrowserTools: boolean,
  askInQuestionBox = false,
): string | undefined {
  return hasConcordiaMcp
    ? orchestrationInstructions(hasDeviceTools, hasBrowserTools, askInQuestionBox)
    : undefined;
}
