import { createFileRoute } from "@tanstack/react-router";

import { CloudAgentsPage, type CloudAgentsSearch } from "../components/cloudAgents/CloudAgentsPage";

export const Route = createFileRoute("/_chat/cloud-agents")({
  validateSearch: (search: Record<string, unknown>): CloudAgentsSearch => ({
    ...(typeof search.agent === "string" ? { agent: search.agent } : {}),
    ...(search.view === "archived" ? { view: "archived" as const } : {}),
  }),
  component: CloudAgentsPage,
});
