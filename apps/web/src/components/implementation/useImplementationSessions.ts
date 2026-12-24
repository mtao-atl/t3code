import { RegistryContext, useAtom, useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  canMoveOpenSpecTicket,
  implementationKey,
  implementationStatus,
  jiraTicketUrl,
  openSpecPrompt,
  openSpecStages,
  type OpenSpecStage,
} from "@t3tools/client-runtime/implementation";
import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import {
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { IMPLEMENTATION_SESSION_PREFIX } from "@t3tools/client-runtime/state/threads";
import { CommandId, EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ScopedThreadRef } from "@t3tools/contracts/environment";
import { IssueListEntry } from "@t3tools/contracts/issue";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { msg, useGT, useMessages } from "gt-react";
import { useContext } from "react";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";
import { newMessageId, randomUUID } from "~/lib/utils";
import { orchestrationEnvironment } from "~/state/orchestration";
import { environmentThreadShells, threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "~/types";
import { workspaceAgentModel } from "../workspaceAgentModel";

export { implementationKey };
export type ImplementationEntry = EnvironmentIssueEntry;

const storageKey = "t3code:implementation-sessions:v1";
const Handle = Schema.Struct({
  entry: Schema.Struct({ ...IssueListEntry.fields, environmentId: EnvironmentId }),
  threadId: ThreadId,
  stage: Schema.Literals(openSpecStages),
  change: Schema.optional(Schema.String),
  messageId: MessageId,
  sequence: Schema.optional(Schema.Number),
  previousRunId: Schema.optional(Schema.String),
  startedAt: Schema.Number,
});
const Handles = Schema.Record(Schema.String, Handle);
type Handle = typeof Handle.Type;

export interface ImplementationSession {
  readonly threadRef: ScopedThreadRef;
  readonly stage: OpenSpecStage;
  readonly change?: string | undefined;
  readonly status: "starting" | ReturnType<typeof implementationStatus>;
  readonly label: string;
  readonly messageId: MessageId;
  readonly sequence?: number | undefined;
}

function isSaved(key: string, handle: Handle | undefined) {
  return (
    handle !== undefined &&
    handle.threadId.startsWith(IMPLEMENTATION_SESSION_PREFIX) &&
    jiraTicketUrl(handle.entry) !== null &&
    implementationKey(handle.entry) === key
  );
}

const startingAtom = Atom.make<ReadonlyMap<string, Handle>>(new Map()).pipe(Atom.keepAlive);

// Opening the queue reads only saved agents' shell statuses. Chat subscribes to one ticket.
const statusesAtom = Atom.family((serialized: string) => {
  const refs = JSON.parse(serialized) as (ScopedThreadRef &
    Pick<Handle, "stage" | "previousRunId">)[];
  return Atom.make((get) =>
    refs.map<ReturnType<typeof implementationStatus>>((ref) =>
      implementationStatus(
        get(environmentThreadShells.quietThreadShellAtom(ref)),
        ref.previousRunId,
        ref.stage,
      ),
    ),
  );
});

export function forgetImplementationSession(entry: ImplementationEntry, threadId: ThreadId) {
  const key = implementationKey(entry);
  writeLocalStorageValue(
    storageKey,
    (handles) => {
      if (handles[key]?.threadId !== threadId) return handles;
      const next = { ...handles };
      delete next[key];
      return next;
    },
    {},
    Handles,
    { keepRejected: true },
  );
}

export const defaultIntegrationReview = `Build the affected service locally using the repository's documented commands.
Start the service and its required dependencies in an isolated local test environment. Check readiness.
Run the relevant integration tests and exercise the changed behavior across service boundaries, including a failure case. Use the ticket and OpenSpec scenarios as acceptance criteria.
Stop only the processes you started and clean up your test data.`;

export function useIntegrationReview() {
  return useLocalStorage(
    "t3code:implementation-review:v1",
    defaultIntegrationReview,
    Schema.String,
  );
}

export function useSendOpenSpecStage() {
  const [reviewInstructions] = useIntegrationReview();
  const registry = useContext(RegistryContext);
  const dispatch = useOrchestrationCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });

  return async (handle: Handle, url: string) => {
    const { entry, threadId, messageId, stage } = handle;
    const ref = scopeThreadRef(entry.environmentId, threadId);
    const previousRunId = registry.get(environmentThreadShells.quietThreadShellAtom(ref))?.latestRun
      ?.runId;
    const sent = await dispatch({
      environmentId: entry.environmentId,
      input: {
        type: "message.dispatch",
        commandId: CommandId.make(messageId),
        createdBy: "user",
        creationSource: "web",
        threadId,
        messageId,
        dispatchMode: { type: "start_immediately" },
        attachments: [],
        text: openSpecPrompt(stage, url, reviewInstructions, handle.change),
      },
    });
    // After a lost reply the environment may already have started. Leave the thread reachable.
    if (
      sent._tag === "Success" ||
      isAtomCommandInterrupted(sent) ||
      isAtomCommandOutcomeUnknown(sent)
    ) {
      const saved =
        sent._tag === "Success"
          ? { ...handle, previousRunId, sequence: sent.value.sequence }
          : handle;
      writeLocalStorageValue(
        storageKey,
        (handles) => ({ ...handles, [implementationKey(entry)]: saved }),
        {},
        Handles,
        { keepRejected: true },
      );
    }
    return sent;
  };
}

