import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { parseThreadKey } from "@t3tools/client-runtime/state/entities";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { groupBy } from "effect/Array";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpIcon,
  ChartNoAxesGanttIcon,
  ChevronDownIcon,
  FoldersIcon,
  GitForkIcon,
  InboxIcon,
  LayoutGridIcon,
  PlusIcon,
  ReplyIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { composerSubmissionIntentForKey } from "../composer-logic";
import { isElectron } from "../env";
import { useClientSettings } from "../hooks/useSettings";
import { useHasSoftwareKeyboard, useSoftwareKeyboardOpen } from "../hooks/useSoftwareKeyboardOpen";
import { useStableCallback } from "../hooks/useStableCallback";
import { shortcutLabelForCommand } from "../keybindings";
import { isEditableFocused } from "../lib/editableFocus";
import { cn } from "../lib/utils";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { registerCommands } from "../shortcuts/dispatcher";
import { useEnvironments } from "../state/environments";
import { primaryServerKeybindingsAtom } from "../state/server";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatElapsedDurationLabel } from "../timestampFormat";
import type { Project, Thread } from "../types";
import { MissionAvatar, missionTeamAgents } from "./MissionControlTeam";
import { MissionSideChats, type MissionPanel } from "./MissionControlThreadPane";
import { missionShortcutAllowed, useMissionNavigation } from "./missionControlNavigation";
import { MissionControlTimeline } from "./MissionControlTimeline";
import { ProjectFavicon } from "./ProjectFavicon";
import { useReviewRuns, useReviewSessions } from "./codeReview/useReviewRuns";
import { PullRequestGlyph } from "./pullRequest/pullRequestIcons";
import { resolveThreadStatusPill, useThreadJumpHintsVisible } from "./Sidebar.logic";
import { WorkspacePageHeader } from "./WorkspacePageHeader";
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
import { RecentMainChatsButton } from "./recentThreads/RecentMainChatsButton";
import { useNavigateToMainApp } from "./sidebar/mainAppLocation";
import { Button } from "./ui/button";
import { InputGroup, InputGroupAddon } from "./ui/input-group";
import { Kbd } from "./ui/kbd";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";
import { SidebarInset } from "./ui/sidebar";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { Textarea } from "./ui/textarea";
import { toastManager } from "./ui/toast";

const PAGE_SIZE = 30;
const ALL_PROJECTS = "all";
const threadKey = ({ thread }: MissionControlItem) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

// Keep unsent prompts across route changes and moves between sections, separate from chat drafts.
const drafts = Atom.make<ReadonlyMap<string, { text: string; sending: boolean }>>(new Map()).pipe(
  Atom.keepAlive,
);

