import { createFileRoute } from "@tanstack/react-router";
import { StartSettingsPanel } from "../components/settings/StartSettingsPanel";

export const Route = createFileRoute("/_chat/settings/start")({ component: StartSettingsPanel });