export function useStageLabels() {
  const gt = useGT();
  return {
    explore: gt`Explore`,
    propose: gt`Propose`,
    apply: gt`Apply`,
    review: gt`Review`,
    archive: gt`Archive`,
  };
}

export function useImplementationSessions() {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const [handles] = useLocalStorage(storageKey, {}, Handles);
  const [starting, setStarting] = useAtom(startingAtom);
  const saved = Object.entries(handles)
    .filter(([key, handle]) => isSaved(key, handle))
    .sort(([, a], [, b]) => b.startedAt - a.startedAt);
  const refs = saved.map(([, handle]) => ({
    ...scopeThreadRef(handle.entry.environmentId, handle.threadId),
    previousRunId: handle.previousRunId,
    stage: handle.stage,
  }));
  const statuses = useAtomValue(statusesAtom(JSON.stringify(refs)));
  const byKey = new Map(saved.map(([key], index) => [key, statuses[index]] as const));
  const create = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const link = useOrchestrationCommand(threadEnvironment.linkIssue, { reportFailure: false });
  const removeUnused = useOrchestrationCommand(threadEnvironment.delete, { reportFailure: false });
  const send = useSendOpenSpecStage();
  const statusLabels = {
    starting: gt`Starting…`,
    running: gt`Working`,
    waiting: gt`Needs input`,
    failed: gt`Failed`,
    stopped: gt`Stopped`,
    passed: gt`Review passed`,
    fixed: gt`Passed after fix`,
    changes: gt`Changes needed`,
    blocked: gt`Review blocked`,
    unknown: "OpenSpec",
  };
  const stageLabels = {
    explore: gt`Explored`,
    propose: gt`Proposal ready`,
    apply: gt`Applied`,
    review: gt`Review results`,
    archive: gt`Archived`,
  };
  function sessionFor(entry: ImplementationEntry): ImplementationSession | undefined {
    const key = implementationKey(entry);
    const pending = starting.get(key);
    const handle = pending ?? (byKey.has(key) ? handles[key] : undefined);
    if (!handle) return undefined;
    const { threadId, stage, messageId, sequence } = handle;
    // Keep the existing chat mounted while a board move dispatches its next step.
    const status = pending
      ? byKey.has(key)
        ? "running"
        : "starting"
      : (byKey.get(key) ?? "unknown");
    return {
      threadRef: scopeThreadRef(entry.environmentId, threadId),
      stage,
      change: handle.change,
      messageId,
      sequence,
      status,
      label: status === "finished" ? stageLabels[stage] : statusLabels[status],
    };
  }

  async function start(
    entry: ImplementationEntry,
    stage: OpenSpecStage = "explore",
    change?: string,
  ) {
    const { environmentId, projectId, tracker, host, scope, key } = entry;
    const id = implementationKey(entry);
    if (registry.get(startingAtom).has(id)) return;
    const savedHandle = readLocalStorageValue(storageKey, {}, Handles)[id];
    const current = isSaved(id, savedHandle) ? savedHandle : undefined;
    if (current) {
      const ref = scopeThreadRef(environmentId, current.threadId);
      const status = implementationStatus(
        registry.get(environmentThreadShells.quietThreadShellAtom(ref)),
        current.previousRunId,
      );
      if (
        current.stage === stage ||
        current.sequence === undefined ||
        !canMoveOpenSpecTicket(status)
      )
        return;
    }
    const url = jiraTicketUrl(entry);
    if (!url) throw new Error(m(msg("The link does not match this Jira ticket.")));
    const threadId =
      current?.threadId ?? ThreadId.make(IMPLEMENTATION_SESSION_PREFIX + randomUUID());
    const handle: Handle = {
      entry,
      threadId,
      messageId: newMessageId(),
      stage,
      change: change ?? current?.change,
      startedAt: Date.now(),
    };
    setStarting((rows) => new Map(rows).set(id, handle));
    const launch = async () => {
      if (current) {
        const result = await send(handle, url);
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
        return;
      }
      const created = await create({
        environmentId,
        input: {
          projectId,
          threadId,
          title: "OpenSpec · " + key,
          ...workspaceAgentModel(registry, entry, m),
          interactionMode: DEFAULT_INTERACTION_MODE,
          branch: null,
          worktreePath: null,
        },
      });
      if (created._tag === "Failure") throw squashAtomCommandFailure(created);
      const linked = await link({
        environmentId,
        input: {
          threadId,
          projectId,
          tracker,
          host,
          scope,
          key,
          displayKey: key,
          title: entry.title,
          url,
          source: "manual",
        },
      });
      const result = linked._tag === "Failure" ? linked : await send(handle, url);
      if (result._tag === "Failure") {
        if (
          linked._tag === "Failure" ||
          (!isAtomCommandInterrupted(result) && !isAtomCommandOutcomeUnknown(result))
        ) {
          await removeUnused({ environmentId, input: { threadId, onlyIfUnused: true } });
        }
        throw squashAtomCommandFailure(result);
      }
    };
    await launch().finally(() =>
      setStarting((rows) => {
        const next = new Map(rows);
        next.delete(id);
        return next;
      }),
    );
  }
  return { sessionFor, start, savedEntries: saved.map(([, handle]) => handle.entry) };
}
