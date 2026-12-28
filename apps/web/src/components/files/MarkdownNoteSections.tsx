import { useGT } from "gt-react";
import { type ReactNode, useRef, useState } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";

type Section = {
  readonly key: number;
  readonly heading: HTMLHeadingElement;
  readonly title: string;
};

export function MarkdownNoteSections({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  const [sections, setSections] = useState<ReadonlyArray<Section>>([]);
  const identity = useRef({ last: 0, keys: new WeakMap<HTMLHeadingElement, number>() });
  const attachDocument = useStableCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const refresh = () => {
      const next = Array.from(
        element.querySelectorAll<HTMLHeadingElement>("h1,h2,h3,h4,h5,h6"),
      ).flatMap((heading) => {
        const title = heading.textContent?.trim();
        if (!title) return [];
        const { keys } = identity.current;
        const key = keys.get(heading) ?? ++identity.current.last;
        keys.set(heading, key);
        return [{ key, heading, title }];
      });
      setSections((previous) =>
        previous.length === next.length &&
        previous.every(({ heading, title }, index) => {
          const section = next[index];
          return section?.heading === heading && section.title === title;
        })
          ? previous
          : next,
      );
    };
    const observer = new MutationObserver(refresh);
    observer.observe(element, { childList: true, subtree: true, characterData: true });
    refresh();
    return () => observer.disconnect();
  });
  const showSection = (heading: HTMLHeadingElement) => {
    if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "start", inline: "nearest" });
  };

  return (
    <div className="@container/note flex min-h-0 flex-1">
      {sections.length >= 3 ? (
        <nav
          aria-label={gt`Note sections`}
          className="hidden w-44 shrink-0 overflow-y-auto border-e border-border/60 p-2 @[42rem]/note:block"
        >
          <ul className="space-y-0.5">
            {sections.map(({ key, heading, title }) => (
              <li key={key}>
                <button
                  type="button"
                  onClick={() => showSection(heading)}
                  className="w-full cursor-pointer rounded-md px-2 py-1.5 text-start text-xs wrap-anywhere text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  {title}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      <div ref={attachDocument} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {children}
      </div>
    </div>
  );
}
