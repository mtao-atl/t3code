import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleHelpIcon,
  CircleMinusIcon,
  GitBranchIcon,
  GitForkIcon,
  LayoutGridIcon,
  PlusIcon,
  ReplyIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { composerSubmissionIntentForKey } from "../composer-logic";
import { isElectron } from "../env";
import { useClientSettings } from "../hooks/useSettings";
import { useStableCallback } from "../hooks/useStableCallback";
import { shortcutLabelForCommand } from "../keybindings";
import { cn } from "../lib/utils";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { registerCommands, type CommandHandlers } from "../shortcuts/dispatcher";
import { useEnvironments } from "../state/environments";
import { primaryServerKeybindingsAtom } from "../state/server";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatElapsedDurationLabel, formatRelativeTimeLabel } from "../timestampFormat";
import type { Project, Thread } from "../types";
import { useUiStateStore } from "../uiStateStore";
import {
  useCanStartMissionThread,
  useMissionControlAction,
  useMissionControlActions,
} from "./missionControlActions";
import {
  missionProjectKey as projectKey,
  missionThreadKey,
  useMissionControlData,
  useMissionSummaries,
  type MissionControlItem,
  type MissionGroups,
} from "./missionControlData";
import { MissionChildTitle, MissionControlThreadDialog } from "./MissionControlThreadDialog";
import { ProjectFavicon } from "./ProjectFavicon";
import {
  resolveThreadLastVisitedAt,
  resolveThreadStatusPill,
  useThreadJumpHintsVisible,
} from "./Sidebar.logic";
import { Button } from "./ui/button";
import { InputGroup, InputGroupAddon } from "./ui/input-group";
import { Kbd } from "./ui/kbd";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { SidebarInset } from "./ui/sidebar";
import { Textarea } from "./ui/textarea";
import { toastManager } from "./ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";
import { WorkspacePageContainer } from "./WorkspacePageContainer";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

const PAGE_SIZE = 30;
const ALL_PROJECTS = "all";
const threadKey = ({ thread }: MissionControlItem) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

// Keep unsent prompts across route changes and moves between sections, separate from chat drafts.
const drafts = Atom.make<ReadonlyMap<string, { text: string; sending: boolean }>>(new Map()).pipe(
  Atom.keepAlive,
);

