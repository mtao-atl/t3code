import { useAtomValue } from "@effect/atom-react";
import { jiraTicketUrl, openSpecRecovery } from "@t3tools/client-runtime/implementation";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { useGT, useMessages } from "gt-react";
import { RotateCcwIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { newMessageId } from "~/lib/utils";
import { useEnvironmentScope } from "~/state/session";
import { environmentThreadDetails } from "~/state/threads";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import {
  type ImplementationEntry,
  type ImplementationSession,
  forgetImplementationSession,
  useSendOpenSpecStage,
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
  const recovery = useAtomValue(environmentThreadDetails.stateAtom(threadRef), (state) =>
    openSpecRecovery(state, session),
  );
  const busy = session.status === "running" || session.status === "waiting";
  async function retry() {
    const url = jiraTicketUrl(entry);
    if (!url || !canOperate || busy || sending) return;
    setSending(true);
    const result = await send(
      {
        entry,
        threadId: threadRef.threadId,
        // Reuse the command receipt when the server may have accepted the first dispatch.
        messageId: recovery === "unconfirmed" ? session.messageId : newMessageId(),
        stage,
        change: session.change,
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
  if (recovery === "missing")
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
      {recovery && canOperate && !busy && (
        <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-2">
          <p role="alert" className="text-xs text-warning-foreground">
            {recovery === "unconfirmed"
              ? gt`Delivery is uncertain. Check the chat before sending this step again.`
              : session.label}
          </p>
          <Button size="compact" variant="ghost" disabled={sending} onClick={() => void retry()}>
            {sending ? <Spinner /> : <RotateCcwIcon />}
            {gt`Retry`}
          </Button>
        </div>
      )}
      {children}
    </>
  );
}