function Prompt<A>({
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
  send: (text: string) => Promise<A>;
  onSent: (result: A) => void;
  focus: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const vimium = !choices && shortcutLabelForCommand(keybindings, "navigation.linkHints") !== null;
  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);
  const hasSoftwareKeyboard = useHasSoftwareKeyboard();
  const isSoftwareKeyboardOpen = useSoftwareKeyboardOpen();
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
    onSent(result.value);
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
                  isSoftwareKeyboardOpen,
                  hasSoftwareKeyboard,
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
  const scope = items.find((item) => item.value === value);
  return (
    <Select
      items={allowAll ? [{ value: ALL_PROJECTS, label: all }, ...items] : items}
      value={value ?? (allowAll ? ALL_PROJECTS : null)}
      onValueChange={(key) => onChange(key === ALL_PROJECTS ? null : key)}
    >
      {allowAll ? (
        <SharedTooltipTrigger
          label={scope?.label ?? all}
          side="bottom"
          render={
            <SelectTrigger
              aria-label={gt`Select a project`}
              aria-description={scope?.label ?? all}
              variant="ghost"
              size="compact"
              icon={
                scope ? (
                  <ProjectFavicon project={scope.project} className="size-4" />
                ) : (
                  <FoldersIcon className="size-4" />
                )
              }
            />
          }
        />
      ) : (
        <SelectTrigger
          aria-label={gt`Project`}
          size="compact"
          className="w-auto min-w-0 max-w-full"
        >
          <SelectValue placeholder={gt`Select a project`} />
        </SelectTrigger>
      )}
      <SelectPopup align={allowAll ? "end" : "start"} className="max-w-[min(22rem,80vw)]">
        {allowAll && <SelectItem value={ALL_PROJECTS}>{all}</SelectItem>}
        {items.map(({ value: key, label, project }) => (
          <SelectItem key={key} value={key}>
            <span className="flex min-w-0 items-center gap-1.5">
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
  onSent: (parent: string) => void;
}) {
  const gt = useGT();
  const [key, setKey] = useState(() => (projects[0] ? projectKey(projects[0]) : null));
  const project = projects.find((p) => projectKey(p) === key);
  const canStart = useCanStartMissionThread(project);
  const { startThread } = useMissionControlActions();
  return (
    <div className="border-b pb-4">
      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
        {gt`New chat`}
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

type OpenThread = (thread: Thread, child?: Thread, panel?: MissionPanel) => void;

function needsInput(item: MissionControlItem) {
  return ["approval", "input", "action", "request", "failed", "limited"].includes(item.status);
}

function ThreadRow({
  item,
  jumpLabel,
  now,
  projectLabel,
  filtered,
  onFilter,
  family,
  onOpen,
  working,
  agents,
}: {
  item: MissionControlItem;
  jumpLabel: string | undefined;
  now: number;
  projectLabel: string;
  filtered: boolean;
  onFilter: (key: string | null) => void;
  family: MissionGroups | undefined;
  onOpen: OpenThread;
  working: boolean;
  agents: readonly MissionControlItem[];
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread, unread } = item;
  const response = useMissionControlAction(thread);
  const { action, question, requestId } = response;
  const { sendPrompt } = useMissionControlActions();
  const target = JSON.stringify([threadKey(item), requestId]);
  const hasDraft = useAtomValue(drafts, (map) => map.has(target));
  const [editing, setEditing] = useState(hasDraft);
  const activeChild = family?.working.find(needsInput);
  const agentSet = new Set(agents);
  const activeAgents = family?.working.filter((agent) => agentSet.has(agent)) ?? [];
  const statusItem = needsInput(item)
    ? item
    : (activeChild ?? (item.status === "ready" ? family?.working[0] : undefined) ?? item);
  const { status, timestamp } = statusItem;
  const pill = resolveThreadStatusPill({ thread: statusItem.thread });
  const failed =
    status === "limited" || status === "failed" || statusItem.thread.latestRun?.status === "failed";
  const live = status !== "ready" && !failed;
  const stateLabel =
    status === "limited"
      ? gt`Usage limit reached`
      : failed
        ? gt`Failed`
        : pill
          ? m(pill.label)
          : live
            ? gt`Working`
            : statusItem.completed
              ? gt`Completed`
              : gt`Stopped`;
  const tone = failed
    ? "text-destructive-foreground"
    : needsInput(statusItem)
      ? "text-warning-foreground"
      : live
        ? "text-info-foreground"
        : statusItem.completed
          ? "text-success-foreground"
          : "text-muted-foreground";
  return (
    <article
      className={cn(
        "flex min-w-0 flex-col gap-1 px-2 py-3 hover:bg-accent/40",
        working && "rounded-xl border bg-card p-4",
      )}
    >
      <div className="relative flex items-center gap-2.5">
        <MissionAvatar thread={thread} activity={statusItem} />
        <div className="min-w-0 flex-1">
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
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
            className="rounded-md outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
          >
            <h3
              className={cn(
                "truncate text-sm",
                unread ? "font-semibold" : "font-medium",
                working && "text-base",
              )}
              dir="auto"
            >
              {unread && (
                <span
                  role="img"
                  aria-label={gt`Unread result`}
                  className="me-1.5 inline-block size-2 rounded-full bg-info align-middle"
                />
              )}
              {thread.title}
            </h3>
          </Link>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className={cn("flex min-w-0 items-center gap-1", tone)}>
              <span className="truncate">{stateLabel}</span>
            </span>
            <span aria-hidden>·</span>
            <button
              type="button"
              aria-pressed={filtered}
              className="relative max-w-[50%] cursor-pointer truncate text-start hover:text-foreground hover:underline"
              onClick={() => onFilter(filtered ? null : projectKey(item.project))}
            >
              {projectLabel}
            </button>
          </div>
        </div>
        {agents.length > 0 && (
          <Button
            variant="ghost-muted"
            size="compact"
            data-link-hint-target
            aria-label={gt`Agents`}
            onClick={() => onOpen(thread, undefined, "agents")}
          >
            <GitForkIcon />
            {agents.length}
            {agents.some((agent) => agent.unread) && (
              <span
                role="img"
                aria-label={gt`Unread result`}
                className="size-1.5 rounded-full bg-info"
              />
            )}
          </Button>
        )}
        <MissionSideChats groups={family} onSelect={(child) => onOpen(thread, child)} />
        {jumpLabel ? (
          <Kbd aria-hidden>{jumpLabel}</Kbd>
        ) : (
          <time
            className="shrink-0 text-xs text-muted-foreground tabular-nums"
            dateTime={timestamp}
          >
            {live
              ? formatElapsedDurationLabel(timestamp, now, m)
              : formatRelativeTimeLabel(timestamp, m, now)}
          </time>
        )}
      </div>
      <div className={cn("flex items-start gap-2", working ? "mt-2" : "pl-10")}>
        <p
          className={cn(
            "min-w-0 flex-1 wrap-anywhere text-secondary-label",
            working ? "text-sm" : "text-xs",
            !question && (working ? "line-clamp-3" : "line-clamp-2"),
          )}
        >
          {question || item.summary}
        </p>
        {action !== "open" && action !== "answer" && (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={editing ? gt`Close` : hasDraft ? gt`Draft` : gt`Reply`}
            aria-expanded={editing}
            onClick={() => setEditing(!editing)}
          >
            {editing ? <XIcon /> : <ReplyIcon />}
          </Button>
        )}
      </div>
      {(editing || action === "answer") && action !== "open" && (
        <Prompt
          key={target}
          target={target}
          action={action}
          choices={response.action === "answer" ? response.choices : undefined}
          label={thread.title}
          focus={action !== "answer"}
          send={(text) => sendPrompt(thread, text, requestId)}
          onSent={() => setEditing(false)}
        />
      )}
      {activeAgents.length > 0 && (
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
          {activeAgents.slice(0, 3).map((agent) => (
            <Button
              key={threadKey(agent)}
              size="xs"
              variant={needsInput(agent) ? "ghost-warning" : "ghost-muted"}
              className="max-w-full"
              data-link-hint-target
              onClick={() => onOpen(thread, agent.thread)}
            >
              <GitForkIcon className={needsInput(agent) ? undefined : "text-info-foreground"} />
              <span className="truncate" dir="auto">
                {formatSubagentDisplayTitle(agent.thread.title)}
              </span>
            </Button>
          ))}
          {activeAgents.length > 3 && (
            <Button
              size="xs"
              variant="ghost-muted"
              data-link-hint-target
              onClick={() => onOpen(thread, undefined, "agents")}
            >
              +{activeAgents.length - 3}
            </Button>
          )}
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
  children,
}: {
  label: string;
  count: number;
  expanded: boolean;
  toggle: () => void;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} className="border-b py-2 last:border-b-0">
      <h2>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={expanded}
          className="flex w-full cursor-pointer items-center gap-2 py-2 text-sm font-medium hover:text-foreground"
        >
          <ChevronDownIcon className={cn("size-3", !expanded && "-rotate-90")} />
          {label}
          <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
        </button>
      </h2>
      {expanded && children}
    </section>
  );
}

function Reviews({ projects }: { projects: readonly Project[] }) {
  const gt = useGT();
  const [expanded, setExpanded] = useAtom(reviewsOpenAtom);
  const sessions = useReviewSessions().filter(({ entry }) =>
    projects.some((p) => p.id === entry.projectId && p.environmentId === entry.environmentId),
  );
  const { runFor, statusFor } = useReviewRuns(expanded ? sessions.map(({ entry }) => entry) : []);
  if (!sessions.length) return null;
  return (
    <Section
      label={gt`Reviews`}
      count={sessions.length}
      expanded={expanded}
      toggle={() => setExpanded(!expanded)}
    >
      {Object.values(
        groupBy(sessions, ({ entry }) => entry.host + "/" + entry.repository.toLowerCase()),
      ).map((group) => {
        const { host, repository } = group[0].entry;
        return (
          <div role="group" aria-label={repository} key={host + "/" + repository} className="pb-2">
            <h3 className="flex items-center gap-2 px-2 py-1 text-xs text-muted-foreground">
              <PullRequestGlyph.pullRequest className="size-3.5 shrink-0" />
              {repository}
              <span className="tabular-nums">{group.length}</span>
            </h3>
            <ul className="divide-y divide-border/60">
              {group.map(({ entry, threadId }) => {
                const run = runFor(entry);
                const working = run?.status === "running" || run?.status === "starting";
                const status = statusFor(entry, run);
                return (
                  <li key={threadId}>
                    <Link
                      to="/code-review"
                      search={{ reviewSession: threadId }}
                      className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-accent/50"
                    >
                      <span className="shrink-0 ps-5 text-xs tabular-nums text-muted-foreground">
                        #{entry.number}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {entry.title}
                      </span>
                      <span
                        className={cn(
                          "text-xs text-muted-foreground",
                          working && "text-info-foreground",
                          run?.status === "failed" && "text-destructive-foreground",
                        )}
                      >
                        {status}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </Section>
  );
}

// The inbox unmounts while a thread is open. Remember the view to return to in this window.
const timelineAtom = Atom.make(false).pipe(Atom.keepAlive);
const filterKeyAtom = Atom.make<string | null>(null).pipe(Atom.keepAlive);
const workingOpenAtom = Atom.make(true).pipe(Atom.keepAlive);
const reviewsOpenAtom = Atom.make(true).pipe(Atom.keepAlive);
const unreadOpenAtom = Atom.make(true).pipe(Atom.keepAlive);
const recentOpenAtom = Atom.make(true).pipe(Atom.keepAlive);
const olderExpandedAtom = Atom.make(false).pipe(Atom.keepAlive);
const olderLimitAtom = Atom.make(PAGE_SIZE).pipe(Atom.keepAlive);
let inboxScrollTop = 0;

export function MissionControlView() {
  const gt = useGT();
  const navigateToMainApp = useNavigateToMainApp();
  const page = useRef<HTMLElement>(null);
  const restoreScroll = useStableCallback((node: HTMLDivElement | null) => {
    if (node) node.scrollTop = inboxScrollTop;
  });
  const [creating, setCreating] = useState(false);
  const [timeline, setTimeline] = useAtom(timelineAtom);
  const [filterKey, setFilterKey] = useAtom(filterKeyAtom);
  const [workingOpen, setWorkingOpen] = useAtom(workingOpenAtom);
  const [unreadOpen, setUnreadOpen] = useAtom(unreadOpenAtom);
  const [recentOpen, setRecentOpen] = useAtom(recentOpenAtom);
  const [olderExpanded, setOlderExpanded] = useAtom(olderExpandedAtom);
  const [olderLimit, setOlderLimit] = useAtom(olderLimitAtom);
  function onFilter(key: string | null) {
    setFilterKey(key);
    setOlderLimit(PAGE_SIZE);
    inboxScrollTop = 0;
  }
  const data = useMissionControlData({
    filterKey,
    olderExpanded,
    olderLimit,
  });
  const { childrenByParent, projects, filteredProject, now, groups, unread, recentlyRead } = data;
  const activeFilter = filteredProject ? projectKey(filteredProject) : null;
  const attention: MissionControlItem[] = [];
  const running: MissionControlItem[] = [];
  for (const item of groups.working) {
    const family = childrenByParent.get(missionThreadKey(item.thread));
    if (needsInput(item) || family?.working.some(needsInput)) attention.push(item);
    else running.push(item);
  }
  const working = [...attention, ...running];
  const visible = [
    ...(workingOpen ? working : []),
    ...(unreadOpen ? unread : []),
    ...(recentOpen ? recentlyRead : []),
    ...groups.older,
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
  const open = useMissionNavigation({
    order: visible.map(({ thread }) => missionThreadKey(thread)),
    enabled: true,
    letters: !timeline && !creating,
  });
  const openThread: OpenThread = (parent, child, panel) =>
    open(
      scopeThreadRef(parent.environmentId, parent.id),
      child && scopeThreadRef(child.environmentId, child.id),
      panel === "agents",
    );
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (
      event.key !== "Escape" ||
      event.repeat ||
      event.isComposing ||
      isEditableFocused(event.target)
    )
      return false;
    if (creating) setCreating(false);
    else if (timeline) setTimeline(false);
    else return false;
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismiss inbox views only while this route owns keyboard input
  useEffect(() => registerCommands({}, { when: missionShortcutAllowed, onKeyDown }), [onKeyDown]);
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
  const showInbox = !timeline;
  const withSummary = useMissionSummaries(
    showInbox && workingOpen ? working : [],
    showInbox ? [...(unreadOpen ? unread : []), ...(recentOpen ? recentlyRead : [])] : [],
    showInbox ? groups.older : [],
  );
  const rows = (items: readonly MissionControlItem[], cards = false) =>
    items.map((item) => (
      <ThreadRow
        key={threadKey(item)}
        item={withSummary(item)}
        jumpLabel={jumpLabels.get(item.thread)}
        now={now}
        family={childrenByParent.get(missionThreadKey(item.thread))}
        working={cards}
        agents={missionTeamAgents(item.thread, childrenByParent.get(missionThreadKey(item.thread)))}
        projectLabel={labels.get(projectKey(item.project)) ?? item.project.title}
        filtered={filteredProject === item.project}
        onOpen={openThread}
        onFilter={onFilter}
      />
    ));
  return (
    <SidebarInset
      {...workspaceAreaProps("mission-control", 1)}
      ref={page}
      className="@container/control h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <div className="[-webkit-app-region:no-drag]">
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Back`}
            data-link-hint-target
            onClick={() => void navigateToMainApp()}
          >
            <ArrowLeftIcon />
          </Button>
        </div>
        <h1 className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold @max-xl/control:sr-only">
          <LayoutGridIcon className="size-4 shrink-0" />
          <span className="truncate">{gt`Control Plane`}</span>
        </h1>
        <div
          data-workspace-titlebar-controls
          className="flex min-w-0 items-center gap-1 [-webkit-app-region:no-drag] @max-xl/control:flex-1"
        >
          <SharedTooltipTrigger
            label={
              attention.length ? `${gt`Inbox`} · ${gt`Needs you`} (${attention.length})` : gt`Inbox`
            }
            side="bottom"
            render={
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Inbox`}
                aria-pressed={!timeline}
                onClick={() => setTimeline(false)}
              />
            }
          >
            <InboxIcon className={timeline ? undefined : "text-primary"} />
            {attention.length > 0 && (
              <span className="absolute end-0.5 top-0.5 size-1.5 rounded-full bg-warning-foreground" />
            )}
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={gt`Timeline`}
            side="bottom"
            render={
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Timeline`}
                aria-pressed={timeline}
                onClick={() => {
                  setCreating(false);
                  setTimeline(true);
                }}
              />
            }
          >
            <ChartNoAxesGanttIcon className={timeline ? "text-primary" : undefined} />
          </SharedTooltipTrigger>
          <RecentMainChatsButton />
          {activeFilter && (
            <Button size="icon-xs" variant="ghost-muted" onClick={() => onFilter(null)}>
              <XIcon />
              <span className="sr-only">
                <T>Show all projects</T>
              </span>
            </Button>
          )}
          <div className="ms-auto min-w-0 max-w-[min(28cqw,15rem)]">
            <ProjectPicker
              projects={projects}
              labels={labels}
              value={activeFilter}
              onChange={onFilter}
              allowAll
            />
          </div>
          {!timeline && (
            <Button
              size="compact"
              disabled={!projects.length}
              aria-expanded={creating}
              aria-label={creating ? gt`Close` : gt`New chat`}
              onClick={() => setCreating(!creating)}
            >
              {creating ? <XIcon /> : <PlusIcon />}
              <span className="@max-3xl/control:sr-only">
                {creating ? gt`Close` : gt`New chat`}
              </span>
            </Button>
          )}
        </div>
      </WorkspacePageHeader>
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 @3xl/control:px-7"
        key={timeline ? "timeline" : "inbox"}
        ref={timeline ? undefined : restoreScroll}
        onScroll={
          timeline
            ? undefined
            : (event) => {
                inboxScrollTop = event.currentTarget.scrollTop;
              }
        }
      >
        {creating && (
          <NewThread
            key={activeFilter}
            projects={data.scopedProjects}
            labels={labels}
            onSent={(parent) => {
              setCreating(false);
              setWorkingOpen(true);
              if (page.current) open(parseThreadKey(parent));
            }}
          />
        )}
        {timeline ? (
          <MissionControlTimeline
            items={[...groups.working, ...groups.recent, ...groups.older]}
            childrenByParent={childrenByParent}
            now={now}
            onOpen={openThread}
          />
        ) : (
          <div data-control-plane-inbox="" role="group" aria-label={gt`Inbox`}>
            <Section
              label={gt`Working`}
              count={working.length}
              expanded={workingOpen}
              toggle={() => setWorkingOpen(!workingOpen)}
            >
              {working.length > 0 ? (
                <div className="grid gap-3 pb-2 @3xl/control:grid-cols-2 @7xl/control:grid-cols-3">
                  {rows(working, true)}
                </div>
              ) : (
                <p className="px-2 pb-2 text-sm text-muted-foreground">{gt`No active threads`}</p>
              )}
            </Section>
            <Reviews projects={data.scopedProjects} />
            {unread.length > 0 && (
              <Section
                label={gt`Unread results`}
                count={unread.length}
                expanded={unreadOpen}
                toggle={() => setUnreadOpen(!unreadOpen)}
              >
                {rows(unread)}
              </Section>
            )}
            <Section
              label={gt`Recently completed`}
              count={recentlyRead.length}
              expanded={recentOpen}
              toggle={() => setRecentOpen(!recentOpen)}
            >
              {rows(recentlyRead)}
            </Section>
            <Section
              label={gt`Older threads`}
              count={data.olderCount}
              expanded={olderExpanded}
              toggle={() => setOlderExpanded(!olderExpanded)}
            >
              {rows(groups.older)}
              {data.olderFailed ? (
                <div
                  role="alert"
                  className="flex items-center gap-2 text-xs text-destructive-foreground"
                >
                  {gt`Could not load older threads.`}
                  <Button size="xs" variant="outline" onClick={data.retryOlder}>{gt`Retry`}</Button>
                </div>
              ) : data.olderLoading ? (
                <p className="p-2 text-xs text-muted-foreground">{gt`Loading…`}</p>
              ) : (
                groups.older.length < data.olderCount && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setOlderLimit(olderLimit + PAGE_SIZE)}
                  >{gt`Show more`}</Button>
                )
              )}
            </Section>
          </div>
        )}
      </div>
    </SidebarInset>
  );
}
