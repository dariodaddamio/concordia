import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@concordia/contracts";
import {
  resolvePendingUserInputAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@concordia/client-runtime/state/pending-user-input";
import { accountSwitchEnabled } from "@concordia/shared/accountSwitch";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  BellIcon,
  GaugeIcon,
  type LucideIcon,
  MapIcon,
  MessageCircleQuestionIcon,
  SmartphoneIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import type { PendingUserInput } from "../../session-logic";
import { finishedWorkCountAtom } from "../../state/finishedWork";
import { providersIgnoringCheckedAtAtom, NO_PROVIDERS_ATOM } from "../../state/server";
import { AttentionList } from "../attention/AttentionList";
import { QuestionContextPage } from "../chat/QuestionContextPage";
import { ComposerPendingUserInputPanel } from "../chat/ComposerPendingUserInputPanel";
import { SessionBreak } from "../chat/SessionBreak";
import { SessionMapText } from "../chat/SessionMapText";
import { useShowPhoneCode } from "../phoneConnect/ShowPhoneCodeButton";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { accountSwitchLists } from "./accountSwitch.logic";
import { SettingsGroup } from "./SettingsGroup";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useScopedSettings } from "./useScopedSettings";

/** What is worth knowing first. Each card opens the real thing or says why it cannot. */
export function StartSettingsPanel() {
  const gt = useGT();
  return (
    <SettingsPageContainer>
      <SettingsSection
        title={gt`Start here`}
        description={gt`Five things that save you the most time. Try each one once.`}
        variant="plain"
      >
        <div className="flex flex-col gap-2">
          <QuestionsCard />
          <FinishedWorkCard />
          <LimitCard />
          <FullChatsCard />
          <PhoneCard />
        </div>
      </SettingsSection>
    </SettingsPageContainer>
  );
}

function StartCard({
  icon: Icon,
  title,
  description,
  reason,
  control,
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly description: string;
  /** Why the thing does nothing right now. */
  readonly reason?: string | null;
  readonly control: ReactNode;
}) {
  return (
    <SettingsGroup>
      <SettingsRow
        title={
          <span className="inline-flex items-center gap-2">
            <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            {title}
          </span>
        }
        description={description}
        status={reason}
        control={control}
      />
    </SettingsGroup>
  );
}

const SAMPLE_THREAD = {
  environmentId: EnvironmentId.make("sample"),
  threadId: ThreadId.make("sample"),
};
const SAMPLE_REQUEST_ID = RuntimeRequestId.make("sample");

function QuestionsCard() {
  const gt = useGT();
  const asks = useScopedSettings((settings) => settings.askInQuestionBox);
  return (
    <StartCard
      icon={MessageCircleQuestionIcon}
      title={gt`Questions with proof`}
      description={gt`An agent asks you one thing at a time and shows what it is based on, so you decide without reading the whole chat.`}
      reason={
        asks ? null : gt`Agents may also ask in their reply now. Questions & alerts has the switch.`
      }
      control={
        <Dialog>
          <DialogTrigger render={<Button size="sm" variant="outline" />}>
            <T>Try a question</T>
          </DialogTrigger>
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>
                <T>A sample question</T>
              </DialogTitle>
              <DialogDescription>
                <T>This is how an agent asks you in a chat. Nothing is sent.</T>
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <SampleQuestion />
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      }
    />
  );
}

function SampleQuestion() {
  const gt = useGT();
  const [createdAt] = useState(() => new Date().toISOString());
  const [answers, setAnswers] = useState<Record<string, PendingUserInputDraftAnswer>>({});
  const [answered, setAnswered] = useState(false);
  const [showsContext, setShowsContext] = useState(false);
  const contextTitle = gt`Orders last week`;
  const orders = {
    _tag: "table" as const,
    title: contextTitle,
    columns: [gt`Time`, gt`Orders`],
    columnStyles: ["text" as const, "number" as const],
    rows: [
      ["22:00", "31"],
      ["3:00", "0"],
    ],
  };
  const question: PendingUserInput["questions"][number] = {
    id: "sample",
    header: gt`Backup time`,
    question: gt`When should the nightly backup run?`,
    multiSelect: false,
    options: [
      {
        label: gt`At 3:00`,
        description: gt`Nobody waits for it, and it is done before work starts.`,
        recommended: true,
      },
      { label: gt`At 22:00`, description: gt`Keeps the time it has now.` },
    ],
    evidence: {
      reason: gt`The backup slows the shop down while people still order.`,
      blocks: [orders],
    },
  };
  if (answered) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm" role="status">
          <T>Done. In a chat, the agent now goes on with your answer.</T>
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setAnswers({});
            setAnswered(false);
            setShowsContext(false);
          }}
        >
          <T>Show it again</T>
        </Button>
      </div>
    );
  }
  const canAnswer = resolvePendingUserInputAnswer(question, answers.sample) !== null;
  return (
    <div className="flex flex-col items-end gap-3">
      <SettingsGroup divided={false} className="w-full">
        <ComposerPendingUserInputPanel
          pendingUserInputs={[
            {
              requestId: SAMPLE_REQUEST_ID,
              createdAt,
              dismissible: false,
              responseCapability: "live",
              responseMode: "tool",
              supportsClarification: true,
              questions: [question],
            },
          ]}
          cwd={undefined}
          threadRef={SAMPLE_THREAD}
          respondingRequestIds={[]}
          answers={answers}
          questionIndex={0}
          onToggleOption={(questionId, optionValue) => {
            setAnswers((current) => ({
              ...current,
              [questionId]: togglePendingUserInputOptionSelection(
                question,
                current[questionId],
                optionValue,
              ),
            }));
          }}
          context={{
            titles: [contextTitle],
            pageId: "sample-context",
            shown: showsContext,
            onToggle: () => setShowsContext(!showsContext),
            onChooseOption: () => {},
            page: (
              <QuestionContextPage
                id="sample-context"
                threadRef={SAMPLE_THREAD}
                parts={[
                  {
                    id: "orders",
                    kind: "evidence",
                    title: contextTitle,
                    block: orders,
                    blockIndex: 0,
                  },
                ]}
                question={question.question}
                evidence={{ messages: [], onExpandImage: () => {} }}
                cwd={undefined}
                skills={undefined}
                onLoadWritten={() => {}}
              />
            ),
          }}
          onAdvance={() => {
            if (canAnswer) setAnswered(true);
          }}
          onDismiss={() => setAnswered(true)}
        />
      </SettingsGroup>
      <Button size="sm" disabled={!canAnswer} onClick={() => setAnswered(true)}>
        <T>Answer</T>
      </Button>
    </div>
  );
}

