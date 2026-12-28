import { createFileRoute } from "@tanstack/react-router";
import { ChatsSettingsPanel } from "../components/settings/ChatsSettingsPanel";

export const Route = createFileRoute("/_chat/settings/chats")({ component: ChatsSettingsPanel });
