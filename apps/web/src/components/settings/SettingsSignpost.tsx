import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";

/** Leads to a setting from the page where people look for it first. It changes nothing itself. */
export function SettingsSignpost({
  title,
  description,
  to,
  hash,
}: {
  readonly title: string;
  readonly description: string;
  readonly to: "/settings/alerts" | "/settings/chats" | "/settings/voice";
  readonly hash?: string;
}) {
  const gt = useGT();
  return (
    <SettingsRow
      title={title}
      description={description}
      control={
        <Button
          size="sm"
          variant="outline"
          aria-label={gt`Open ${{ page: title }}`}
          render={<Link to={to} {...(hash === undefined ? {} : { hash })} />}
        >
          <T context="verb, opens a page">Open</T>
        </Button>
      }
    />
  );
}
