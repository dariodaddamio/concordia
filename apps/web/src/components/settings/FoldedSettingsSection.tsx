import { SettingsGroup } from "./SettingsGroup";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { useSettingsSearchTarget, useSettingsSearchTargetId } from "./settingsLayout";

const NO_TARGET_IDS: ReadonlyArray<string> = [];

export function FoldedSettingsSection({
  id,
  title,
  summary,
  control,
  headerPlacement = "inside",
  content = "rows",
  targetIds = NO_TARGET_IDS,
  collapsedContent,
  children,
}: {
  readonly id: string;
  readonly title: ReactNode;
  readonly summary?: ReactNode;
  readonly control?: ReactNode;
  /** `row` is one row among others in a group, with the summary below its title. */
  readonly headerPlacement?: "inside" | "outside" | "row";
  /** `sections` have headings and groups of their own, so they open below the header's group. */
  readonly content?: "rows" | "sections";
  /** Search targets inside, besides the fold's own id. */
  readonly targetIds?: ReadonlyArray<string>;
  /** Shown under the header only while folded. */
  readonly collapsedContent?: ReactNode;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const searchTargetId = useSettingsSearchTargetId();
  const targetRef = useSettingsSearchTarget<HTMLElement>(id);
  // A search jump lands inside the fold, so open it before the scroll runs.
  const [seenSearchTargetId, setSeenSearchTargetId] = useState<string | null>(null);
  if (seenSearchTargetId !== searchTargetId) {
    setSeenSearchTargetId(searchTargetId);
    if (
      searchTargetId !== null &&
      (searchTargetId === id || targetIds.includes(searchTargetId)) &&
      !open
    )
      setOpen(true);
  }

  if (headerPlacement === "outside") {
    return (
      <section id={id} ref={targetRef} tabIndex={-1} className="outline-none">
        <Collapsible open={open} onOpenChange={setOpen}>
          <div className="space-y-2.5">
            <div
              data-settings-scroll-target
              className="flex min-h-7 items-start justify-between gap-4 px-3 sm:px-4"
            >
              <h2>
                <CollapsibleTrigger className="flex min-h-7 items-center gap-2 rounded-md text-sm font-normal text-foreground/70 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  {title}
                  <ChevronRightIcon
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                      open && "rotate-90",
                    )}
                  />
                </CollapsibleTrigger>
              </h2>
              {control}
            </div>
            <CollapsiblePanel>
              <SettingsGroup>{children}</SettingsGroup>
            </CollapsiblePanel>
          </div>
        </Collapsible>
      </section>
    );
  }

  const chevron = (
    <ChevronRightIcon
      aria-hidden
      className={cn(
        "size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
        open ? "rotate-90" : "rtl:-scale-x-100",
      )}
    />
  );

  if (headerPlacement === "row") {
    return (
      <section id={id} ref={targetRef} tabIndex={-1} className="outline-none">
        <Collapsible open={open} onOpenChange={setOpen}>
          <div className="flex flex-wrap items-center gap-x-4 px-3 sm:px-4">
            <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-4 rounded-md py-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
              <span className="min-w-0 flex-1 space-y-1">
                <span className="block min-h-5 text-sm font-medium">{title}</span>
                {summary ? (
                  <span className="block max-w-2xl text-pretty text-xs leading-normal text-muted-foreground">
                    {summary}
                  </span>
                ) : null}
              </span>
              {chevron}
            </CollapsibleTrigger>
            {control ? <div className="flex max-w-full items-center py-1.5">{control}</div> : null}
          </div>
          <CollapsiblePanel>
            {/* The line beside the rows shows that they belong to the row above. */}
            <div className="ms-3 mb-3 border-s-2 border-border/60 *:not-first:border-t *:not-first:border-border/50 sm:ms-4 [&>[data-slot=settings-row]]:rounded-none">
              {children}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      </section>
    );
  }

  const header = (
    /* Controls drop below the title once it and 2.5rem of summary no longer fit beside them. */
    <div className="flex flex-wrap items-center gap-x-4 px-3 sm:px-4">
      <CollapsibleTrigger className="flex min-h-11 min-w-0 flex-1 basis-auto items-center gap-2 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring rounded-md">
        {chevron}
        <span className="min-w-0 text-sm font-medium">{title}</span>
        {summary ? (
          <span className="min-w-10 grow truncate text-xs text-muted-foreground contain-inline-size">
            {summary}
          </span>
        ) : null}
      </CollapsibleTrigger>
      {control ? (
        <div className="ms-auto flex max-w-full items-center py-1.5">{control}</div>
      ) : null}
    </div>
  );

  if (content === "sections") {
    return (
      <section id={id} ref={targetRef} tabIndex={-1} className="outline-none">
        <Collapsible open={open} onOpenChange={setOpen}>
          <SettingsGroup divided={false} data-settings-scroll-target>
            {header}
          </SettingsGroup>
          <CollapsiblePanel>
            <div className="flex flex-col gap-8 py-6">{children}</div>
          </CollapsiblePanel>
        </Collapsible>
      </section>
    );
  }

  return (
    <section id={id} ref={targetRef} tabIndex={-1} className="outline-none">
      <Collapsible open={open} onOpenChange={setOpen} render={<SettingsGroup divided={false} />}>
        {header}
        {!open && collapsedContent ? (
          <div className="border-t border-border/50 empty:hidden">{collapsedContent}</div>
        ) : null}
        <CollapsiblePanel>
          <div className="border-t border-border/50 *:not-first:border-t *:not-first:border-border/50">
            {children}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}
