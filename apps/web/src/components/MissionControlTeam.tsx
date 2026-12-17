import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import {
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { visibilityParentKey } from "@t3tools/client-runtime/state/threads";
import { isDelegatedAppThread } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { part, plural, useGT, useMessages } from "gt-react";

import { useNowMinute } from "../hooks/useNowMinute";
import { cn } from "../lib/utils";
import { formatElapsedDurationLabel, formatRelativeTimeLabel } from "../timestampFormat";
import type { Thread } from "../types";
import {
  missionThreadKey,
  useMissionSummaries,
  type MissionControlItem,
  type MissionGroups,
} from "./missionControlData";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

type Translate = ReturnType<typeof useGT>;

const parentKeyOf = (thread: Thread) =>
  visibilityParentKey(thread.environmentId, {
    lineage: thread.lineage,
    delegatedFrom: thread.delegatedFrom ?? undefined,
  });

const isTeamMember = ({ lineage, delegatedFrom }: Thread) =>
  !lineage.sideChat &&
  lineage.relationshipToParent !== "fork" &&
  isDelegatedAppThread({ lineage, delegatedFrom: delegatedFrom ?? undefined });

/**
 * The parent's delegated agents, each listed after the agent that delegated it. A side chat or
 * fork is not a team member, and neither is anything under one.
 */
export function missionTeamAgents(
  parent: Thread,
  family: MissionGroups | undefined,
): MissionControlItem[] {
  if (!family) return [];
  const byParent = new Map<string, MissionControlItem[]>();
  for (const item of [...family.working, ...family.recent, ...family.older]) {
    const key = isTeamMember(item.thread) ? parentKeyOf(item.thread) : null;
    if (key === null) continue;
    const siblings = byParent.get(key);
    if (siblings) siblings.push(item);
    else byParent.set(key, [item]);
  }
  const team: MissionControlItem[] = [];
  const seen = new Set<string>();
  const visit = (key: string) => {
    seen.add(key);
    for (const item of byParent.get(key) ?? []) {
      const childKey = missionThreadKey(item.thread);
      if (seen.has(childKey)) continue;
      team.push(item);
      visit(childKey);
    }
  };
  visit(missionThreadKey(parent));
  return team;
}

const AVATAR_TONES = [
  "bg-sky-500/15 text-sky-600 dark:text-sky-300",
  "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
  "bg-amber-500/15 text-amber-600 dark:text-amber-300",
  "bg-violet-500/15 text-violet-600 dark:text-violet-300",
  "bg-pink-500/15 text-pink-600 dark:text-pink-300",
  "bg-teal-500/15 text-teal-600 dark:text-teal-300",
];
const AVATAR_BODIES = [
  "M7 0h2v2H7zM7 2h1v2H7zM3 4h10v1h1v2h2v5h-2v2H2v-2H0V7h2V5h1zM4 14h2v2H4zM10 14h2v2h-2z",
  "M2 2h2v2H2zM12 2h2v2h-2zM4 4h8v2h2v3h1V7h1v5h-2v-1h-1v2h-1v2h-2v-2H6v2H4v-2H3v-2H2v1H0V7h1v2h1V6h2z",
  "M5 2h6v1h2v2h1v2h2v5h-2v-2h-1v3h-1v2h-2v-2H9v2H7v-2H6v2H4v-2H3v-3H2v2H0V7h2V5h1V3h2z",
  "M1 2h2v1h2v1h6V3h2V2h2v9h-2v2h-2v2H5v-2H3v-2H1z",
];

export function MissionAvatar({ thread, size = 28 }: { thread: Thread; size?: number }) {
  let seed = 0;
  for (const char of missionThreadKey(thread))
    seed = (Math.imul(seed, 31) + char.charCodeAt(0)) | 0;
  seed >>>= 0;
  const shape = seed % AVATAR_BODIES.length;
  const wide = shape === 3;
  return (
    <span
      aria-hidden
      className={cn(
        "inline-grid shrink-0 place-items-center rounded-md",
        AVATAR_TONES[(seed >>> 2) % AVATAR_TONES.length],
      )}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 16 16" className="size-[83%]" shapeRendering="crispEdges">
        <path fill="currentColor" d={AVATAR_BODIES[shape]} />
        <path
          className="fill-foreground"
          d={wide ? "M2 6h5v1h2V6h5v5H9v-1H7v1H2z" : "M3 7h1V6h8v1h1v4H3z"}
        />
        <path
          className="fill-background"
          d={wide ? "M4 7h2v3H4zM10 7h2v3h-2z" : "M5 7h2v3H5zM9 7h2v3H9z"}
        />
      </svg>
    </span>
  );
}

function describeStatus(
  gt: Translate,
  status: ThreadListStatus,
  thread: Thread,
  completed: boolean,
) {
  const muted = { tone: "text-muted-foreground", dot: "bg-muted-foreground" };
  const info = { tone: "text-info-foreground", dot: "bg-info" };
  const warning = { tone: "text-warning-foreground", dot: "bg-warning" };
  const danger = { tone: "text-destructive-foreground", dot: "bg-destructive" };
  switch (status) {
    case "approval":
      return { ...warning, label: gt`Needs approval` };
    case "input":
    case "action":
    case "request":
      return { ...warning, label: gt`Needs input` };
    case "failed":
      return { ...danger, label: gt`Failed` };
    case "limited":
      return { ...danger, label: gt`Usage limit reached` };
    case "preparing":
    case "working":
      return { ...info, label: gt`Working` };
    case "waiting":
      return { ...info, label: gt({ context: "agent status" })`Waiting` };
    case "connecting":
      return { ...muted, label: gt`Connecting` };
    case "reconnecting":
      return { ...muted, label: gt`Reconnecting` };
    case "offline":
      return { ...muted, label: gt`Offline` };
    case "ready":
      if (completed)
        return { tone: "text-success-foreground", dot: "bg-success", label: gt`Completed` };
      return {
        ...muted,
        label: thread.latestRun ? gt`Stopped` : gt({ context: "agent status" })`Idle`,
      };
  }
}

function Status({ status }: { status: ReturnType<typeof describeStatus> }) {
  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap",
        status.tone,
      )}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", status.dot)} />
      <span className="truncate">{status.label}</span>
    </span>
  );
}

