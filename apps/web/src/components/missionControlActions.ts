import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { threadHandoffClosesComposer } from "@t3tools/client-runtime/state/peerLinks";
import { buildPendingUserInputAnswers } from "@t3tools/client-runtime/state/pending-user-input";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import { clampManagedRuntimeMode } from "@t3tools/contracts/managedPolicy";
import { isRuntimeModeAbove } from "@t3tools/contracts/providerPolicy";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as Atom from "effect/reactivity/Atom";
import { msg, useMessages } from "gt-react";

import { useComposerDraftStore } from "../composerDraftStore";
import { newThreadWorkspace } from "../lib/retargetDraftWorkspace";
import { newMessageId, newThreadId } from "../lib/utils";
import {
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProject, readThreadShell } from "../state/entities";
import { environmentServerConfigsAtom } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { environmentThreadDetails, threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { vcsEnvironment } from "../state/vcs";
import { DEFAULT_INTERACTION_MODE, type Project, type Thread } from "../types";
import { ensureWorktreeLayoutApproved } from "../worktreeLayoutApproval";
import { readWorktreeBaseBranch } from "../worktreeRepositoryChoiceStore";
import { resolveDefaultWorktreeBaseBranch } from "./BranchToolbar.logic";
import { resolveCompatibleRuntimeMode } from "./chat/runtimeModeConfig";

const NO_REQUESTS = Atom.make<PendingThreadRequests | null>(null);

// Shells identify the pending request, but its question lives in the thread detail.
function requestAtom(thread: Thread) {
  const request = thread.source.pendingRuntimeRequest;
  return request?.kind === "user_input" && !request.userOnly
    ? environmentThreadDetails.pendingRequestsAtom(scopeThreadRef(thread.environmentId, thread.id))
    : NO_REQUESTS;
}

const openThread = { action: "open", question: null, requestId: null } as const;

export function missionControlAction(thread: Thread, pending: PendingThreadRequests | null) {
  if (thread.archivedAt || thread.deletedAt || threadHandoffClosesComposer(thread.handoff)) {
    return openThread;
  }
  const request = thread.source.pendingRuntimeRequest;
  if (request || resolveThreadRequest(thread)) {
    if (request?.kind !== "user_input" || request.userOnly || thread.hasPendingApprovals) {
      return openThread;
    }
    const input = pending?.userInputs.find((candidate) => candidate.requestId === request.id);
    const question = input?.questions[0];
    if (
      !input ||
      !question ||
      input.responseCapability === "not_resumable" ||
      input.questions.length !== 1 ||
      question.multiSelect ||
      (question.allowCustomAnswer === false && !question.options.length)
    ) {
      return { ...openThread, question: question?.question ?? null };
    }
    return {
      action: "answer",
      question: question.question,
      requestId: request.id,
      input,
      choices: question.allowCustomAnswer === false ? question.options : undefined,
    } as const;
  }
  return {
    action: threadRuntimeIsActive(thread.runtime) ? "queue" : "send",
    question: null,
    requestId: null,
  } as const;
}

export function useMissionControlAction(thread: Thread) {
  const allowed = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const pending = useAtomValue(allowed ? requestAtom(thread) : NO_REQUESTS);
  return allowed ? missionControlAction(thread, pending) : openThread;
}

export function useCanStartMissionThread(project: Project | undefined) {
  return useEnvironmentScope(project?.environmentId ?? null, AuthOrchestrationOperateScope);
}

function userMessage(text: string) {
  return { messageId: newMessageId(), role: "user" as const, text, attachments: [] };
}

export function useMissionControlActions() {
  const m = useMessages();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const answer = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });

  async function sendPrompt(thread: Thread, text: string, requestId: RuntimeRequestId | null) {
    const { environmentId, id: threadId } = thread;
    const current = readThreadShell(scopeThreadRef(environmentId, threadId));
    const target = current
      ? missionControlAction(current, appAtomRegistry.get(requestAtom(current)))
      : openThread;
    if (
      !current ||
      target.action === "open" ||
      target.requestId !== requestId ||
      (requestId !== null && current.runtime?.activeRunId !== thread.runtime?.activeRunId)
    ) {
      throw new Error(
        m(msg("Sending is unavailable right now. Finish the current action, then send.")),
      );
    }
    if (target.action === "answer") {
      const { questions } = target.input;
      const answers = buildPendingUserInputAnswers(questions, {
        [questions[0]!.id]: target.choices
          ? { selectedOptionValues: [text] }
          : { customAnswer: text },
      });
      if (!answers) throw new Error(m(msg("Failed to submit user input.")));
      const response = await answer({
        environmentId,
        input: { threadId, requestId: target.requestId, answers },
      });
      if (response._tag === "Failure") throw squashAtomCommandFailure(response);
      return;
    }
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message: userMessage(text),
        runtimeMode: current.runtimeMode,
        interactionMode: current.interactionMode,
        modelSelection: current.modelSelection,
        dispatchMode: target.action === "queue" ? "queue" : "start",
      },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  }

  async function startThread(destination: Project, text: string) {
    const { environmentId, id: projectId } = destination;
    const ref = scopeProjectRef(environmentId, projectId);
    const workspace = await newThreadWorkspace(ref);
    const project = readProject(ref);
    const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
    if (!project) throw new Error(m(msg("This project is no longer available.")));
    if (!config) throw new Error(m(msg("The environment is not connected.")));
    const { settings, providers } = config;
    const defaults = resolveProjectSettings(settings, projectId, project).settings;
    const entries = providerInstanceEntriesFor(providers, settings, projectId);
    const { stickyActiveProvider, stickyModelSelectionByProvider } =
      useComposerDraftStore.getState();
    const sticky =
      stickyActiveProvider &&
      entries.some(
        (entry) => entry.instanceId === stickyActiveProvider && entry.enabled && entry.isAvailable,
      )
        ? stickyModelSelectionByProvider[stickyActiveProvider]
        : null;
    const { selection } = resolveNewThreadModelSelection({
      defaultSelection:
        defaults.defaultModelSelection ??
        sticky ??
        resolveProjectDefaultProviderModelSelection(providers, settings, projectId),
      fallbackSelection: settings.fallbackModelSelection ?? null,
      providers,
      settings,
      projectId,
      now: Date.now(),
    });
    const provider = entries.find((entry) => entry.instanceId === selection?.instanceId);
    if (!selection || !provider?.enabled || !provider.isAvailable) {
      throw new Error(m(msg("No provider available")));
    }
    const { mode, modes } = resolveCompatibleRuntimeMode(
      defaults.defaultRuntimeMode,
      provider.snapshot.supportedRuntimeModes,
    );
    const runtimeMode = clampManagedRuntimeMode(config.managedPolicy, mode, modes);
    if (!runtimeMode || isRuntimeModeAbove(runtimeMode, defaults.defaultRuntimeMode)) {
      throw new Error(m(msg("No provider available")));
    }
    const settingsForTurn = {
      modelSelection: selection,
      runtimeMode,
      interactionMode: DEFAULT_INTERACTION_MODE,
    };
    const worktree =
      workspace.envMode === "worktree" && !isScratchProject(project, config.scratchWorkspaceRoot);
    let baseBranch: string | null = null;
    if (worktree) {
      const refs = await runAtomCommand(
        appAtomRegistry,
        vcsEnvironment.readRefs,
        { environmentId, input: { cwd: project.workspaceRoot, limit: 2 } },
        { reportFailure: false },
      );
      if (refs._tag === "Success") baseBranch = resolveDefaultWorktreeBaseBranch(refs.value.refs);
      const approval = await ensureWorktreeLayoutApproved({
        environmentId,
        projectId,
        projectTitle: project.title,
      });
      if (approval.status === "cancelled") throw new Error(m(msg("Worktree setup cancelled")));
      if (approval.status === "blocked") throw new Error(approval.message);
    }
    const message = userMessage(text);
    const title = deriveThreadTitleSeed(message, m);
    const plainProjectBaseBranch = readWorktreeBaseBranch(project);
    const createdAt = new Date().toISOString();
    const threadId = newThreadId();
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message,
        titleSeed: title,
        createdAt,
        ...settingsForTurn,
        bootstrap: {
          createThread: {
            projectId,
            title,
            ...settingsForTurn,
            branch: baseBranch,
            worktreePath: null,
            createdAt,
          },
          ...(worktree
            ? {
                prepareWorktree: {
                  projectCwd: project.workspaceRoot,
                  ...(baseBranch
                    ? { baseBranch }
                    : plainProjectBaseBranch
                      ? { plainProjectBaseBranch }
                      : {}),
                  startFromOrigin: workspace.startFromOrigin,
                },
                runSetupScript: true,
              }
            : {}),
        },
      },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    return threadKey({ environmentId, threadId });
  }

  return { sendPrompt, startThread };
}
