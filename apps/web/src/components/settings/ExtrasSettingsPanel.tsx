import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";

import { Button } from "../ui/button";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { SETTINGS_SECTION_LABELS } from "./settingsSearch";

const EXTRAS = [
  {
    to: "/settings/voice",
    description: msg("Speak instead of typing, and have replies read aloud."),
  },
  {
    to: "/settings/browser",
    description: msg("The browser beside your chats: links, profiles, search and recordings."),
  },
  {
    to: "/settings/snap-shot",
    description: msg("Capture a window with a shortcut and give it to an agent."),
  },
  {
    to: "/settings/devices",
    description: msg("Simulators and emulators that you and your agents can use."),
  },
  {
    to: "/settings/scheduled-tasks",
    description: msg("Work that starts by itself at a set time."),
  },
] as const;

export function ExtrasSettingsPanel() {
  const gt = useGT();
  const m = useMessages();
  return (
    <SettingsPageContainer>
      <SettingsSection title={gt`Extras`} hideTitle>
        {EXTRAS.map(({ to, description }) => {
          const title = m(SETTINGS_SECTION_LABELS[to]);
          return (
            <SettingsRow
              key={to}
              title={title}
              description={m(description)}
              control={
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={gt`Open ${{ page: title }}`}
                  render={<Link to={to} />}
                >
                  <T context="verb, opens a page">Open</T>
                </Button>
              }
            />
          );
        })}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