function UnreadDot() {
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt`Unread result`}
      className="size-2 shrink-0 rounded-full bg-info"
    />
  );
}

interface Tree {
  readonly children: ReadonlyMap<string, readonly MissionControlItem[]>;
  readonly selectedKey: string;
  readonly now: number;
  readonly onSelect: (child?: Thread) => void;
}

const nodeClass =
  "cursor-pointer border bg-card text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:border-ring aria-pressed:bg-accent";

function MemberCard({ item, tree }: { item: MissionControlItem; tree: Tree }) {
  const gt = useGT();
  const m = useMessages();
  const { thread, status, timestamp, unread, summary } = item;
  const live = status === "preparing" || status === "working" || status === "waiting";
  return (
    <button
      type="button"
      data-link-hint-target
      aria-pressed={missionThreadKey(thread) === tree.selectedKey}
      onClick={() => tree.onSelect(thread)}
      className={cn(nodeClass, "flex w-full min-w-0 flex-col gap-2 rounded-lg p-2.5 shadow-xs")}
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        <MissionAvatar thread={thread} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn("truncate text-sm", unread ? "font-semibold" : "font-medium")}
              dir="auto"
            >
              {formatSubagentDisplayTitle(thread.title)}
            </span>
            {unread && <UnreadDot />}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {formatModelSlugName(thread.modelSelection.model)}
          </span>
        </span>
      </span>
      {summary && (
        <span className="line-clamp-2 text-xs wrap-anywhere text-secondary-label" dir="auto">
          {summary}
        </span>
      )}
      <span className="mt-auto flex w-full min-w-0 items-center gap-2">
        <Status status={describeStatus(gt, status, thread, item.completed)} />
        <time
          className="ms-auto shrink-0 text-xs text-muted-foreground tabular-nums"
          dateTime={timestamp}
        >
          {live
            ? formatElapsedDurationLabel(timestamp, tree.now, m)
            : formatRelativeTimeLabel(timestamp, tree.now, m)}
        </time>
      </span>
    </button>
  );
}