function FinishedWorkCard() {
  const gt = useGT();
  const finished = useAtomValue(finishedWorkCountAtom);
  const [open, setOpen] = useState(false);
  return (
    <StartCard
      icon={BellIcon}
      title={gt`Finished work`}
      description={gt`The bell lists what agents finished and what waits for you, from every chat.`}
      reason={finished === 0 ? gt`Nothing finished is waiting for you right now.` : null}
      control={
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={<Button size="sm" variant="outline" />}>
            <T>Open the bell</T>
          </PopoverTrigger>
          <PopoverPopup side="bottom" align="end" width="lg" padding="none" touchBackdrop>
            <PopoverTitle className="sr-only">{gt`Needs attention`}</PopoverTitle>
            <AttentionList onOpened={() => setOpen(false)} />
          </PopoverPopup>
        </Popover>
      }
    />
  );
}

function LimitCard() {
  const gt = useGT();
  const { environment } = useSettingsScope();
  const settings = useScopedSettings();
  const providers = useAtomValue(
    environment === null
      ? NO_PROVIDERS_ATOM
      : providersIgnoringCheckedAtAtom(environment.environmentId),
  );
  const accounts = accountSwitchLists(settings, providers, 0).flatMap((list) => list.accounts);
  return (
    <StartCard
      icon={GaugeIcon}
      title={gt`At a limit`}
      description={gt`When an account reaches its limit, the chat goes on with the next one, in the order you choose.`}
      reason={
        environment === null
          ? gt`No computer is connected, so there are no accounts to choose from.`
          : environment.serverConfig?.environment.capabilities.accountSwitch !== true
            ? gt`This computer runs a version that cannot switch accounts yet.`
            : !accountSwitchEnabled(settings)
              ? gt`This is turned off now.`
              : accounts.length < 2
                ? gt`It needs a second account. You can add one on the same page.`
                : null
      }
      control={
        <Button
          size="sm"
          variant="outline"
          render={<Link to="/settings/accounts" hash="account-switch" />}
        >
          <T>Choose who takes over</T>
        </Button>
      }
    />
  );
}

// What the agent receives stays English, like every map.
const SAMPLE_MAP = `# Handoff map
You are continuing a chat in a fresh session. This map was built from the saved chat.
Chat: Add delivery days to the shop
Reason: the context was nearly full
Turns covered: 3 (1 to 3)

## The owner's messages
Word for word, in order: [number, turn].
[1, turn 1] Add delivery days to the shop
[2, turn 2] Show the next two possible days
[3, turn 3] Put the same days in the confirmation email`;

function FullChatsCard() {
  const gt = useGT();
  const freshSession = useScopedSettings((settings) => settings.freshSessionWhenFull);
  return (
    <StartCard
      icon={MapIcon}
      title={gt`Full chats go on`}
      description={gt`When a chat has become too long, a fresh session goes on with a short map of it, so you never start over.`}
      reason={freshSession ? null : gt`This is turned off now. Accounts & limits has the switch.`}
      control={
        <Dialog>
          <DialogTrigger render={<Button size="sm" variant="outline" />}>
            <T>See a map</T>
          </DialogTrigger>
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>
                <T>A sample map</T>
              </DialogTitle>
              <DialogDescription>
                <T>A line like this appears in the chat. Its map opens there with a click.</T>
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <SessionBreak ended={gt`Session ended, context nearly full`}>
                <T>Goes on in a fresh session</T>
              </SessionBreak>
              <SessionMapText text={SAMPLE_MAP} />
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      }
    />
  );
}

function PhoneCard() {
  const gt = useGT();
  const { button, reason } = useShowPhoneCode();
  return (
    <StartCard
      icon={SmartphoneIcon}
      title={gt`Your phone`}
      description={gt`Scan a code to read your chats and answer questions from your phone.`}
      reason={reason}
      control={button}
    />
  );
}
