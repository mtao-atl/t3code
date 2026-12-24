import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import {
  arrayElementsEqual,
  parseThreadKey,
  projectKey,
  threadKey,
} from "@t3tools/client-runtime/state/entities";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import {
  filterVisibleThreadListThreads,
  resolveOlderSettledScopes,
} from "@t3tools/client-runtime/state/thread-list";
import { selectLatestSubagentsByChildThread } from "@t3tools/client-runtime/state/thread-relationships";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { partitionProjectionSubagents } from "@t3tools/client-runtime/state/thread-subagents";
import { visibilityParentKey } from "@t3tools/client-runtime/state/threads";
import { workflowOneLine } from "@t3tools/client-runtime/workflows";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  THREAD_RUN_EXCERPT_BATCH_SIZE,
  isOrchestrationV2WorkActive,
  orchestrationV2SubagentDisplayStatus,
  OrchestrationV2Subagent,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { useNowMinute } from "../hooks/useNowMinute";
import { useProjects, useQuietThreadShells, useServerConfigs } from "../state/entities";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import { environmentQueryDataAtom } from "../state/query";
import { environmentThreadDetails, environmentThreadShells } from "../state/threads";
import type { Project, Thread } from "../types";
import { useUiStateStore, type UiThreadState } from "../uiStateStore";
import { resolveThreadLastVisitedAt } from "./Sidebar.logic";

export interface MissionControlItem {
  readonly thread: Thread;
  readonly project: Project;
  readonly status: ThreadListStatus;
  readonly completed: boolean;
  readonly unread: boolean;
  readonly timestamp: string;
  readonly timestampMs: number;
  readonly summary: string | null;
}

const priority: Partial<Record<ThreadListStatus, number>> = {
  input: 0,
  approval: 0,
  action: 0,
  request: 0,
  failed: 1,
  limited: 1,
  preparing: 2,
  working: 2,
};

function newestFirst(a: MissionControlItem, b: MissionControlItem) {
  return b.timestampMs - a.timestampMs;
}

export const missionThreadKey = (thread: Thread) =>
  threadKey({ environmentId: thread.environmentId, threadId: thread.id });

export const missionProjectKey = (project: Project) =>
  scopedProjectKey(scopeProjectRef(project.environmentId, project.id));

function indexMissionChildren(threads: readonly Thread[]) {
  const byParent = new Map<string, Thread[]>();
  for (const thread of threads) {
    if (thread.archivedAt || thread.deletedAt) continue;
    const parent = visibilityParentKey(thread.environmentId, {
      lineage: thread.lineage,
      delegatedFrom: thread.delegatedFrom ?? undefined,
    });
    if (parent === null || parent === missionThreadKey(thread)) continue;
    const children = byParent.get(parent);
    if (children) children.push(thread);
    else byParent.set(parent, [thread]);
  }
  return byParent;
}

export type MissionGroups = ReturnType<typeof groupThreads>;

function groupThreads(
  threads: readonly Thread[],
  byProject: ReadonlyMap<string, Project>,
  now: number,
  options: {
    localVisits: UiThreadState["threadLastVisitedAtById"];
    parentActivity?: ReadonlyMap<string, "working" | "recent">;
    nativeChildren?: ReadonlyMap<string, OrchestrationV2Subagent>;
  },
) {
  const working: MissionControlItem[] = [];
  const recent: MissionControlItem[] = [];
  const older: MissionControlItem[] = [];
  let unreadSideChats = 0;
  for (const thread of threads) {
    const project = byProject.get(projectKey(thread));
    if (!project || thread.deletedAt !== null) continue;
    let status = resolveThreadListRowStatus(thread);
    const run = thread.latestRun;
    // Provider-native children have no run. Their parent records the result and finish time.
    const agent = !run ? options.nativeChildren?.get(missionThreadKey(thread)) : undefined;
    const agentStatus = agent && orchestrationV2SubagentDisplayStatus(agent);
    if (status === "ready" && agentStatus) {
      if (agentStatus === "failed") status = "failed";
      else if (isOrchestrationV2WorkActive(agentStatus)) status = "working";
    }
    const completedAt =
      run?.completedAt ?? (agent?.completedAt && DateTime.formatIso(agent.completedAt));
    const timestamp =
      thread.pendingUserInputAt ??
      resolveThreadWorkingStartedAt(thread) ??
      completedAt ??
      run?.startedAt ??
      run?.requestedAt ??
      thread.updatedAt;
    const completed = (run?.status ?? agentStatus) === "completed";
    const summary = agent?.result || agent?.progress || null;
    const since = toServerClock(thread.environmentId, now) - 86_400_000;
    const timestampMs = Date.parse(timestamp);
    const recentRun =
      completedAt && (completedAt === timestamp ? timestampMs : Date.parse(completedAt)) > since;
    let unread = false;
    if (completed && status === "ready" && completedAt) {
      const lastVisitedAt = resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        options.localVisits[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
      );
      unread = run
        ? hasUnseenCompletion({ latestRun: run, source: thread.source, lastVisitedAt })
        : !lastVisitedAt ||
          // A native child's parent can report completion after the child's last viewable update.
          Date.parse(lastVisitedAt) <
            Math.min(Date.parse(completedAt), Date.parse(thread.updatedAt));
    }
    if (unread && thread.lineage.sideChat) unreadSideChats++;
    const item = { thread, project, timestamp, timestampMs, status, completed, unread, summary };
    const retiredFailure =
      (status === "failed" || status === "limited") &&
      (thread.settledOverride === "settled" || (completedAt && !recentRun));
    const activity = options.parentActivity?.get(missionThreadKey(thread));
    if ((status !== "ready" && !retiredFailure) || activity === "working") working.push(item);
    else if (unread || recentRun || activity === "recent") recent.push(item);
    else older.push(item);
  }
  working.sort(
    (a, b) => (priority[a.status] ?? 3) - (priority[b.status] ?? 3) || newestFirst(a, b),
  );
  return {
    working,
    recent: recent.sort(newestFirst),
    older: older.sort(newestFirst),
    unreadSideChats,
  };
}

