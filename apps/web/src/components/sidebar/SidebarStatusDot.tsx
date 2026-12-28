import { cn } from "../../lib/utils";

const TONES = {
  news: "bg-primary",
  warning: "bg-warning",
  error: "bg-error",
} as const;

/** The one way an icon in the sidebar's footer says that it has something; the icon keeps its color. */
export function SidebarStatusDot({ tone }: { readonly tone: keyof typeof TONES }) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute left-[calc(min(50%,1rem)+0.25rem)] top-1 size-2 rounded-full ring-2 ring-sidebar",
        TONES[tone],
      )}
    />
  );
}
