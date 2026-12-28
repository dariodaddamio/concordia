import { createFileRoute } from "@tanstack/react-router";
import { ExtrasSettingsPanel } from "../components/settings/ExtrasSettingsPanel";

export const Route = createFileRoute("/_chat/settings/extras")({ component: ExtrasSettingsPanel });
