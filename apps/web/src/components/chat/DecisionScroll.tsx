import { useEffect, useRef, useState, type ReactNode } from "react";
import { part, plural, useGT, useLocale } from "gt-react";
import { ChevronDownIcon } from "lucide-react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

export function DecisionScroll({
  children,
  className,
  kind,
  label,
  unbounded = false,
  onCutChange,
}: {
  readonly children: ReactNode;
  readonly className?: string;
  /** Text only says that there is more; the others count it. */
  readonly kind: "evidence" | "options" | "text";
  readonly label?: string;
  readonly unbounded?: boolean;
  /** Whether the content is longer than its area. Pass a stable function. */
  readonly onCutChange?: (cut: boolean) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [remaining, setRemaining] = useState<{
    readonly rows: number;
    readonly checks: number;
    readonly quotes: number;
    readonly pictures: number;
    readonly links: number;
  } | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const unit = kind === "evidence" ? "[data-decision-table-row]" : "[data-decision-option]";

  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- tracks real overflow after scrolling, wrapping, and images loading
  useEffect(() => {
    if (unbounded) return;
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;
    const measure = () => {
      const overflow = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
      const edge = viewport.getBoundingClientRect().bottom;
      setScrolled(viewport.scrollTop > 2);
      onCutChange?.(viewport.scrollHeight - viewport.clientHeight > 2);
      const hiddenBelow = (selector: string, includePartial = true) =>
        Array.from(content.querySelectorAll(selector)).filter((element) => {
          const bounds = element.getBoundingClientRect();
          return includePartial ? bounds.bottom > edge + 2 : bounds.top >= edge - 1;
        }).length;
      setRemaining(
        overflow <= 2
          ? null
          : {
              rows: hiddenBelow(unit, kind === "evidence"),
              checks: hiddenBelow('[data-decision-evidence-block="command"]'),
              quotes: hiddenBelow('[data-decision-evidence-block="quote"]'),
              pictures: hiddenBelow('[data-decision-evidence-block="picture"]'),
              links: hiddenBelow('[data-decision-evidence-block="link"]'),
            },
      );
      for (const group of content.querySelectorAll<HTMLElement>("[data-decision-table-group]")) {
        let row = group.nextElementSibling;
        while (row?.hasAttribute("data-decision-table-group")) row = row.nextElementSibling;
        group.dataset.orphan = String(Boolean(row && row.getBoundingClientRect().top >= edge - 14));
      }
    };
    const unsubscribe = observeResize([viewport, content], measure);
    viewport.addEventListener("scroll", measure, { passive: true });
    return () => {
      viewport.removeEventListener("scroll", measure);
      unsubscribe();
    };
  }, [kind, unit, unbounded, onCutChange]);

  if (unbounded) return <div className={className}>{children}</div>;

  const evidenceLabels =
    remaining && kind === "evidence"
      ? [
          remaining.rows
            ? gt`${plural({ count: remaining.rows }, { one: part`${{ count: remaining.rows }} more row`, other: part`${{ count: remaining.rows }} more rows` })}`
            : null,
          remaining.checks
            ? gt`${plural({ count: remaining.checks }, { one: part`${{ count: remaining.checks }} check`, other: part`${{ count: remaining.checks }} checks` })}`
            : null,
          remaining.quotes
            ? gt`${plural({ count: remaining.quotes }, { one: part`${{ count: remaining.quotes }} quote`, other: part`${{ count: remaining.quotes }} quotes` })}`
            : null,
          remaining.pictures
            ? gt`${plural({ count: remaining.pictures }, { one: part`${{ count: remaining.pictures }} picture`, other: part`${{ count: remaining.pictures }} pictures` })}`
            : null,
          remaining.links
            ? gt`${plural({ count: remaining.links }, { one: part`${{ count: remaining.links }} link`, other: part`${{ count: remaining.links }} links` })}`
            : null,
        ].filter((item): item is string => item !== null)
      : [];
  const moreLabel =
    remaining === null
      ? null
      : kind === "options" && remaining.rows > 0
        ? gt`${plural({ count: remaining.rows }, { one: part`${{ count: remaining.rows }} more option`, other: part`${{ count: remaining.rows }} more options` })}`
        : evidenceLabels.length > 0
          ? new Intl.ListFormat(locale, { type: "unit" }).format(evidenceLabels)
          : gt`More below`;

  return (
    <div className={cn("relative flex min-h-0 flex-col", className)}>
      <div
        ref={viewportRef}
        {...(kind === "text" ? {} : { role: "region", "aria-label": label, tabIndex: 0 })}
        className="min-h-0 overflow-auto overscroll-contain"
      >
        <div ref={contentRef} className={kind === "text" ? undefined : "pe-3"}>
          {children}
        </div>
      </div>
      {scrolled ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-4 bg-linear-to-b from-(--chat-composer-attached-surface,var(--card)) to-transparent"
        />
      ) : null}
      {moreLabel !== null ? (
        <DecisionMoreButton
          label={moreLabel}
          onClick={() => {
            const viewport = viewportRef.current;
            viewport?.focus({ preventScroll: true });
            viewport?.scrollBy({ top: Math.max(40, viewport.clientHeight - 16) });
          }}
        />
      ) : null}
    </div>
  );
}

/** Says at the edge of a cut part of a card that there is more, and shows it. */
export function DecisionMoreButton({
  label,
  className,
  onClick,
}: {
  readonly label: string;
  readonly className?: string;
  readonly onClick: () => void;
}) {
  return (
    <div className={cn("relative flex min-h-7 shrink-0 justify-center", className)}>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-full h-5 bg-linear-to-t from-(--chat-composer-attached-surface,var(--card)) to-transparent"
      />
      <button
        type="button"
        onClick={onClick}
        className="flex items-center gap-1 px-2 py-1 text-center text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
      >
        {label}
        <ChevronDownIcon className="size-3 shrink-0" aria-hidden />
      </button>
    </div>
  );
}
