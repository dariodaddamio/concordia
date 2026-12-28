import { createFileRoute } from "@tanstack/react-router";
import { AlertsSettingsPanel } from "../components/settings/AlertsSettingsPanel";

export const Route = createFileRoute("/_chat/settings/alerts")({ component: AlertsSettingsPanel });
