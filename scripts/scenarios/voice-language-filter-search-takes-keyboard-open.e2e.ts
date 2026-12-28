import type { EnvironmentSpeechModel, EnvironmentSpeechStatus } from "@concordia/contracts";
import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "Voice language filter search takes typing after a keyboard open",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    await concordia.project("demo");
    const model = {
      id: "scenario-speech",
      name: "Scenario speech model",
      description: "",
      size: 1_048_576,
      languages: ["en", "fr", "de"],
      accuracy: 1,
      speed: 1,
      recommended: true,
      supportsStreaming: false,
      supportsLanguageDetection: false,
      supportsTranslation: false,
      active: false,
      state: "downloadable",
    } satisfies EnvironmentSpeechModel;
    const status = {
      supported: true,
      state: "missing-model",
      modelId: model.id,
      model: model.name,
      size: model.size,
      supportsStreaming: false,
      supportsTranslation: false,
      acceleration: "cpu",
      benchmarkTier: "cpu",
      modelUnloadTimeout: "never",
      gpuDevices: [],
    } satisfies EnvironmentSpeechStatus;
    await browser.route(/\/api\/voice\/status$/, (route) => route.fulfill({ json: status }));
    await browser.route(/\/api\/voice\/models(?:\?|$)/, (route) =>
      route.fulfill({ json: { models: [model] } }),
    );

    await concordia.open("/settings/voice");
    await screen.getByRole("combobox", "Transcribe with").tap();
    await screen.getByRole("option").nth(1).tap();
    // The first one is the settings menu's.
    await screen.getByRole("button", "Advanced", { exact: true }).last().tap();
    await screen.getByRole("button", /^Filter by language/).focus();
    await browser.keyboard.press("Enter");
    const search = browser.locator('[placeholder="Search languages"]');
    await search.waitFor();
    await browser.keyboard.type("fr");
    await app.screenshot("typed-after-keyboard-open");
    await expect(search).toHaveValue("fr");
  },
);
