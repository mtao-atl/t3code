import { useAtomValue } from "@effect/atom-react";
import {
  jiraTicketUrl,
  openSpecAction,
  openSpecStages,
  type OpenSpecStage,
} from "@t3tools/client-runtime/implementation";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ArrowRightIcon, ChevronRightIcon, RotateCcwIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn, newMessageId } from "~/lib/utils";
import { useEnvironmentScope } from "~/state/session";
import { environmentThreadDetails } from "~/state/threads";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import {
  type ImplementationEntry,
  type ImplementationSession,
  forgetImplementationSession,
  useSendOpenSpecStage,
  useStageLabels,
} from "./useImplementationSessions";

interface PanelProps {
  readonly entry: ImplementationEntry;
  readonly session: ImplementationSession;
  readonly children: ReactNode;
}

export function OpenSpecPanel(props: PanelProps) {
  return props.session.status === "starting" ? (
    <Spinner className="m-auto" />
  ) : (
    <OpenSpecChat key={props.session.threadRef.threadId} {...props} />
  );
}

function OpenSpecChat({ entry, session, children }: PanelProps) {
  const gt = useGT();
  const m = useMessages();
  const { threadRef, stage } = session;
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const send = useSendOpenSpecStage();
  const [sending, setSending] = useState(false);
  const next = useAtomValue(environmentThreadDetails.stateAtom(threadRef), (state) =>
    openSpecAction(state, session),
  );
  const needsAttention =
    next === "archive" && (session.status === "changes" || session.status === "blocked");
  const action = next === "unconfirmed" || needsAttention ? "retry" : next;
  const labels = useStageLabels();
  const actions = {
    propose: gt`Create proposal`,
    apply: gt`Apply change`,
    review: gt`Start review`,
    archive: gt`Archive change`,
    explore: gt`Explore again`,
    retry: gt`Retry`,
  };
  const busy = session.status === "running" || session.status === "waiting";
  async function request(target: OpenSpecStage) {
    const url = jiraTicketUrl(entry);
    if (!url || !canOperate || busy || sending) return;
    setSending(true);
    const result = await send(
      {
        entry,
        threadId: threadRef.threadId,
        // Reuse the command receipt when the server may have accepted the first dispatch.
        messageId: next === "unconfirmed" && target === stage ? session.messageId : newMessageId(),
        stage: target,
        startedAt: Date.now(),
      },
      url,
    );
    setSending(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not start this OpenSpec step`,
        description: atomCommandFailureMessage(result, m),
      });
    }
  }
  if (action === "missing")
    return (
      <div className="m-auto flex flex-col items-center gap-3 p-4 text-sm text-muted-foreground">
        <p>{gt`This OpenSpec session is no longer available.`}</p>
        <Button
          variant="outline"
          size="compact"
          onClick={() => forgetImplementationSession(entry, threadRef.threadId)}
        >
          {gt`Remove saved session`}
        </Button>
      </div>
    );
  return (
    <>
      <ol
        className="flex shrink-0 flex-wrap items-center justify-between gap-x-1 gap-y-1.5 border-b px-3 py-2.5 text-xs text-muted-foreground"
        aria-label={gt`OpenSpec workflow`}
      >
        {openSpecStages.map((step, index) => (
          <li
            key={step}
            className={cn(
              "flex min-w-0 items-center gap-1",
              stage === step && "font-medium text-primary",
            )}
            aria-current={stage === step ? "step" : undefined}
          >
            {index > 0 && <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground/50" />}
            <span className="truncate">{labels[step]}</span>
          </li>
        ))}
      </ol>
      {next === "unconfirmed" && (
        <p role="alert" className="px-3 py-2 text-xs text-warning-foreground">
          {gt`Delivery is uncertain. Check the chat before sending this step again.`}
        </p>
      )}
      {action && canOperate && !busy && (
        <div className="flex shrink-0 items-center justify-end gap-1 px-3 pt-2">
          {action !== "explore" && !(action === "retry" && stage === "explore") && (
            <SharedTooltipTrigger
              label={actions.explore}
              render={
                <Button
                  aria-label={actions.explore}
                  variant="ghost-muted"
                  size="icon-xs"
                  disabled={sending}
                  onClick={() => void request("explore")}
                >
                  <RotateCcwIcon />
                </Button>
              }
            />
          )}
          {stage === "review" && next === "archive" && (
            <Button
              variant="ghost"
              size="compact"
              disabled={sending}
              onClick={() => void request("apply")}
            >
              {gt`Back to Apply`}
            </Button>
          )}
          <Button
            size="compact"
            disabled={sending}
            onClick={() => void request(action === "retry" ? stage : action)}
          >
            {actions[action]}
            {sending ? <Spinner /> : <ArrowRightIcon />}
          </Button>
        </div>
      )}
      {children}
    </>
  );
}
