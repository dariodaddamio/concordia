import { createFileRoute } from "@tanstack/react-router";
import { ComputersSettingsPanel } from "../components/settings/ConnectionsSettings";

export const Route = createFileRoute("/_chat/settings/computers")({
  component: ComputersSettingsPanel,
});
