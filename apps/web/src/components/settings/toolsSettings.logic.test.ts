import {
  suggestMcpServerName,
  type AgentMcpServer,
  type McpServerConfig,
} from "@concordia/contracts";
import { describe, expect, it } from "vite-plus/test";

import { isAgentMcpServerInConcordia } from "./toolsSettings.logic";

const transport = { type: "http", url: "https://tracker.example/mcp", headers: [] } as const;
const agentServer = (name: string): AgentMcpServer => ({
  name,
  transport,
  valuesToEnter: [],
  dropped: [],
  sources: [],
});
const saved: McpServerConfig = { enabled: true, transport };

describe("isAgentMcpServerInConcordia", () => {
  it("recognizes the numbered name an import picks for a long or reserved name", () => {
    for (const [name, taken] of [
      ["a".repeat(60), new Set(["a".repeat(48)])],
      ["concordia", new Set(["concordia-2"])],
    ] as const) {
      const server = agentServer(name);
      const imported = suggestMcpServerName(name, taken);
      expect(isAgentMcpServerInConcordia(server, { [imported]: saved })).toBe(true);
      expect(
        isAgentMcpServerInConcordia(server, {
          [imported]: { ...saved, transport: { ...transport, url: "https://other.example/mcp" } },
        }),
      ).toBe(false);
    }
  });
});