// Never subscribe to full conversations for a list. Only in-flight batches need a
// periodic refresh, and they unmount when the dashboard closes or the run ends.
const liveExcerpts = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "mission-control:live",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadLinkMetadata,
  refreshIntervalMs: 15_000,
  idleTtlMs: 0,
});
const finishedExcerpts = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "mission-control:finished",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadLinkMetadata,
  staleTimeMs: Number.POSITIVE_INFINITY,
  idleTtlMs: 60_000,
});

interface ExcerptBatch {
  readonly environmentId: EnvironmentId;
  readonly live: boolean;
  readonly runs: readonly [ThreadId, RunId][];
}

function batches(items: readonly MissionControlItem[], live: boolean) {
  const result: ExcerptBatch[] = [];
  const current = new Map<EnvironmentId, [ThreadId, RunId][]>();
  for (const { thread } of items) {
    const { environmentId, id } = thread;
    const runId = thread.runtime?.activeRunId ?? thread.latestRun?.runId;
    if (!runId) continue;
    let runs = current.get(environmentId);
    if (!runs || runs.length === THREAD_RUN_EXCERPT_BATCH_SIZE) {
      runs = [];
      result.push({ environmentId, live, runs });
      current.set(environmentId, runs);
    }
    runs.push([id, runId]);
  }
  return result;
}

const runExcerptsAtom = Atom.family((key: string) => {
  const requests = JSON.parse(key) as readonly ExcerptBatch[];
  return Atom.make((get) => {
    const result = new Map<string, string>();
    for (const { environmentId, live, runs } of requests) {
      const query = live ? liveExcerpts : finishedExcerpts;
      const input = { threadIds: runs.map(([id]) => id), runExcerptIds: Object.fromEntries(runs) };
      const data = get(environmentQueryDataAtom(query({ environmentId, input })));
      for (const threadId of input.threadIds) {
        const text = data?.[threadId]?.runExcerpt;
        if (text) result.set(threadKey({ environmentId, threadId }), workflowOneLine(text) || text);
      }
    }
    return result;
  });
});

function familyThreads(
  key: string,
  directChildren: ReadonlyMap<string, Thread[]>,
  rolledBack?: { environmentId: EnvironmentId; ids: ReadonlySet<ThreadId> },
) {
  const direct = directChildren.get(key);
  if (!direct) return [];
  // Nested agents have no top-level row of their own. Keep them with their listed ancestor.
  const children: Thread[] = [];
  const queue = [...direct];
  const seen = new Set([key]);
  for (const child of queue) {
    const childKey = missionThreadKey(child);
    if (seen.has(childKey)) continue;
    seen.add(childKey);
    if (rolledBack?.environmentId === child.environmentId && rolledBack.ids.has(child.id)) continue;
    children.push(child);
    const descendants = directChildren.get(childKey);
    if (descendants) queue.push(...descendants);
  }
  return children;
}

const missionChildrenAtom = Atom.make((get) =>
  indexMissionChildren(get(environmentThreadShells.quietThreadShellsAtom)),
);

// Keep unrelated thread updates from invalidating the open chat's side pane.
const missionFamilyAtom = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  const agents = Atom.make((get) =>
    partitionProjectionSubagents(get(environmentThreadDetails.quietThreadAtom(ref))?.projection),
  );
  const family = Atom.make((get) => {
    const index = get(missionChildrenAtom);
    if (!index.has(key)) return undefined;
    const { eligible, rolledBackOnlyChildThreadIds } = get(agents);
    const children = familyThreads(key, index, {
      environmentId: ref.environmentId,
      ids: rolledBackOnlyChildThreadIds,
    });
    return { children, eligible };
  });
  return Atom.withEquality(
    family,
    (a, b) =>
      a === b ||
      (!!a &&
        !!b &&
        arrayElementsEqual(a.children, b.children) &&
        arrayElementsEqual(a.eligible, b.eligible)),
  );
});