function Prompt({
  target,
  label,
  action,
  choices,
  send,
  onSent,
  focus,
}: {
  target: string;
  label: string;
  action: "new" | "send" | "answer" | "queue";
  choices?: readonly { label: string; value?: string | undefined }[] | undefined;
  send: (text: string) => Promise<void>;
  onSent: () => void;
  focus: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const vimium = !choices && shortcutLabelForCommand(keybindings, "navigation.linkHints") !== null;
  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);
  const draft = useAtomValue(drafts, (map) => map.get(target));
  const update = useAtomSet(drafts);
  const text = draft?.text ?? "";
  const busy = draft?.sending === true;
  const queue = action === "queue";
  function save(value: string, sending = false) {
    update((previous) => {
      const next = new Map(previous);
      if (value) next.set(target, { text: value, sending });
      else next.delete(target);
      return next;
    });
  }
  async function submit() {
    if (busy || !text.trim()) return;
    save(text, true);
    const result = await settlePromise(() => send(choices ? text : text.trim()));
    if (result._tag === "Failure") {
      save(text);
      toastManager.add({
        type: "error",
        title: gt`Failed to send message`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
      });
      return;
    }
    save("");
    onSent();
    toastManager.add({
      type: "success",
      title: queue ? gt`Message queued` : gt`Message sent`,
      description: label,
    });
  }
  return (
    <form
      className="relative mt-2 rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      tabIndex={vimium ? -1 : undefined}
      data-vimium-prompt={vimium || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {choices ? (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <Select
              items={choices.map((o) => ({ label: o.label, value: o.value ?? o.label }))}
              disabled={busy}
              value={text || null}
              onValueChange={(value) => save(value ?? "")}
            >
              <SelectTrigger size="sm" aria-label={label}>
                <SelectValue placeholder={gt`Reply`} />
              </SelectTrigger>
              <SelectPopup>
                {choices.map((option) => (
                  <SelectItem
                    key={option.value ?? option.label}
                    value={option.value ?? option.label}
                  >
                    {option.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <Button type="submit" size="compact" disabled={busy || !text}>
            {gt`Send`} <ArrowUpIcon />
          </Button>
        </div>
      ) : (
        <InputGroup>
          <Textarea
            rows={1}
            unstyled
            autoFocus={focus && (!vimium || !draft)}
            aria-label={label}
            disabled={busy}
            placeholder={
              action === "new"
                ? gt`What should the agent work on?`
                : queue
                  ? gt`Add a prompt after this run…`
                  : gt`Reply to this thread…`
            }
            value={text}
            onChange={(event) => save(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (
                event.key !== "Enter" ||
                composerSubmissionIntentForKey({
                  event: event.nativeEvent,
                  keybindings,
                  context: {},
                  isSoftwareKeyboardOpen: false,
                  isDraftThread: action === "new",
                  isRunning: queue,
                  sendShortcut,
                  prompt: text,
                }) !== "foreground"
              )
                return;
              event.preventDefault();
              void submit();
            }}
          />
          <InputGroupAddon align="inline-end">
            <Button type="submit" size="compact" disabled={busy || !text.trim()}>
              {queue ? gt`Queue` : gt`Send`} <ArrowUpIcon />
            </Button>
          </InputGroupAddon>
        </InputGroup>
      )}
    </form>
  );
}

function ProjectPicker({
  projects,
  labels,
  value,
  onChange,
  allowAll = false,
}: {
  projects: readonly Project[];
  labels: ReadonlyMap<string, string>;
  value: string | null;
  onChange: (key: string | null) => void;
  allowAll?: boolean;
}) {
  const gt = useGT();
  const items = projects.map((p) => ({
    value: projectKey(p),
    label: labels.get(projectKey(p)) ?? p.title,
    project: p,
  }));
  const all = gt`All projects`;
  return (
    <Select
      items={allowAll ? [{ value: ALL_PROJECTS, label: all }, ...items] : items}
      value={value ?? (allowAll ? ALL_PROJECTS : null)}
      onValueChange={(key) => onChange(key === ALL_PROJECTS ? null : key)}
    >
      <SelectTrigger
        aria-label={allowAll ? gt`Select a project` : gt`Project`}
        size="compact"
        className="w-auto min-w-0 max-w-full"
      >
        <SelectValue placeholder={gt`Select a project`} />
      </SelectTrigger>
      <SelectPopup align={allowAll ? "end" : "start"} className="max-w-[min(22rem,80vw)]">
        {allowAll && <SelectItem value={ALL_PROJECTS}>{all}</SelectItem>}
        {items.map(({ value: key, label, project }) => (
          <SelectItem key={key} value={key}>
            <span className="flex min-w-0 items-center gap-2">
              <ProjectFavicon project={project} className="size-4 shrink-0" defer />
              <span className="wrap-anywhere" dir="auto">
                {label}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function NewThread({
  projects,
  labels,
  onSent,
}: {
  projects: readonly Project[];
  labels: ReadonlyMap<string, string>;
  onSent: () => void;
}) {
  const gt = useGT();
  const [key, setKey] = useState(() => (projects[0] ? projectKey(projects[0]) : null));
  const project = projects.find((p) => projectKey(p) === key);
  const canStart = useCanStartMissionThread(project);
  const { startThread } = useMissionControlActions();
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
        {gt`New thread`}
        <div className="min-w-0 max-w-full">
          <ProjectPicker
            projects={projects}
            labels={labels}
            value={project ? key : null}
            onChange={setKey}
          />
        </div>
      </div>
      {project &&
        (canStart ? (
          <Prompt
            key={key}
            target={"new:" + key}
            label={project.title}
            action="new"
            send={(text) => startThread(project, text)}
            onSent={onSent}
            focus
          />
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">{gt`Cannot start a thread in this project.`}</p>
        ))}
    </div>
  );
}

function ChildThreadsLabel({ groups }: { groups: MissionGroups }) {
  const gt = useGT();
  const sections = [groups.working, groups.recent, groups.older];
  if (!sections.some((items) => items.some(({ thread }) => thread.lineage.sideChat)))
    return gt`Subagents`;
  return sections.some((items) => items.some(({ thread }) => !thread.lineage.sideChat))
    ? gt`Subagents and side chats`
    : gt`Side chats`;
}

function ThreadRow({
  item,
  jumpLabel,
  working,
  now,
  projectLabel,
  filtered,
  onFilter,
  family,
  onOpen,
}: {
  filtered: boolean;
  onFilter: ((key: string | null) => void) | undefined;
  family?: MissionGroups | undefined;
  onOpen: (thread: Thread, child?: Thread) => void;
  item: MissionControlItem;
  jumpLabel: string | undefined;
  working: boolean;
  now: number;
  projectLabel: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread, status, timestamp } = item;
  const compact = !onFilter;
  const response = useMissionControlAction(thread);
  const { action, question, requestId } = response;
  const { sendPrompt } = useMissionControlActions();
  const target = JSON.stringify([threadKey(item), requestId]);
  const hasDraft = useAtomValue(drafts, (map) => map.has(target));
  const [editing, setEditing] = useState(hasDraft);
  const answer = action === "answer";
  const attention =
    status === "approval" || status === "input" || status === "action" || status === "request";
  const live = working && status !== "ready";
  const failed =
    status === "failed" || status === "limited" || (thread.latestRun?.status === "failed" && !live);
  const complete = item.completed;
  const localVisit = useUiStateStore((state) => state.threadLastVisitedAtById[threadKey(item)]);
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localVisit);
  const unread =
    item.recentCompletionAt !== null &&
    (thread.latestRun
      ? hasUnseenCompletion({ latestRun: thread.latestRun, source: thread.source, lastVisitedAt })
      : !lastVisitedAt ||
        // A native child's parent can report completion after the child's last viewable update.
        Date.parse(lastVisitedAt) <
          Math.min(Date.parse(item.recentCompletionAt), Date.parse(thread.updatedAt)));
  const unreadLabel = gt`Unread result`;
  const pill = resolveThreadStatusPill({ thread });
  const stateLabel =
    status === "limited"
      ? gt`Usage limit reached`
      : failed
        ? gt`Failed`
        : pill
          ? m(pill.label)
          : live
            ? gt`Working`
            : complete
              ? gt`Completed`
              : gt`Stopped`;
  const Icon = failed
    ? CircleAlertIcon
    : attention
      ? CircleHelpIcon
      : live
        ? CircleDashedIcon
        : complete
          ? CircleCheckIcon
          : CircleMinusIcon;
  const tone = failed
    ? "text-destructive-foreground"
    : attention
      ? "text-warning-foreground"
      : live
        ? "text-info-foreground"
        : complete
          ? "text-success-foreground"
          : "text-muted-foreground";
  const summary = question || item.summary || (attention ? gt`Open the thread to respond.` : null);
  const toggle = action !== "open" && !answer && (
    <Button
      variant="ghost-muted"
      size="xs"
      aria-expanded={editing}
      onClick={() => setEditing(!editing)}
    >
      {!editing && <ReplyIcon />}
      {editing ? gt`Close` : hasDraft ? gt`Draft` : gt`Reply`}
    </Button>
  );
  const time = jumpLabel ? (
    <Kbd aria-hidden>{jumpLabel}</Kbd>
  ) : (
    <time className="shrink-0 text-xs text-muted-foreground tabular-nums" dateTime={timestamp}>
      {live
        ? formatElapsedDurationLabel(timestamp, now, m)
        : formatRelativeTimeLabel(timestamp, now, m)}
    </time>
  );
  const currentChildren =
    family?.working.filter(({ status }) => status !== "failed" && status !== "limited") ?? [];
  const activeCount = currentChildren.length;
  const projectButton = onFilter && (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-pressed={filtered}
            className={cn(
              "relative z-10 -mx-1 flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 justify-self-start rounded px-1 py-0.5 text-xs font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              !working && "col-span-2 @lg:col-span-1",
            )}
            onClick={() => onFilter(filtered ? null : projectKey(item.project))}
          />
        }
      >
        <ProjectFavicon project={item.project} className="size-4 shrink-0" defer />
        <span className="truncate" dir="auto">
          {projectLabel}
        </span>
      </TooltipTrigger>
      <TooltipPopup>{filtered ? <T>Show all projects</T> : projectLabel}</TooltipPopup>
    </Tooltip>
  );
  const detailColumn = !working && "col-[2/-1] @lg:col-[3/-2]";
  return (
    <article
      className={cn(
        "relative grid min-w-0 items-start gap-x-2",
        working
          ? "grid-rows-[auto_1fr_auto] rounded-xl border bg-card p-4 hover:bg-accent/40"
          : "grid-cols-[auto_minmax(0,1fr)_auto] py-3 hover:bg-muted/30",
        !working && !compact && "gap-y-1 @lg:grid-cols-[min(24%,9rem)_auto_minmax(0,1fr)_auto]",
        working && attention && "border-warning/35 bg-warning-surface",
        working && attention && !compact && "col-span-full",
        working && failed && "border-destructive/30",
        working && compact && "p-3",
      )}
    >
      {working ? (
        <div className="mb-2 flex min-w-0 items-center gap-2">
          {projectButton}
          <span
            className={cn(
              "flex min-w-0 items-center gap-1.5 text-xs font-medium wrap-anywhere",
              compact ? "flex-1" : "ml-auto shrink-0 max-w-[52%]",
              tone,
            )}
          >
            <Icon className="size-3.5 shrink-0" />
            {stateLabel}
          </span>
          {time}
          {!compact && <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />}
        </div>
      ) : (
        <>
          {projectButton}
          <Icon className={cn("mt-0.5 size-4", tone)} aria-label={stateLabel} />
        </>
      )}
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
        aria-haspopup={compact ? undefined : "dialog"}
        onClick={(event) => {
          if (
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.altKey ||
            event.shiftKey
          )
            return;
          event.preventDefault();
          onOpen(thread);
        }}
        className={cn(
          "min-w-0 rounded-md outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring",
          !working && !compact && "@max-lg:col-span-2",
        )}
      >
        {!compact && <span className="sr-only">{projectLabel}</span>}
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h3
            className={cn(
              "line-clamp-2 wrap-anywhere",
              unread ? "font-semibold" : "font-medium",
              working && !compact ? "text-base" : "text-sm",
            )}
            dir="auto"
          >
            {unread && (
              <SharedTooltipTrigger
                label={unreadLabel}
                render={
                  <span
                    role="img"
                    aria-label={unreadLabel}
                    className="relative z-10 me-1.5 inline-block size-2 rounded-full bg-info align-middle"
                  />
                }
              />
            )}
            {compact ? <MissionChildTitle thread={thread} /> : thread.title}
          </h3>
          {!working && !complete && <span className={cn("text-xs", tone)}>{stateLabel}</span>}
        </div>
        {summary && (
          <p
            className={cn(
              "mt-1 wrap-anywhere text-secondary-label",
              compact ? "text-xs" : "text-sm",
              !question && (working ? "line-clamp-3" : "line-clamp-2"),
            )}
            dir="auto"
          >
            {summary}
          </p>
        )}
      </Link>
      {!working && (
        <div
          className={cn(
            "flex items-center gap-3",
            !compact && "@max-lg:col-start-3 @max-lg:row-start-1",
          )}
        >
          {time}
          {!compact && toggle}
        </div>
      )}
      {working && (
        <div className="flex min-w-0 items-center justify-between gap-2 pt-3">
          {compact ? (
            <span className="flex w-full items-center justify-between gap-1 border-t pt-2 text-xs">
              {gt`Open thread`} <ChevronRightIcon className="size-3.5" />
            </span>
          ) : (
            <>
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                {thread.branch && (
                  <>
                    <GitBranchIcon className="size-3.5 shrink-0" />
                    <span className="truncate font-mono text-2xs">{thread.branch}</span>
                  </>
                )}
              </span>
              {toggle}
            </>
          )}
        </div>
      )}
      {!compact && family && (
        <div className={cn("relative mt-2 min-w-0", detailColumn)}>
          <button
            type="button"
            className="flex cursor-pointer items-center gap-1.5 rounded text-xs font-medium text-muted-foreground hover:text-foreground"
            onClick={() => onOpen(thread)}
            aria-haspopup="dialog"
          >
            <GitForkIcon className="size-3.5" />
            <ChildThreadsLabel groups={family} />
            {activeCount > 0 && (
              <span className="text-info-foreground">
                {gt`Working`} {activeCount}
              </span>
            )}
            <ChevronRightIcon className="size-3" />
          </button>
          {currentChildren.length > 0 && (
            <div className="mt-2 flex gap-2 overflow-x-auto">
              {currentChildren.map(({ thread: child }) => {
                const badge = resolveThreadStatusPill({ thread: child });
                return (
                  <button
                    key={missionThreadKey(child)}
                    data-link-hint-target
                    type="button"
                    aria-haspopup="dialog"
                    className="min-w-32 flex-1 cursor-pointer rounded-lg border bg-background p-2 text-left text-xs hover:bg-accent"
                    onClick={() => onOpen(thread, child)}
                  >
                    <span className="block truncate font-medium" dir="auto">
                      <MissionChildTitle thread={child} />
                    </span>
                    <span
                      className={cn(
                        "mt-1 block truncate",
                        badge?.colorClass ?? "text-info-foreground",
                      )}
                    >
                      {badge ? m(badge.label) : gt`Working`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
      {!compact && (editing || answer) && action !== "open" && (
        <div className={cn("min-w-0", detailColumn)}>
          <Prompt
            key={target}
            target={target}
            action={action}
            choices={response.action === "answer" ? response.choices : undefined}
            label={thread.title}
            focus={!answer}
            send={(text) => sendPrompt(thread, text, requestId)}
            onSent={() => setEditing(false)}
          />
        </div>
      )}
    </article>
  );
}

function Section({
  label,
  count,
  expanded,
  toggle,
  hint,
  children,
}: {
  label: string;
  count: number;
  expanded: boolean;
  toggle: () => void;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h2>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={toggle}
          className="flex w-full cursor-pointer items-center gap-2 rounded py-2 text-sm font-medium"
        >
          <ChevronDownIcon
            className={cn("size-3.5 text-muted-foreground", !expanded && "-rotate-90")}
          />
          {label}
          <span className="rounded-md bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">
            {count}
          </span>
          {hint && (
            <span className="ml-auto text-xs font-normal text-muted-foreground">{hint}</span>
          )}
        </button>
      </h2>
      {expanded && children}
    </section>
  );
}

function useSectionState() {
  const [activeOpen, setActiveOpen] = useState(true);
  const [recentOpen, setRecentOpen] = useState(true);
  const [olderExpanded, setOlderExpanded] = useState(false);
  const [olderLimit, setOlderLimit] = useState(PAGE_SIZE);
  return {
    activeOpen,
    setActiveOpen,
    recentOpen,
    setRecentOpen,
    olderExpanded,
    setOlderExpanded,
    olderLimit,
    setOlderLimit,
  };
}

function ThreadSections({
  groups,
  sections,
  now,
  onOpen,
  dashboard,
}: {
  groups: MissionGroups;
  sections: ReturnType<typeof useSectionState>;
  now: number;
  onOpen: (thread: Thread, child?: Thread) => void;
  dashboard?: {
    data: ReturnType<typeof useMissionControlData>;
    onFilter: (key: string | null) => void;
    labels: ReadonlyMap<string, string>;
    jumpLabels: ReadonlyMap<Thread, string>;
  };
}) {
  const gt = useGT();
  const {
    activeOpen,
    setActiveOpen,
    recentOpen,
    setRecentOpen,
    olderExpanded,
    setOlderExpanded,
    olderLimit,
    setOlderLimit,
  } = sections;
  const { working, recent } = groups;
  const older = groups.older.slice(0, olderLimit);
  const olderCount = dashboard?.data.olderCount ?? groups.older.length;
  const withSummary = useMissionSummaries(
    activeOpen ? working : [],
    recentOpen ? recent : [],
    olderExpanded ? older : [],
  );
  const rows = (items: readonly MissionControlItem[], active = false) =>
    items.map((item) => (
      <ThreadRow
        key={threadKey(item)}
        item={withSummary(item)}
        jumpLabel={dashboard?.jumpLabels.get(item.thread)}
        family={dashboard?.data.childrenByParent.get(missionThreadKey(item.thread))}
        filtered={dashboard?.data.filteredProject === item.project}
        onFilter={dashboard?.onFilter}
        onOpen={onOpen}
        working={active}
        now={now}
        projectLabel={dashboard?.labels.get(projectKey(item.project)) ?? item.project.title}
      />
    ));
  return (
    <>
      {!dashboard && (
        <div className="flex items-center gap-2 text-sm font-medium">
          <GitForkIcon className="size-4 text-muted-foreground" />
          <ChildThreadsLabel groups={groups} />
          <span className="text-xs text-muted-foreground tabular-nums">
            {working.length + recent.length + olderCount}
          </span>
        </div>
      )}
      <Section
        label={gt`Working`}
        count={working.length}
        expanded={activeOpen}
        toggle={() => setActiveOpen(!activeOpen)}
      >
        {working.length ? (
          <div
            className={
              dashboard
                ? "grid gap-3 @2xl:grid-cols-2"
                : "grid grid-flow-col auto-cols-[minmax(min(9.5rem,48%),1fr)] gap-2 overflow-x-auto pb-1"
            }
          >
            {rows(working, true)}
          </div>
        ) : (
          <p className="py-2 text-sm text-muted-foreground">{gt`No active threads`}</p>
        )}
      </Section>
      <Section
        label={gt`Recently completed`}
        count={recent.length}
        hint={gt`Last 24 hours`}
        expanded={recentOpen}
        toggle={() => setRecentOpen(!recentOpen)}
      >
        {recent.length ? (
          <div className="divide-y border-t">{rows(recent)}</div>
        ) : (
          <p className="py-2 text-sm text-muted-foreground">{gt`No recently completed threads`}</p>
        )}
      </Section>
      <Section
        label={gt`Older threads`}
        count={olderCount}
        expanded={olderExpanded}
        toggle={() => setOlderExpanded(!olderExpanded)}
      >
        <div className="divide-y border-t">{rows(older)}</div>
        {dashboard?.data.olderFailed ? (
          <div role="alert" className="flex items-center gap-2 text-sm text-destructive-foreground">
            {gt`Could not load older threads.`}
            <Button
              size="xs"
              variant="outline"
              onClick={dashboard.data.retryOlder}
            >{gt`Retry`}</Button>
          </div>
        ) : dashboard?.data.olderLoading ? (
          <p className="text-sm text-muted-foreground">{gt`Loading…`}</p>
        ) : (
          older.length < olderCount && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setOlderLimit(olderLimit + PAGE_SIZE)}
            >{gt`Show more`}</Button>
          )
        )}
      </Section>
    </>
  );
}

export function MissionControlView() {
  const gt = useGT();
  const [selection, setSelection] = useState<{ parent: string; child: string | undefined } | null>(
    null,
  );
  function openThread(parent: Thread, child?: Thread) {
    setSelection({ parent: missionThreadKey(parent), child: child && missionThreadKey(child) });
  }
  const [creating, setCreating] = useState(false);
  const [filterKey, setFilterKey] = useState<string | null>(null);
  const sections = useSectionState();
  const childSections = useSectionState();
  function onFilter(key: string | null) {
    setFilterKey(key);
    sections.setOlderLimit(PAGE_SIZE);
  }
  const data = useMissionControlData({
    filterKey,
    parentKey: selection?.parent,
    olderExpanded: sections.olderExpanded,
    olderLimit: sections.olderLimit,
  });
  const { selectedParent, selectedProject, childrenByParent, projects, filteredProject, now } =
    data;
  const activeFilter = filteredProject ? projectKey(filteredProject) : null;
  const visible = [
    ...(sections.activeOpen ? data.groups.working : []),
    ...(sections.recentOpen ? data.groups.recent : []),
    ...data.groups.older,
  ];
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const jumpLabels = new Map<Thread, string>();
  if (useThreadJumpHintsVisible(keybindings, null)) {
    for (const [index, command] of THREAD_JUMP_KEYBINDING_COMMANDS.entries()) {
      const item = visible[index];
      if (!item) break;
      const label = shortcutLabelForCommand(keybindings, command);
      if (label) jumpLabels.set(item.thread, label);
    }
  }
  const navigate = useStableCallback(
    (event: KeyboardEvent, target: number | "previous" | "next") => {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || !visible.length) return;
      let item;
      if (typeof target === "number") {
        item = visible[target];
      } else {
        const current = visible.findIndex(({ thread }) => thread === selectedParent);
        item =
          target === "next"
            ? (visible[current + 1] ?? visible[0])
            : visible.at(current > 0 ? current - 1 : -1);
      }
      if (item && item.thread !== selectedParent) openThread(item.thread);
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scope thread navigation to the dashboard and its preview, including either composer.
  useEffect(() => {
    const commands: CommandHandlers = {
      "thread.previous": (event) => navigate(event, "previous"),
      "thread.next": (event) => navigate(event, "next"),
    };
    for (const [index, command] of THREAD_JUMP_KEYBINDING_COMMANDS.entries()) {
      commands[command] = (event) => navigate(event, index);
    }
    return registerCommands(commands, {
      capture: true,
      when: (event) => {
        if (isCommandPaletteOpen() || isModelPickerOpen()) return false;
        const dialog = event.target instanceof Element && event.target.closest('[role="dialog"]');
        return !dialog || dialog.hasAttribute("data-control-plane-preview");
      },
    });
  }, [navigate]);
  const family = selection ? childrenByParent.get(selection.parent) : undefined;
  const selectedChild =
    family && selection?.child
      ? [...family.working, ...family.recent, ...family.older].find(
          ({ thread }) => missionThreadKey(thread) === selection.child,
        )?.thread
      : undefined;
  const { environments } = useEnvironments();
  const labels = new Map(
    projects.map((p) => {
      const env =
        environments.length > 1
          ? environments.find((e) => e.environmentId === p.environmentId)?.label
          : null;
      return [projectKey(p), env ? p.title + " · " + env : p.title];
    }),
  );
  return (
    <SidebarInset
      {...workspaceAreaProps("mission-control", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium">
          <LayoutGridIcon className="size-4 shrink-0" />
          <span className="truncate">{gt`Control Plane`}</span>
        </h1>
        <div
          data-workspace-titlebar-controls
          className="flex min-w-0 items-center gap-1.5 [-webkit-app-region:no-drag]"
        >
          {activeFilter && (
            <Button size="xs" variant="ghost-muted" onClick={() => onFilter(null)}>
              <XIcon />
              <span className="sr-only">
                <T>Show all projects</T>
              </span>
            </Button>
          )}
          <div className="min-w-0 max-w-[min(30vw,16rem)]">
            <ProjectPicker
              projects={projects}
              labels={labels}
              value={activeFilter}
              onChange={onFilter}
              allowAll
            />
          </div>
          <Button
            size="compact"
            variant="outline"
            disabled={!projects.length}
            aria-expanded={creating}
            onClick={() => setCreating(!creating)}
          >
            {!creating && <PlusIcon />}
            {creating ? gt`Close` : <span className="max-sm:sr-only">{gt`New thread`}</span>}
          </Button>
        </div>
      </WorkspacePageHeader>
      <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
        <WorkspacePageContainer width="wide" className="@container gap-3 pt-3">
          {creating && (
            <NewThread
              key={activeFilter}
              projects={data.scopedProjects}
              labels={labels}
              onSent={() => {
                setCreating(false);
                sections.setActiveOpen(true);
              }}
            />
          )}
          <ThreadSections
            groups={data.groups}
            sections={sections}
            now={now}
            dashboard={{ data, labels, jumpLabels, onFilter }}
            onOpen={openThread}
          />
        </WorkspacePageContainer>
      </div>
      {selectedParent && selectedProject && (
        <MissionControlThreadDialog
          parent={selectedParent}
          project={selectedProject}
          projectLabel={labels.get(projectKey(selectedProject)) ?? selectedProject.title}
          child={selectedChild}
          onSideChatOpened={(sideChat) => {
            // The fork may finish after the preview closed or switched parents.
            setSelection((current) =>
              current?.parent === missionThreadKey(selectedParent)
                ? { ...current, child: missionThreadKey(sideChat) }
                : current,
            );
          }}
          onBack={() => openThread(selectedParent)}
          onClose={() => setSelection(null)}
        >
          {family && (
            <ThreadSections
              sections={childSections}
              groups={family}
              now={now}
              onOpen={(child) => openThread(selectedParent, child)}
            />
          )}
        </MissionControlThreadDialog>
      )}
    </SidebarInset>
  );
}
