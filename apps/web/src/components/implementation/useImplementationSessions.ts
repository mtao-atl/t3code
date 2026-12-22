import { RegistryContext, useAtom, useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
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
import {
  CommandId,
  EnvironmentId,
  IssueListEntry,
  MessageId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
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
  messageId: MessageId,
  sequence: Schema.optional(Schema.Number),
  startedAt: Schema.Number,
});
const Handles = Schema.Record(Schema.String, Handle);
type Handle = typeof Handle.Type;

export interface ImplementationSession {
  readonly threadRef: ScopedThreadRef;
  readonly stage: OpenSpecStage;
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
  const refs = JSON.parse(serialized) as ScopedThreadRef[];
  return Atom.make((get) =>
    refs.map<ReturnType<typeof implementationStatus>>((ref) =>
      implementationStatus(get(environmentThreadShells.quietThreadShellAtom(ref))),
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

export function useSendOpenSpecStage() {
  const dispatch = useOrchestrationCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });

  return async (handle: Handle, url: string) => {
    const { entry, threadId, messageId, stage } = handle;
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
        text: openSpecPrompt(stage, url),
      },
    });
    // After a lost reply the environment may already have started. Leave the thread reachable.
    if (
      sent._tag === "Success" ||
      isAtomCommandInterrupted(sent) ||
      isAtomCommandOutcomeUnknown(sent)
    ) {
      const saved = sent._tag === "Success" ? { ...handle, sequence: sent.value.sequence } : handle;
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

export function useImplementationSessions() {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const [handles] = useLocalStorage(storageKey, {}, Handles);
  const [starting, setStarting] = useAtom(startingAtom);
  const saved = Object.entries(handles)
    .filter(([key, handle]) => isSaved(key, handle))
    .sort(([, a], [, b]) => b.startedAt - a.startedAt);
  const refs = saved.map(([, handle]) =>
    scopeThreadRef(handle.entry.environmentId, handle.threadId),
  );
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
    unknown: "OpenSpec",
  };
  const stageLabels = {
    explore: gt`Explore`,
    propose: gt`Propose`,
    apply: gt`Apply`,
    archive: gt`Archive`,
  };
  function sessionFor(entry: ImplementationEntry): ImplementationSession | undefined {
    const key = implementationKey(entry);
    const pending = starting.get(key);
    const handle = pending ?? (byKey.has(key) ? handles[key] : undefined);
    if (!handle) return undefined;
    const { threadId, stage, messageId, sequence } = handle;
    const status = pending ? "starting" : (byKey.get(key) ?? "unknown");
    return {
      threadRef: scopeThreadRef(entry.environmentId, threadId),
      stage,
      messageId,
      sequence,
      status,
      label: status === "finished" ? stageLabels[stage] : statusLabels[status],
    };
  }

  async function start(entry: ImplementationEntry) {
    const { environmentId, projectId, tracker, host, scope, key } = entry;
    const id = implementationKey(entry);
    if (
      registry.get(startingAtom).has(id) ||
      isSaved(id, readLocalStorageValue(storageKey, {}, Handles)[id])
    )
      return;
    const url = jiraTicketUrl(entry);
    if (!url) throw new Error(m(msg("The link does not match this Jira ticket.")));
    const model = workspaceAgentModel(registry, entry, m);
    const threadId = ThreadId.make(IMPLEMENTATION_SESSION_PREFIX + randomUUID());
    const handle: Handle = {
      entry,
      threadId,
      messageId: newMessageId(),
      stage: "explore",
      startedAt: Date.now(),
    };
    setStarting((rows) => new Map(rows).set(id, handle));
    const launch = async () => {
      const created = await create({
        environmentId,
        input: {
          projectId,
          threadId,
          title: "OpenSpec · " + key,
          ...model,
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