function SubAgents({ owner, tree, className }: { owner: string; tree: Tree; className: string }) {
  const gt = useGT();
  const items = tree.children.get(owner);
  if (!items) return null;
  return (
    <ol className={className}>
      {items.map((item) => {
        const key = missionThreadKey(item.thread);
        const status = describeStatus(gt, item.status, item.thread, item.completed);
        return (
          <li
            key={key}
            className="relative ps-3 before:absolute before:inset-y-0 before:start-0 before:border-s before:border-muted-foreground/35 last:before:bottom-auto last:before:h-4.5 after:absolute after:start-0 after:top-4.5 after:w-2.5 after:border-t after:border-muted-foreground/35"
          >
            <button
              type="button"
              data-link-hint-target
              aria-pressed={key === tree.selectedKey}
              onClick={() => tree.onSelect(item.thread)}
              className={cn(
                nodeClass,
                "mt-1 flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-xs",
              )}
            >
              <MissionAvatar thread={item.thread} size={18} />
              <span
                className={cn("min-w-0 flex-1 truncate", item.unread && "font-semibold")}
                dir="auto"
              >
                {formatSubagentDisplayTitle(item.thread.title)}
              </span>
              {item.unread && <UnreadDot />}
              <SharedTooltipTrigger
                label={status.label}
                render={
                  <span
                    role="img"
                    aria-label={status.label}
                    className={cn("size-1.5 shrink-0 rounded-full", status.dot)}
                  />
                }
              />
            </button>
            <SubAgents owner={key} tree={tree} className="ms-3.5" />
          </li>
        );
      })}
    </ol>
  );
}

export function MissionControlTeam({
  parent,
  agents,
  selected,
  onSelect,
}: {
  parent: Thread;
  agents: readonly MissionControlItem[];
  selected: Thread | undefined;
  onSelect: (child?: Thread) => void;
}) {
  const gt = useGT();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const leadKey = missionThreadKey(parent);
  const withSummary = useMissionSummaries(agents, [], []);
  const children = new Map<string, MissionControlItem[]>();
  for (const item of agents) {
    const key = parentKeyOf(item.thread);
    if (key === null) continue;
    const member = withSummary(item);
    const siblings = children.get(key);
    if (siblings) siblings.push(member);
    else children.set(key, [member]);
  }
  const tree: Tree = {
    children,
    selectedKey: selected ? missionThreadKey(selected) : leadKey,
    now,
    onSelect,
  };
  const roots = children.get(leadKey) ?? [];
  const count = agents.length;
  const leadStatus = describeStatus(
    gt,
    resolveThreadListRowStatus(parent),
    parent,
    parent.latestRun?.status === "completed",
  );
  return (
    <section
      aria-label={gt`Delegated tasks`}
      className="relative overflow-hidden rounded-xl border bg-muted/30 px-3 pt-2.5 pb-3"
    >
      <p className="mb-2 text-xs text-muted-foreground">
        {gt`${plural({ count }, { one: part`${{ count }} subagent`, other: part`${{ count }} subagents` })}`}
      </p>
      <div className="flex flex-col items-center">
        <button
          type="button"
          data-link-hint-target
          aria-pressed={tree.selectedKey === leadKey}
          onClick={() => onSelect()}
          className={cn(
            nodeClass,
            "flex max-w-full min-w-0 items-center gap-3 rounded-lg px-3 py-2 shadow-xs",
          )}
        >
          <MissionAvatar thread={parent} size={30} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium" dir="auto">
              {parent.title}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {gt`Lead · ${{ model: formatModelSlugName(parent.modelSelection.model) }}`}
            </span>
          </span>
          <span className="shrink-0 border-s ps-3">
            <Status status={leadStatus} />
          </span>
        </button>
        {roots.length > 0 && (
          <span aria-hidden className="h-4 border-s border-muted-foreground/35" />
        )}
      </div>
      {roots.length > 0 && (
        <ol className="flex justify-center-safe overflow-x-auto pb-1">
          {roots.map((item) => {
            const key = missionThreadKey(item.thread);
            return (
              <li
                key={key}
                className="relative flex max-w-64 min-w-40 flex-1 flex-col px-1 pt-4 before:absolute before:inset-x-0 before:top-0 before:border-t before:border-muted-foreground/35 first:before:start-1/2 last:before:end-1/2 after:absolute after:start-1/2 after:top-0 after:h-4 after:border-s after:border-muted-foreground/35"
              >
                <MemberCard item={item} tree={tree} />
                <SubAgents owner={key} tree={tree} className="ms-5" />
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
