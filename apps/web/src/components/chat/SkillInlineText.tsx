import { collectComposerModelMentions } from "@concordia/client-runtime/composer-model-mentions";
import type { ProviderMentionSkill } from "@concordia/client-runtime/providerSkills";
import type { EnvironmentId, ScopedThreadRef } from "@concordia/contracts";
import { formatProviderSkillDisplayName } from "@concordia/shared/inlineSkills";
import { useGT } from "gt-react";
import { Children, cloneElement, isValidElement, type ReactNode } from "react";
import { matchInlineSkills } from "@concordia/shared/inlineSkills";

import { SKILL_CHIP_ICON_SVG } from "../composerInlineChip";
import { ContextChip, ContextChipLabel } from "../ContextChip";
import { ContextChipPopover } from "../contextChipParts";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ModelMentionChip } from "./ModelMentionChip";
import { SkillCard, useSkillFile, useSkillMenu } from "./SkillCard";

function SkillInlineText(props: {
  text: string;
  skills: ReadonlyArray<ProviderMentionSkill>;
  threadRef: ScopedThreadRef | undefined;
  environmentId: EnvironmentId | null;
}) {
  const chips: Array<{ start: number; end: number; node: ReactNode }> = [];
  for (const { start, end, skill, rawText } of matchInlineSkills(props.text, props.skills)) {
    chips.push({
      start,
      end,
      node: (
        <SkillChip
          key={`${start}:${skill.name}`}
          label={formatProviderSkillDisplayName(skill)}
          skill={skill}
          threadRef={props.threadRef}
          copyMarkdown={rawText}
        />
      ),
    });
  }
  for (const mention of collectComposerModelMentions(props.text)) {
    chips.push({
      start: mention.start,
      end: mention.end,
      node: (
        <ModelMentionChip
          key={`${mention.start}:model`}
          environmentId={props.environmentId}
          instanceId={mention.instanceId}
          model={mention.model}
          source={mention.source}
        />
      ),
    });
  }
  if (chips.length === 0) {
    return <>{props.text}</>;
  }

  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const chip of chips.toSorted((left, right) => left.start - right.start)) {
    if (chip.start < cursor) continue;
    if (chip.start > cursor) {
      nodes.push(props.text.slice(cursor, chip.start));
    }
    nodes.push(chip.node);
    cursor = chip.end;
  }
  if (cursor < props.text.length) {
    nodes.push(props.text.slice(cursor));
  }
  return <>{nodes}</>;
}

export function renderSkillInlineMarkdownChildren(
  children: ReactNode,
  skills: ReadonlyArray<ProviderMentionSkill>,
  threadRef: ScopedThreadRef | undefined,
  environmentId: EnvironmentId | null,
): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === "string") {
      return (
        <SkillInlineText
          text={child}
          skills={skills}
          threadRef={threadRef}
          environmentId={environmentId}
        />
      );
    }
    if (!isValidElement<{ children?: ReactNode; node?: { tagName?: string } }>(child)) {
      return child;
    }
    // Custom markdown components replace intrinsic types; check their hast tags.
    const markdownTagName = typeof child.type === "string" ? child.type : child.props.node?.tagName;
    if (markdownTagName === "code" || markdownTagName === "a") {
      return child;
    }
    if (!("children" in child.props)) {
      return child;
    }
    return cloneElement(
      child,
      undefined,
      renderSkillInlineMarkdownChildren(child.props.children, skills, threadRef, environmentId),
    );
  });
}

/** A skill in a message or in the message box, where a click opens only its card. */
export function SkillChip(props: {
  label: string;
  skill: ProviderMentionSkill;
  threadRef: ScopedThreadRef | null | undefined;
  copyMarkdown?: string | undefined;
  inComposer?: boolean;
}) {
  const gt = useGT();
  const { label, inComposer = false } = props;
  const file = useSkillFile(props.threadRef, props.skill);
  const menu = useSkillMenu(file);
  if (file === undefined || inComposer) {
    return (
      <ContextChipPopover
        kind="skill"
        icon={<SkillChipIcon />}
        label={label}
        accessibleLabel={gt`Skill ${{ label }}`}
        copyMarkdown={props.copyMarkdown}
        keepsFocus={inComposer}
        hoverCard={<SkillCard skill={props.skill} file={file} onOpen={file?.open} />}
      >
        <SkillCard skill={props.skill} file={file} onOpen={file?.open} inPopover />
      </ContextChipPopover>
    );
  }
  return (
    <SharedTooltipTrigger
      render={
        <ContextChip
          kind="skill"
          render={<button type="button" />}
          aria-label={gt`Open skill ${{ label }}`}
          data-markdown-copy={props.copyMarkdown}
          onClick={file.open}
          {...menu}
        >
          <SkillChipIcon />
          <ContextChipLabel>{label}</ContextChipLabel>
        </ContextChip>
      }
      label={<SkillCard skill={props.skill} file={file} />}
    />
  );
}

export function SkillChipIcon() {
  return (
    <span
      aria-hidden="true"
      className="contents"
      dangerouslySetInnerHTML={{ __html: SKILL_CHIP_ICON_SVG }}
    />
  );
}
