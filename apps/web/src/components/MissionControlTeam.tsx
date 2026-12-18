import { threadKey } from "@t3tools/client-runtime/state/entities";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { visibilityParentKey } from "@t3tools/client-runtime/state/threads";
import { isDelegatedAppThread, type ScopedThreadRef } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { useGT, useMessages } from "gt-react";
import { MessageSquareIcon, SearchIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../hooks/useNowMinute";
import { cn } from "../lib/utils";
import { formatElapsedDurationLabel, formatRelativeTimeLabel } from "../timestampFormat";
import type { Thread } from "../types";
import { ThreadSubagentsPanel } from "./chat/ThreadSubagentsPanel";
import {
  missionThreadKey,
  useMissionSummaries,
  type MissionControlItem,
  type MissionGroups,
} from "./missionControlData";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { InputGroup, InputGroupAddon } from "./ui/input-group";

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

export function MissionAgentCard({
  item,
  now,
  parent,
  compact = false,
  onSelect,
}: {
  item: MissionControlItem;
  now: number;
  parent?: Thread | undefined;
  compact?: boolean;
  onSelect: (thread: Thread) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread, status, timestamp, unread, summary } = item;
  const live = status === "preparing" || status === "working" || status === "waiting";
  const side = thread.lineage.sideChat;
  const state = <Status status={describeStatus(gt, status, thread, item.completed)} />;
  const time = (
    <time
      className="ms-auto shrink-0 text-xs text-muted-foreground tabular-nums"
      dateTime={timestamp}
    >
      {live
        ? formatElapsedDurationLabel(timestamp, now, m)
        : formatRelativeTimeLabel(timestamp, now, m)}
    </time>
  );
  return (
    <button
      type="button"
      data-link-hint-target
      onClick={() => onSelect(thread)}
      className={cn(
        "flex w-full min-w-0 cursor-pointer flex-col text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        compact ? "gap-0.5 rounded-md px-3 py-2" : "gap-2 rounded-xl border bg-card p-4",
      )}
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        {side ? (
          <MessageSquareIcon className="h-4 w-7 shrink-0 text-muted-foreground" />
        ) : (
          <MissionAvatar thread={thread} size={compact ? 28 : 36} />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                "min-w-0",
                compact ? "line-clamp-2 text-sm wrap-anywhere" : "truncate text-base",
                unread ? "font-semibold" : "font-medium",
              )}
              dir="auto"
            >
              {side ? thread.title : formatSubagentDisplayTitle(thread.title)}
            </span>
            {unread && <UnreadDot />}
            {compact && time}
          </span>
          <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="truncate">
              {formatModelSlugName(thread.modelSelection.model)}
              {parent && (
                <> · {gt`Part of ${{ thread: formatSubagentDisplayTitle(parent.title) }}`}</>
              )}
            </span>
            {compact && state}
          </span>
        </span>
      </span>
      {summary && (
        <span
          className={cn(
            "text-xs wrap-anywhere text-secondary-label",
            compact ? "line-clamp-1 ps-9" : "line-clamp-2",
          )}
          dir="auto"
        >
          {summary}
        </span>
      )}
      {!compact && (
        <span className="mt-auto flex w-full min-w-0 items-center gap-2">
          {state}
          {time}
        </span>
      )}
    </button>
  );
}

function ThreadSearch({
  count,
  query,
  setQuery,
}: {
  count: number;
  query: string;
  setQuery: (value: string) => void;
}) {
  const gt = useGT();
  if (count <= 6 && !query) return null;
  return (
    <div className="px-3 pt-3">
      <InputGroup>
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <Input
          type="search"
          size="compact"
          unstyled
          aria-label={gt`Search`}
          placeholder={gt`Search`}
          value={query}
          onValueChange={setQuery}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.stopPropagation();
              if (query) setQuery("");
              else event.currentTarget.blur();
            }
          }}
        />
        {query && (
          <InputGroupAddon align="inline-end">
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Clear search`}
              onClick={() => setQuery("")}
            >
              <XIcon />
            </Button>
          </InputGroupAddon>
        )}
      </InputGroup>
    </div>
  );
}

export function MissionAgents({
  items,
  threadRef,
}: {
  items: readonly MissionControlItem[];
  threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const unread = new Set(
    items.filter((item) => item.unread).map((item) => missionThreadKey(item.thread)),
  );
  const dot = <UnreadDot />;
  return (
    <section aria-label={gt`Delegated tasks`} className="flex min-h-0 flex-1 flex-col">
      <ThreadSearch count={items.length} query={query} setQuery={setQuery} />
      <ThreadSubagentsPanel
        threadRef={threadRef}
        picker={{
          search: query.trim().toLocaleLowerCase(),
          badge: (ref) => (unread.has(threadKey(ref)) ? dot : null),
        }}
      />
    </section>
  );
}

export function MissionThreadList({
  items,
  groups,
  label,
  onSelect,
}: {
  items: readonly MissionControlItem[];
  groups: MissionGroups;
  label: string;
  onSelect: (child: Thread) => void;
}) {
  const gt = useGT();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const [query, setQuery] = useState("");
  const search = query.trim().toLocaleLowerCase();
  const withSummary = useMissionSummaries(items, [], []);
  const listed = new Map(items.map(({ thread }) => [missionThreadKey(thread), thread]));
  const sections = [
    { title: gt`Working`, rows: groups.working },
    { title: gt`Recently completed`, rows: groups.recent },
    { title: gt`Older threads`, rows: groups.older },
  ]
    .map(({ title, rows }) => ({
      title,
      rows: rows
        .filter(({ thread }) => listed.has(missionThreadKey(thread)))
        .map(withSummary)
        .filter(
          ({ thread, summary }) =>
            !search ||
            [thread.title, formatModelSlugName(thread.modelSelection.model), summary].some((text) =>
              text?.toLocaleLowerCase().includes(search),
            ),
        ),
    }))
    .filter((section) => section.rows.length);
  return (
    <section aria-label={label} className="flex min-h-0 flex-1 flex-col">
      <ThreadSearch count={items.length} query={query} setQuery={setQuery} />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-2 pb-3">
        {sections.length === 0 && (
          <p className="p-3 text-sm text-muted-foreground">{gt`No results found.`}</p>
        )}
        {sections.map(({ title, rows }) => (
          <div key={title}>
            {sections.length > 1 && (
              <h2 className="flex items-center gap-2 px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                {title}
                <span className="tabular-nums">{rows.length}</span>
              </h2>
            )}
            <ul className="divide-y divide-border/60">
              {rows.map((item) => {
                const owner = parentKeyOf(item.thread);
                return (
                  <li key={missionThreadKey(item.thread)}>
                    <MissionAgentCard
                      item={item}
                      now={now}
                      compact
                      parent={owner ? listed.get(owner) : undefined}
                      onSelect={onSelect}
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
