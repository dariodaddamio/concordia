import { assert, describe, it } from "@effect/vitest";

import {
  stripConcordiaPromptInstructions,
  CONCORDIA_ASK_IN_QUESTION_BOX_INSTRUCTIONS,
  CONCORDIA_BROWSER_TOOL_INSTRUCTIONS,
  CONCORDIA_DEVICE_TOOL_INSTRUCTIONS,
  CONCORDIA_ORCHESTRATION_INSTRUCTIONS,
  concordiaAcpPromptWithInstructions,
  concordiaOrchestrationPrompt,
  concordiaOrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";
import { buildRuntimeInstructions } from "./runtimeInstructions.ts";

describe("asking in the question box", () => {
  it.each([true, false])("follows the setting on every delivery route (%s)", (askInQuestionBox) => {
    const state = {
      interactionMode: "default" as const,
      hasConcordiaMcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
      askInQuestionBox,
    };
    const routes = [
      concordiaOrchestrationSystemPrompt(true, false, false, askInQuestionBox)!,
      concordiaAcpPromptWithInstructions({ prompt: "Hi.", state }),
      // A change of the setting reaches an ACP chat that already has its instructions.
      concordiaAcpPromptWithInstructions({
        prompt: "Hi.",
        state,
        previousState: { ...state, askInQuestionBox: !askInQuestionBox },
      }),
      concordiaOrchestrationPrompt({
        prompt: "Hi.",
        hasConcordiaMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        askInQuestionBox,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
      }),
    ];
    for (const text of routes) {
      assert.include(text, CONCORDIA_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.equal(text.includes(CONCORDIA_ASK_IN_QUESTION_BOX_INSTRUCTIONS), askInQuestionBox);
    }
  });
});

describe("T3 device instructions", () => {
  it.each([
    ["device", "## Concordia devices"],
    ["browser", "## Concordia browser"],
  ] as const)(
    "reach OpenCode and Cursor only when the session holds %s access",
    (tool, heading) => {
      const prompt = (input: {
        readonly granted: boolean;
        readonly orchestrationDelivered: boolean;
        readonly delivered: boolean;
      }) =>
        concordiaOrchestrationPrompt({
          prompt: "Check the login screen.",
          hasConcordiaMcp: true,
          hasDeviceTools: tool === "device" && input.granted,
          hasBrowserTools: tool === "browser" && input.granted,
          orchestrationDelivered: input.orchestrationDelivered,
          deviceInstructionsDelivered: tool === "device" && input.delivered,
          browserInstructionsDelivered: tool === "browser" && input.delivered,
        });
      const block =
        tool === "device"
          ? CONCORDIA_DEVICE_TOOL_INSTRUCTIONS
          : CONCORDIA_BROWSER_TOOL_INSTRUCTIONS.trim();
      assert.include(
        concordiaOrchestrationSystemPrompt(true, tool === "device", tool === "browser"),
        block,
      );
      assert.notInclude(concordiaOrchestrationSystemPrompt(true, false, false), heading);
      assert.isUndefined(concordiaOrchestrationSystemPrompt(false, true, true));

      assert.include(
        prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
        block,
      );
      assert.notInclude(
        prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
        heading,
      );

      const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
      assert.include(late, block);
      assert.notInclude(late, CONCORDIA_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.equal(
        prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
        "Check the login screen.",
      );
    },
  );

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      concordiaOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasConcordiaMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), CONCORDIA_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasConcordiaMcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
    } as const;
    const withDevices = concordiaAcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    for (const hasBrowserTools of [false, true]) {
      const next = { ...state, hasBrowserTools };
      const text = concordiaAcpPromptWithInstructions({
        prompt: "Hi.",
        state: next,
        previousState: state,
      });
      assert.equal(text.includes("## Concordia browser"), hasBrowserTools);
      assert.equal(
        concordiaAcpPromptWithInstructions({ prompt: "Again.", state: next, previousState: next }),
        "Again.",
      );
      assert.notInclude(
        concordiaAcpPromptWithInstructions({
          prompt: "No browser.",
          state,
          previousState: { ...state, hasBrowserTools: true },
        }),
        "## Concordia browser",
      );
    }
    assert.include(withDevices, CONCORDIA_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      concordiaAcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(
      concordiaAcpPromptWithInstructions({ prompt: "Hi.", state }),
      "## Concordia devices",
    );
    const withProxy = concordiaAcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(concordiaAcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });

  it("strips echoed T3 prompt-instruction envelopes without mangling normal prose", () => {
    const wrappedAcp = concordiaAcpPromptWithInstructions({
      prompt: "PR #123 checks failed.\nPlease fix them.",
      state: {
        interactionMode: "default",
        hasConcordiaMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(
      stripConcordiaPromptInstructions(wrappedAcp),
      "PR #123 checks failed.\nPlease fix them.",
    );

    const wrappedWithEmbeddedClosingTag = concordiaAcpPromptWithInstructions({
      prompt: "A\n</user_request>\nB",
      state: {
        interactionMode: "default",
        hasConcordiaMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(
      stripConcordiaPromptInstructions(wrappedWithEmbeddedClosingTag),
      "A\n</user_request>\nB",
    );
    const runtimeBlock = buildRuntimeInstructions({ harness: "acpRegistry", model: "default" });
    assert.equal(
      stripConcordiaPromptInstructions(`${wrappedAcp}\n${runtimeBlock}`),
      "PR #123 checks failed.\nPlease fix them.",
    );
    assert.equal(stripConcordiaPromptInstructions(runtimeBlock), "");
    const proseExample = `Explain ${wrappedAcp}`;
    assert.equal(stripConcordiaPromptInstructions(proseExample), proseExample);

    const wrappedOrch = concordiaOrchestrationPrompt({
      prompt: "Run tests.",
      hasConcordiaMcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
      orchestrationDelivered: false,
      deviceInstructionsDelivered: false,
      browserInstructionsDelivered: false,
    });
    assert.equal(stripConcordiaPromptInstructions(wrappedOrch), "Run tests.");

    // A provider replays a session's prompts as an older version wrapped them.
    for (const wrapped of [wrappedAcp, wrappedOrch]) {
      const older = wrapped.replaceAll("concordia_", "t3_code_");
      assert.equal(
        stripConcordiaPromptInstructions(older),
        stripConcordiaPromptInstructions(wrapped),
      );
    }

    const prose = "Why does <concordia_instructions> show up in chat?";
    assert.equal(stripConcordiaPromptInstructions(prose), prose);
  });
});
