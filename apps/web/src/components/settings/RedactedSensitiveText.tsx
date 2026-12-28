import { useState } from "react";
import { flushSync } from "react-dom";

import { cn } from "../../lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const REDACTED_TEXT_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export function redactedPlaceholder(value: string): string {
  let state = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    state ^= value.charCodeAt(index);
    state = Math.imul(state, 0x01000193);
  }

  const nextChar = () => {
    state = Math.imul(state ^ (state >>> 13), 0x85ebca6b);
    state = Math.imul(state ^ (state >>> 16), 0xc2b2ae35);
    return REDACTED_TEXT_ALPHABET[Math.abs(state) % REDACTED_TEXT_ALPHABET.length] ?? "x";
  };

  return Array.from(value, (char) => {
    if (char === "@" || char === "." || char === "-" || char === "_") return char;
    return nextChar();
  }).join("");
}

interface RedactedSensitiveTextProps {
  readonly value: string | null | undefined;
  /** What the text belongs to, such as an account and its workspace. Changing it hides the text. */
  readonly identity?: ReadonlyArray<string | undefined>;
  readonly ariaLabel: string;
  readonly revealTooltip: string;
  readonly hideTooltip: string;
  readonly className?: string;
}

/** Hidden until clicked, and again whenever its text or identity changes, also back to an old one. */
export function RedactedSensitiveText({
  value: text,
  identity,
  ...props
}: RedactedSensitiveTextProps) {
  const value = text?.trim();
  if (!value) return null;
  return <RevealableText key={JSON.stringify([identity, value])} value={value} {...props} />;
}

function RevealableText({
  value,
  ...props
}: Omit<RedactedSensitiveTextProps, "value" | "identity"> & { readonly value: string }) {
  const [visibility, setVisibility] = useState<"hidden" | "hiding" | "revealed">("hidden");
  const revealed = visibility === "revealed";
  const redacted = redactedPlaceholder(value);

  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          className={cn(
            "min-w-0 cursor-pointer rounded-sm font-mono text-2xs leading-normal transition hover:text-foreground",
            revealed ? "text-muted-foreground" : "select-none text-muted-foreground blur-xs",
            props.className,
          )}
          onClick={(event) => {
            if (!revealed) return setVisibility("revealed");
            const button = event.currentTarget;
            flushSync(() => setVisibility("hiding"));
            const finishHiding = () =>
              setVisibility((current) => (current === "hiding" ? "hidden" : current));
            const blur = button
              .getAnimations()
              .find(
                (animation) =>
                  animation instanceof CSSTransition && animation.transitionProperty === "filter",
              );
            // Theme changes suppress the transition; a reversed one settles once revealed.
            if (blur) void blur.finished.then(finishHiding, finishHiding);
            else finishHiding();
          }}
          aria-label={props.ariaLabel}
        >
          {visibility === "hidden" ? redacted : value}
        </button>
      }
      label={revealed ? props.hideTooltip : props.revealTooltip}
    />
  );
}
