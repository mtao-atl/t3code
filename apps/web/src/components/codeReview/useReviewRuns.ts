import { RegistryContext, useAtom, useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { REVIEW_SESSION_PREFIX } from "@t3tools/client-runtime/state/threads";
import {
  createEnvironmentRpcQueryAtomFamily,
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ORCHESTRATION_V2_WS_METHODS,
  PullRequestListEntry,
  ThreadId,
  clampManagedRuntimeMode,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import type * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react";
import { useContext } from "react";

import { connectionAtomRuntime } from "~/connection/runtime";
import { useLocalStorage, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { newMessageId, randomUUID } from "~/lib/utils";
import {
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "~/providerInstances";
import { orchestrationEnvironment } from "~/state/orchestration";
import { environmentProjects } from "~/state/projects";
import { formatEnvironmentQueryError } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { environmentThreadShells, threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "~/types";
import { isReviewPosted } from "./ReviewDrafts";
import { resolveCompatibleRuntimeMode } from "../chat/runtimeModeConfig";
import {
  reviewKey,
  reviewOutputSchema,
  reviewPrompt,
  reviewState,
  reviewTarget,
  type ReviewEntry,
  type ReviewRun,
} from "./reviewRun";

// Keep conversation text and review output on the environment. Save just the list
// row alongside the handle so Code Review can reopen a PR outside the current queue.
const storageKey = "t3code:review-runs:v1";
const Handle = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  messageId: MessageId,
  startedAt: Schema.Number,
});
const Handles = Schema.Record(
  Schema.String,
  Schema.Struct({
    ...Handle.fields,
    entry: Schema.optional(PullRequestListEntry),
    settled: Schema.optional(Schema.Boolean),
  }),
);

export function useReviewSessions() {
  const [handles] = useLocalStorage(storageKey, {}, Handles);
  return Object.entries(handles)
    .flatMap(([key, handle]) => {
      if (!handle.entry) return [];
      const entry = { ...handle.entry, environmentId: handle.environmentId };
      return reviewKey(entry) === key && reviewTarget(entry)
        ? [
            {
              entry,
              threadId: handle.threadId,
              startedAt: handle.startedAt,
              settled: !!handle.settled,
            },
          ]
        : [];
    })
    .sort((a, b) => b.startedAt - a.startedAt);
}

// Settlement belongs to this saved review, so a new run on the same PR starts visible.
export function setReviewSettled(entry: ReviewEntry, threadId: ThreadId, settled: boolean) {
  const key = reviewKey(entry);
  writeLocalStorageValue(
    storageKey,
    (previous) => {
      const handle = previous[key];
      if (handle?.threadId !== threadId) return previous;
      return { ...previous, [key]: { ...handle, settled } };
    },
    {},
    Handles,
    { keepRejected: true },
  );
}

const startingAtom = Atom.make<ReadonlyMap<string, ReviewRun>>(new Map()).pipe(Atom.keepAlive);

// Only load the runs slice for PRs with a recorded review. A shell transition
// to finished selects a fresh query even if an in-flight read is cached.
export const runningReviewProjection = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "code-review:running",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  idleTtlMs: 0,
  refreshIntervalMs: 15_000,
  isFinal: ({ runs }) => runs.length > 0 && runs.every((run) => run.completedAt !== null),
});
export const completedReviewProjection = createEnvironmentRpcQueryAtomFamily(
  connectionAtomRuntime,
  {
    label: "code-review:finished",
    tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
    idleTtlMs: 60_000,
    staleTimeMs: Number.POSITIVE_INFINITY,
  },
);

type ObservedReview = ReviewRun & { readonly cause?: Cause.Cause<unknown> };
const reviewsAtom = Atom.family((serialized: string) => {
  const handles = JSON.parse(serialized) as typeof Handles.Type;
  return Atom.make((get) => {
    const rows = new Map<string, ObservedReview>();
    for (const [key, handle] of Object.entries(handles)) {
      const { environmentId, threadId, startedAt } = handle;
      const threadRef = scopeThreadRef(environmentId, threadId);
      const shell = get(environmentThreadShells.quietThreadShellAtom(threadRef));
      const query =
        !shell?.latestRun || threadRuntimeIsActive(shell.runtime)
          ? runningReviewProjection
          : completedReviewProjection;
      const data = get(query({ environmentId, input: { threadId, fields: ["runs"] } }));
      if (data._tag !== "Success") {
        rows.set(
          key,
          data._tag === "Failure"
            ? { threadRef, startedAt, status: "failed", cause: data.cause }
            : { threadRef, startedAt, status: "starting" },
        );
        continue;
      }
      // Only providers lacking t3_submit_output need the final answer.
      let fallback: ObservedReview | undefined;
      const row = reviewState(
        { ...handle, threadRef },
        data.value.runs,
        shell?.runtime?.lastError ?? null,
        (runId) => {
          const answer = get(
            completedReviewProjection({
              environmentId,
              input: { threadId, fields: ["messages"], acceptPrunedOffWindowMessages: true },
            }),
          );
          if (answer._tag !== "Success") {
            fallback =
              answer._tag === "Failure"
                ? { threadRef, startedAt, status: "failed", cause: answer.cause }
                : { threadRef, startedAt, status: "starting" };
            return undefined;
          }
          return answer.value.messages.findLast(
            (message) =>
              message.runId === runId && message.role === "assistant" && !message.streaming,
          )?.text;
        },
      );
      rows.set(key, fallback ?? row);
    }
    return rows;
  });
});

export function useReviewRuns(entries: readonly ReviewEntry[]) {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const [handles] = useLocalStorage(storageKey, {}, Handles);
  const [starting, setStarting] = useAtom(startingAtom);
  const visible: Record<string, typeof Handle.Type> = {};
  for (const entry of entries) {
    const key = reviewKey(entry);
    const handle = handles[key];
    if (handle?.environmentId === entry.environmentId) {
      const { environmentId, threadId, messageId, startedAt } = handle;
      visible[key] = { environmentId, threadId, messageId, startedAt };
    }
  }
  const reviews = useAtomValue(reviewsAtom(JSON.stringify(visible)));
  const create = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const link = useOrchestrationCommand(threadEnvironment.linkPullRequest, { reportFailure: false });
  const dispatch = useOrchestrationCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });
  const removeUnused = useOrchestrationCommand(threadEnvironment.delete, { reportFailure: false });
  const interrupt = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });

  function runFor(entry: ReviewEntry): ReviewRun | undefined {
    const key = reviewKey(entry);
    const pending = starting.get(key);
    if (pending) return pending;
    const row = reviews.get(key);
    if (row?.status !== "failed" || row.error) return row;
    const error = row.cause
      ? formatEnvironmentQueryError(row.cause, m)
      : m(msg("The agent did not return a valid review. Open its thread for details."));
    return { ...row, error };
  }

  function statusFor(entry: ReviewEntry, run: ReviewRun | undefined) {
    if (!run) return gt`Needs review`;
    if (run.status === "starting" || run.status === "running") return gt`Reviewing`;
    if (run.status === "stopped") return gt`Stopped`;
    if (!run.result) return gt`Review failed`;
    if (!run.result.findings.length) return gt`Completed`;
    return isReviewPosted(entry, run.threadRef.threadId) ? gt`Posted` : gt`Drafts ready`;
  }

  async function start(entry: ReviewEntry, instructions: string) {
    const { environmentId, projectId } = entry;
    const key = reviewKey(entry);
    const current = runFor(entry);
    if (
      current?.status === "starting" ||
      current?.status === "running" ||
      registry.get(startingAtom).has(key)
    )
      return;
    const target = reviewTarget(entry);
    if (!target) throw new Error(m(msg("The link does not match this pull request.")));
    const config = registry.get(serverEnvironment.configValueAtom(environmentId));
    const project = registry.get(
      environmentProjects.projectAtom(scopeProjectRef(environmentId, projectId)),
    );
    if (!config) throw new Error(m(msg("The environment is not connected.")));
    if (!project) throw new Error(m(msg("This project is no longer available.")));
    const { providers, settings } = config;
    const defaults = resolveProjectSettings(settings, projectId, project).settings;
    const { selection } = resolveNewThreadModelSelection({
      defaultSelection:
        defaults.defaultModelSelection ??
        resolveProjectDefaultProviderModelSelection(providers, settings, projectId),
      fallbackSelection: settings.fallbackModelSelection ?? null,
      providers,
      settings,
      projectId,
      now: Date.now(),
    });
    const provider = providerInstanceEntriesFor(providers, settings, projectId).find(
      (row) => row.instanceId === selection?.instanceId,
    );
    if (!selection || !provider?.enabled || !provider.isAvailable) {
      throw new Error(m(msg("No provider available")));
    }
    const { mode, modes } = resolveCompatibleRuntimeMode(
      "auto",
      provider.snapshot.supportedRuntimeModes,
    );
    const runtimeMode = clampManagedRuntimeMode(config.managedPolicy, mode, modes);
    if (!runtimeMode || runtimeMode === "full-access") {
      throw new Error(
        m(msg("This provider cannot run a review with the permitted access settings.")),
      );
    }

    const handle = {
      environmentId,
      threadId: ThreadId.make(REVIEW_SESSION_PREFIX + randomUUID()),
      messageId: newMessageId(),
      startedAt: Date.now(),
    };
    const { threadId, messageId, startedAt } = handle;
    setStarting((rows) =>
      new Map(rows).set(key, {
        status: "starting",
        threadRef: scopeThreadRef(environmentId, threadId),
        startedAt,
      }),
    );
    const launch = async () => {
      const created = await create({
        environmentId,
        input: {
          projectId,
          threadId,
          title: m(msg`Review ${{ pullRequest: `${target.repository}#${target.number}` }}`),
          modelSelection: selection,
          runtimeMode,
          interactionMode: DEFAULT_INTERACTION_MODE,
          branch: null,
          worktreePath: null,
        },
      });
      if (created._tag === "Failure") throw squashAtomCommandFailure(created);
      const linked = await link({
        environmentId,
        input: { threadId, ...target, source: "manual" },
      });
      if (linked._tag === "Failure") {
        await removeUnused({ environmentId, input: { threadId, onlyIfUnused: true } });
        throw squashAtomCommandFailure(linked);
      }
      const sent = await dispatch({
        environmentId,
        input: {
          type: "message.dispatch",
          commandId: CommandId.make(randomUUID()),
          createdBy: "user",
          creationSource: "web",
          threadId,
          messageId,
          dispatchMode: { type: "start_immediately" },
          attachments: [],
          text: reviewPrompt(entry.provider, target.url, instructions),
          outputSchema: reviewOutputSchema,
        },
      });
      if (
        sent._tag === "Failure" &&
        !isAtomCommandInterrupted(sent) &&
        !isAtomCommandOutcomeUnknown(sent)
      ) {
        await removeUnused({ environmentId, input: { threadId, onlyIfUnused: true } });
        throw squashAtomCommandFailure(sent);
      }
      writeLocalStorageValue(
        storageKey,
        (previous) => ({ ...previous, [key]: { ...handle, entry } }),
        {},
        Handles,
        { keepRejected: true },
      );
      if (sent._tag === "Failure") throw squashAtomCommandFailure(sent);
    };
    await launch().finally(() => {
      setStarting((rows) => {
        const next = new Map(rows);
        next.delete(key);
        return next;
      });
    });
  }

  async function stop(run: ReviewRun) {
    if (run.status !== "running" || !run.runId) return;
    const { environmentId, threadId } = run.threadRef;
    const result = await interrupt({ environmentId, input: { threadId, runId: run.runId } });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  }
  return { runFor, statusFor, start, stop };
}
