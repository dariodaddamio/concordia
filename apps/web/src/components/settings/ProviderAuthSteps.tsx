import type { ProviderAuthInteraction, ServerProvider } from "@concordia/contracts";
import { msg, T, useGT, Var } from "gt-react";
import { CopyIcon } from "lucide-react";
import { useState } from "react";

import { useBroadcastModeEnabled } from "../../hooks/useBroadcastMode";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { ProviderAuthFlow } from "./useProviderAuthFlow";

/** Opens the provider's sign-in page, or copies its link for another browser. */
export function ProviderAuthLinkButtons({
  flow,
  disabled,
  primary = false,
}: {
  readonly flow: ProviderAuthFlow;
  readonly disabled: boolean;
  readonly primary?: boolean;
}) {
  const gt = useGT();
  if (!flow.url) return null;
  return (
    <>
      <Button
        size="sm"
        variant={primary ? "default" : "outline"}
        disabled={disabled}
        onClick={() => void flow.openBrowser()}
      >
        <T>Open browser</T>
      </Button>
      <SharedTooltipTrigger
        render={
          <Button
            aria-label={gt`Copy sign-in link`}
            size="icon-sm"
            variant="ghost-muted"
            disabled={disabled}
            onClick={flow.copyLink}
          >
            <CopyIcon />
          </Button>
        }
        label={
          <>
            <T>Copy sign-in link</T>
          </>
        }
      />
    </>
  );
}

/** What a sign-in needs besides its link: a code to type in the browser, one to paste, or a key. */
export function ProviderAuthSteps({
  flow,
  driver,
  disabled,
}: {
  readonly flow: ProviderAuthFlow;
  readonly driver: ServerProvider["driver"];
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const broadcasting = useBroadcastModeEnabled();
  const { auth, interaction, instanceId, url } = flow;
  const [draft, setDraft] = useState({ id: "", callback: "" });
  const draftId = `${auth?.flowId ?? ""}:${interaction?.id ?? ""}`;
  const callback = draft.id === draftId ? draft.callback : "";
  return (
    <>
      {interaction?.type === "deviceCode" && broadcasting ? (
        <div className="flex flex-wrap items-center gap-2 py-2 text-sm text-muted-foreground">
          <span>
            <T>The code is hidden in broadcast mode. Copy it and enter it in your browser.</T>
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void writeTextToClipboard(interaction.userCode, {
                target: "Provider sign-in code",
                unavailableMessage: msg("Could not copy the sign-in code."),
                failureMessage: msg("Could not copy the sign-in code."),
              }).catch(() => flow.setError(gt`Could not copy the sign-in code.`))
            }
          >
            <CopyIcon />
            <T>Copy code</T>
          </Button>
        </div>
      ) : interaction?.type === "deviceCode" ? (
        <p className="py-2 text-sm text-muted-foreground">
          <T>
            Enter code{" "}
            <code className="select-all font-mono text-foreground">
              <Var>{interaction.userCode}</Var>
            </code>{" "}
            in your browser.
          </T>
        </p>
      ) : null}
      {interaction?.type === "credentials" ? (
        <ProviderAuthCredentialsForm
          key={draftId}
          fields={interaction.fields}
          disabled={disabled}
          onSubmit={(credentials) => flow.send({ type: "credentials", values: credentials })}
        />
      ) : null}
      {url && (interaction?.type === "browser" ? interaction.acceptsCallback : !interaction) ? (
        <form
          className="grid gap-2 py-2 text-sm leading-normal"
          onSubmit={(event) => {
            event.preventDefault();
            if (!callback.trim()) return;
            void flow.complete(callback).then((sent) => {
              if (sent) setDraft({ id: "", callback: "" });
            });
          }}
        >
          <label className="grid gap-1">
            {/* Claude Code's remote sign-in ends on claude.ai's code page, not a localhost URL. */}
            {driver === "claudeAgent" ? (
              gt`Paste the code`
            ) : (
              <T>If the final localhost page does not load, paste its full URL here.</T>
            )}
            <Input
              size="sm"
              id={`provider-callback-${instanceId}`}
              type={driver === "claudeAgent" ? "password" : "url"}
              autoComplete="off"
              value={callback}
              disabled={disabled}
              maxLength={16_384}
              onChange={(event) => setDraft({ id: draftId, callback: event.target.value })}
            />
          </label>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            className="w-fit"
            disabled={disabled || !callback.trim()}
          >
            <T>Continue</T>
          </Button>
        </form>
      ) : null}
    </>
  );
}

type CredentialsInteraction = Extract<ProviderAuthInteraction, { type: "credentials" }>;

/**
 * The fields a provider asks for to sign in, such as an API key. Mount it with a key per
 * interaction so a new request starts empty. `onSubmit` resolves true once the provider took
 * the values, which clears the form.
 */
export function ProviderAuthCredentialsForm({
  fields,
  disabled,
  submitLabel,
  onSubmit,
}: {
  readonly fields: CredentialsInteraction["fields"];
  readonly disabled: boolean;
  // Defaults to Connect.
  readonly submitLabel?: string;
  readonly onSubmit: (values: Record<string, string>) => Promise<boolean>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  return (
    <form
      className="grid gap-2 py-2 text-sm leading-normal"
      onSubmit={(event) => {
        event.preventDefault();
        void onSubmit(values).then((sent) => {
          if (sent) setValues({});
        });
      }}
    >
      {fields.map((field) => (
        <label key={field.name} className="grid gap-1">
          {field.label}
          <Input
            size="sm"
            type={field.secret ? "password" : "text"}
            autoComplete="off"
            value={values[field.name] ?? ""}
            disabled={disabled}
            maxLength={16_384}
            onChange={(event) => setValues({ ...values, [field.name]: event.target.value })}
          />
        </label>
      ))}
      <Button type="submit" size="sm" variant="outline" className="w-fit" disabled={disabled}>
        {submitLabel ?? <T>Connect</T>}
      </Button>
    </form>
  );
}
