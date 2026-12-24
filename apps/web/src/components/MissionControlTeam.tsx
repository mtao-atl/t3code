import {
  formatElapsedDurationLabel,
  formatRelativeTimeLabel,
} from "@t3tools/client-runtime/relative-time";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { visibilityParentKey } from "@t3tools/client-runtime/state/threads";
import { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isDelegatedAppThread } from "@t3tools/contracts/orchestrationV2";
import { formatModelSlugName } from "@t3tools/shared/model";
import { useGT, useMessages } from "gt-react";
import { SearchIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../hooks/useNowMinute";
import { cn } from "../lib/utils";
import type { Thread } from "../types";
import { ThreadSubagentsPanel } from "./chat/ThreadSubagentsPanel";
import { EnvironmentSubagentAvatar } from "./chat/V2LifecycleRow";
import {
  missionThreadKey,
  useMissionSummaries,
  type MissionControlItem,
  type MissionGroups,
} from "./missionControlData";
import { Button } from "./ui/button";
import { CollapsibleSectionHeader } from "./ui/collapsible-section-header";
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

function avatarStatus({ status, completed, thread }: MissionControlItem) {
  if (status === "failed" || status === "limited") return "failed";
  if (status === "offline") return "idle";
  if (status === "ready") {
    if (thread.latestRun?.status === "failed") return "failed";
    if (completed) return "completed";
    return thread.latestRun ? "cancelled" : "idle";
  }
  return status === "working" || status === "preparing" ? "running" : "waiting";
}

// A child can supply the activity on a parent row. Keep the parent's provider icon.
export function MissionAvatar({
  thread,
  activity,
}: {
  thread: Thread;
  activity: MissionControlItem;
}) {
  return (
    <EnvironmentSubagentAvatar
      environmentId={thread.environmentId}
      providerInstanceId={thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId}
      status={avatarStatus(activity)}
    />
  );
}

function describeStatus(
  gt: Translate,
  status: ThreadListStatus,
  thread: Thread,
  completed: boolean,
) {
  const muted = { tone: "text-muted-foreground" };
  const info = { tone: "text-info-foreground" };
  const warning = { tone: "text-warning-foreground" };
  const danger = { tone: "text-destructive-foreground" };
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
      if (completed) return { tone: "text-success-foreground", label: gt`Completed` };
      return {
        ...muted,
        label: thread.latestRun ? gt`Stopped` : gt({ context: "agent status" })`Idle`,
      };
  }
}

function Status({ status }: { status: ReturnType<typeof describeStatus> }) {
  return <span className={cn("truncate text-xs font-medium", status.tone)}>{status.label}</span>;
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

function SideChatRow({
  item,
  now,
  parent,
  onSelect,
}: {
  item: MissionControlItem;
  now: number;
  parent?: Thread | undefined;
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
        : formatRelativeTimeLabel(timestamp, m, now)}
    </time>
  );
  return (
    <button
      type="button"
      data-link-hint-target
      onClick={() => onSelect(thread)}
      className="flex w-full min-w-0 cursor-pointer flex-col gap-0.5 rounded-md px-3 py-2 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        <MissionAvatar thread={thread} activity={item} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                "line-clamp-2 min-w-0 text-sm wrap-anywhere",
                unread ? "font-semibold" : "font-medium",
              )}
              dir="auto"
            >
              {side ? thread.title : formatSubagentDisplayTitle(thread.title)}
            </span>
            {unread && <UnreadDot />}
            {time}
          </span>
          <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="truncate">
              {formatModelSlugName(thread.modelSelection.model)}
              {parent && (
                <> · {gt`Part of ${{ thread: formatSubagentDisplayTitle(parent.title) }}`}</>
              )}
            </span>
            {state}
          </span>
        </span>
      </span>
      {summary && (
        <span className="line-clamp-1 ps-8 text-xs wrap-anywhere text-secondary-label" dir="auto">
          {summary}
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

const allSectionsOpen = { working: true, recent: true, older: true };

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
  const [listOpen, setListOpen] = useState(allSectionsOpen);
  const [matchesOpen, setMatchesOpen] = useState(allSectionsOpen);
  const expanded = search ? matchesOpen : listOpen;
  const setExpanded = search ? setMatchesOpen : setListOpen;
  const listed = new Map(items.map(({ thread }) => [missionThreadKey(thread), thread]));
  const grouped = (
    [
      { id: "working", title: gt`Working` },
      { id: "recent", title: gt`Recently completed` },
      { id: "older", title: gt`Older threads` },
    ] as const
  ).map(({ id, title }) => ({
    id,
    title,
    rows: groups[id].filter(({ thread }) => listed.has(missionThreadKey(thread))),
  }));
  const withSummary = useMissionSummaries(
    search ? items : grouped.flatMap(({ id, rows }) => (expanded[id] ? rows : [])),
    [],
    [],
  );
  const sections = grouped
    .map(({ id, title, rows }) => ({
      id,
      title,
      rows:
        !expanded[id] && !search
          ? rows
          : rows
              .map(withSummary)
              .filter(
                ({ thread, summary }) =>
                  !search ||
                  [thread.title, formatModelSlugName(thread.modelSelection.model), summary].some(
                    (text) => text?.toLocaleLowerCase().includes(search),
                  ),
              ),
    }))
    .filter((section) => section.rows.length);
  return (
    <section aria-label={label} className="flex min-h-0 flex-1 flex-col">
      <ThreadSearch
        count={items.length}
        query={query}
        setQuery={(value) => {
          setQuery(value);
          setMatchesOpen(allSectionsOpen);
        }}
      />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-2 pb-3">
        {sections.length === 0 && (
          <p className="p-3 text-sm text-muted-foreground">{gt`No results found.`}</p>
        )}
        {sections.map(({ id, title, rows }) => (
          <div key={id}>
            <h2>
              <CollapsibleSectionHeader
                variant="panel"
                data-link-hint-target
                expanded={expanded[id]}
                onClick={() => setExpanded((current) => ({ ...current, [id]: !current[id] }))}
                accessory={<span className="font-normal tabular-nums">{rows.length}</span>}
              >
                {title}
              </CollapsibleSectionHeader>
            </h2>
            {expanded[id] && (
              <ul className="divide-y divide-border/60">
                {rows.map((item) => {
                  const owner = parentKeyOf(item.thread);
                  return (
                    <li key={missionThreadKey(item.thread)}>
                      <SideChatRow
                        item={item}
                        now={now}
                        parent={owner ? listed.get(owner) : undefined}
                        onSelect={onSelect}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