export function useMissionThreadGroups(parent: Thread) {
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const family = useAtomValue(missionFamilyAtom(missionThreadKey(parent)));
  const projects = useProjects();
  const localVisits = useUiStateStore((state) => state.threadLastVisitedAtById);
  if (!family?.children.length) return undefined;
  const { children, eligible } = family;
  const nativeChildren = new Map<string, OrchestrationV2Subagent>();
  for (const [threadId, agent] of selectLatestSubagentsByChildThread(eligible)) {
    if (agent.origin === "provider_native")
      nativeChildren.set(threadKey({ environmentId: parent.environmentId, threadId }), agent);
  }
  const byProject = new Map(
    projects.map((p) => [projectKey({ environmentId: p.environmentId, projectId: p.id }), p]),
  );
  return groupThreads(children, byProject, now, { nativeChildren, localVisits });
}

export function useMissionControlData(input: {
  readonly filterKey: string | null;
  readonly olderExpanded: boolean;
  readonly olderLimit: number;
}) {
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const projects = useProjects().filter((p) => !p.archivedAt);
  const filteredProject = projects.find((p) => missionProjectKey(p) === input.filterKey);
  const scopedProjects = filteredProject ? [filteredProject] : projects;
  const configs = useServerConfigs();
  const threads = useQuietThreadShells();
  const localVisits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const byProject = new Map(
    projects.map((p) => [projectKey({ environmentId: p.environmentId, projectId: p.id }), p]),
  );
  const parents = filterVisibleThreadListThreads(threads).filter((thread) => !thread.delegatedFrom);
  const visible = filteredProject
    ? parents.filter((thread) => byProject.get(projectKey(thread)) === filteredProject)
    : parents;
  const directChildren = useAtomValue(missionChildrenAtom);
  const childrenByParent = new Map<string, MissionGroups>();
  const parentActivity = new Map<string, "working" | "recent">();
  for (const parent of visible) {
    const key = missionThreadKey(parent);
    const children = familyThreads(key, directChildren);
    if (!children.length) continue;
    const family = groupThreads(children, byProject, now, { localVisits });
    childrenByParent.set(key, family);
    if (family.working.length > 0) parentActivity.set(key, "working");
    else if (family.unreadSideChats > 0) parentActivity.set(key, "recent");
  }
  const groups = groupThreads(visible, byProject, now, { parentActivity, localVisits });
  const unread: MissionControlItem[] = [];
  const recentlyRead: MissionControlItem[] = [];
  for (const item of groups.recent) {
    if (item.unread) unread.push(item);
    else recentlyRead.push(item);
  }
  const shelf = useOlderSettledShelf({
    scopes: resolveOlderSettledScopes({
      environmentIds: [...configs.keys()],
      projectRefs: scopedProjects.map((p) => ({ environmentId: p.environmentId, projectId: p.id })),
    }),
    expanded: input.olderExpanded,
    visibleCount: input.olderLimit,
  });
  const older = input.olderExpanded
    ? groups.older.filter((item) => shelf.isListed(item.thread)).slice(0, input.olderLimit)
    : [];
  const olderFailed = useOlderSettledShelfGrowth(
    shelf,
    older.map((item) => item.thread),
  );
  return {
    groups: { ...groups, older },
    unread,
    recentlyRead,
    olderCount: groups.older.length + shelf.unloadedCount(visible),
    olderFailed,
    olderLoading: shelf.loading,
    retryOlder: shelf.retry,
    projects,
    scopedProjects,
    filteredProject,
    childrenByParent,
    now,
  };
}

export function useMissionSummaries(
  working: readonly MissionControlItem[],
  recent: readonly MissionControlItem[],
  older: readonly MissionControlItem[],
) {
  const configs = useServerConfigs();
  const supported = (batch: ExcerptBatch) =>
    configs.get(batch.environmentId)?.threadLinkMetadata === true;
  const requests = [
    ...batches(
      working.filter(({ thread }) => thread.latestRun?.completedAt === null),
      true,
    ),
    ...batches(
      working.filter(({ thread }) => thread.latestRun?.completedAt != null),
      false,
    ),
    ...batches(recent, false),
    ...batches(older, false),
  ].filter(supported);
  const excerpts = useAtomValue(runExcerptsAtom(JSON.stringify(requests)));
  function withSummary(item: MissionControlItem): MissionControlItem {
    const { thread, status } = item;
    const error = thread.latestRun?.status === "failed" ? thread.runtime?.lastError : null;
    const task = thread.pendingBackgroundTasks.find((task) => task.description)?.description;
    const text =
      error ||
      (status === "waiting" && task) ||
      excerpts.get(missionThreadKey(thread)) ||
      item.summary ||
      task ||
      (thread.source.latestVisibleMessage?.role === "assistant"
        ? thread.source.latestVisibleMessage.text
        : null);
    return { ...item, summary: text?.replace(/\s+/gu, " ").trim().slice(0, 280) || null };
  }
  return withSummary;
}
