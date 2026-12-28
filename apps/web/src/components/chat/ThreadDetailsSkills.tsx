import { summarizeSkillUses } from "@concordia/client-runtime/skillUses";
import * as DateTime from "effect/DateTime";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SkillChipIcon } from "./SkillInlineText";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "./threadDetailsPanelStyles";
import { SKILL_USES_NOTE, useThreadSkillUses } from "./ThreadSkillUses";

const SHOWN_SKILLS = 4;

/** The skills this chat used, the last one first. Hidden while there are none. */
export function ThreadDetailsSkills() {
  const gt = useGT();
  const m = useMessages();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const { uses, open } = useThreadSkillUses();
  const [showsAll, setShowsAll] = useState(false);
  const skills = summarizeSkillUses(uses);
  if (skills.length === 0) return null;
  const Chevron = showsAll ? ChevronUpIcon : ChevronDownIcon;
  return (
    <ThreadDetailsSection
      headingId="thread-details-skills-heading"
      title={gt({ context: "thread details section: skills the agent used" })`Skills`}
    >
      <ul className="m-0 list-none p-0">
        {(showsAll ? skills : skills.slice(0, SHOWN_SKILLS)).map(
          ({ name, how, count, last }, index) => (
            <li
              key={`${last.threadId}:${name}`}
              data-thread-details-skill-overflow={index >= SHOWN_SKILLS || undefined}
            >
              <Tooltip>
                <TooltipTrigger
                  delay={200}
                  render={
                    <ThreadDetailsControl
                      size="sm"
                      variant="ghost"
                      part="row"
                      multiline
                      onClick={() => open(last)}
                    />
                  }
                >
                  <span className={THREAD_DETAILS_PANEL_ICON_CLASS}>
                    <SkillChipIcon />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-sm font-medium leading-4 text-foreground/85">
                      {name}
                    </span>
                    <span className="truncate text-2xs font-normal leading-4 text-muted-foreground">
                      {[
                        last.subagent === undefined
                          ? null
                          : gt({
                              context: "the subagent that used a skill",
                            })`By ${{ subagent: last.subagent }}`,
                        how === "read"
                          ? gt`${plural({ count }, { "=1": "Only read", other: part`Only read ${{ count }} times` })}`
                          : gt`${plural({ count }, { "=1": "Used once", other: part`Used ${{ count }} times` })}`,
                        formatRelativeTimeLabel(DateTime.formatIso(last.at), nowMs, m),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </TooltipTrigger>
                <TooltipPopup side="left">{m(SKILL_USES_NOTE)}</TooltipPopup>
              </Tooltip>
            </li>
          ),
        )}
      </ul>
      {skills.length > SHOWN_SKILLS ? (
        <ThreadDetailsControl
          variant="ghost"
          size="xs"
          part="row"
          aria-expanded={showsAll}
          onClick={() => setShowsAll(!showsAll)}
        >
          <Chevron aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className={cn("min-w-0 flex-1", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            {showsAll ? <T>Show less</T> : <T>Show more</T>}
          </span>
        </ThreadDetailsControl>
      ) : null}
    </ThreadDetailsSection>
  );
}
