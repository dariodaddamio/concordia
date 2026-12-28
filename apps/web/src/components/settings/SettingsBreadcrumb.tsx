import { Link } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";

import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { SETTINGS_DETAIL_PAGE_PARENTS, SETTINGS_SECTION_LABELS } from "./settingsSearch";

const SETTINGS_LABEL = msg("Settings");

const SETTINGS_BREADCRUMB_LABELS: Readonly<Record<string, string>> = {
  ...SETTINGS_SECTION_LABELS,
  "/settings/open-source-licenses": msg("Open source licenses"),
};

export function SettingsBreadcrumb({ pathname }: { pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const normalizedPathname = pathname.replace(/\/+$/, "");
  const sectionLabel = SETTINGS_BREADCRUMB_LABELS[normalizedPathname];
  const parent = SETTINGS_DETAIL_PAGE_PARENTS[normalizedPathname];

  return (
    <WorkspaceBreadcrumb ariaLabel={gt`Settings breadcrumb`}>
      {sectionLabel ? (
        <>
          <WorkspaceBreadcrumbItem className="max-sm:hidden">
            {m(SETTINGS_LABEL)}
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator className="max-sm:hidden" />
        </>
      ) : null}
      {parent ? (
        <>
          <WorkspaceBreadcrumbItem>
            <Link
              to={parent}
              replace
              className="rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {m(SETTINGS_SECTION_LABELS[parent])}
            </Link>
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
        </>
      ) : null}
      <WorkspaceBreadcrumbItem current className="truncate">
        {m(sectionLabel ?? SETTINGS_LABEL)}
      </WorkspaceBreadcrumbItem>
    </WorkspaceBreadcrumb>
  );
}
