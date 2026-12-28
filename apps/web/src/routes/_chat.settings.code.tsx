import { createFileRoute } from "@tanstack/react-router";
import { CodeSettingsPanel } from "../components/settings/CodeSettingsPanel";

export const Route = createFileRoute("/_chat/settings/code")({ component: CodeSettingsPanel });
