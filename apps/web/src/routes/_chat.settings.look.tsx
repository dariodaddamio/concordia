import { createFileRoute } from "@tanstack/react-router";
import { LookSettingsPanel } from "../components/settings/LookSettingsPanel";

export const Route = createFileRoute("/_chat/settings/look")({ component: LookSettingsPanel });
