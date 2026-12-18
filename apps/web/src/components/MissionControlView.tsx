import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpIcon,
  ChartNoAxesGanttIcon,
  ChevronDownIcon,
  GitForkIcon,
  InboxIcon,
  LayoutGridIcon,
  PlusIcon,
  ReplyIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { composerSubmissionIntentForKey } from "../composer-logic";
import { isElectron } from "../env";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useClientSettings } from "../hooks/useSettings";
import { useHasSoftwareKeyboard, useSoftwareKeyboardOpen } from "../hooks/useSoftwareKeyboardOpen";
import { useStableCallback } from "../hooks/useStableCallback";
import { shortcutLabelForCommand } from "../keybindings";
import { isEditableFocused } from "../lib/editableFocus";
import { cn } from "../lib/utils";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { registerCommands, type CommandHandlers } from "../shortcuts/dispatcher";
import { useEnvironments } from "../state/environments";
import { primaryServerKeybindingsAtom } from "../state/server";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatElapsedDurationLabel, formatRelativeTimeLabel } from "../timestampFormat";
import type { Project, Thread } from "../types";
import { MissionAgentCard, MissionAvatar, missionTeamAgents } from "./MissionControlTeam";
import {
  MissionControlThreadPane,
  MissionSideChats,
  type MissionPanel,
} from "./MissionControlThreadPane";
import { MissionControlTimeline } from "./MissionControlTimeline";
import { ProjectFavicon } from "./ProjectFavicon";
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
import { isRecentThreadSwitcherOpen } from "./recentThreads/recentThreadVisitsStore";
import { useNavigateToMainApp } from "./sidebar/mainAppLocation";
import { Button } from "./ui/button";
import { InputGroup, InputGroupAddon } from "./ui/input-group";
import { Kbd } from "./ui/kbd";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";
import { SidebarInset } from "./ui/sidebar";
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

type Selection = { parent: string; child?: string | undefined; panel?: MissionPanel | undefined };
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
        <MissionAvatar thread={thread} size={working ? 36 : 30} />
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
              <span className="size-1.5 shrink-0 rounded-full bg-current" />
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
              : formatRelativeTimeLabel(timestamp, now, m)}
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
      {activeChild && agents.includes(activeChild) && (
        <div className="flex min-w-0 ps-10">
          <Button
            size="xs"
            variant="ghost-warning"
            data-link-hint-target
            onClick={() => onOpen(thread, activeChild.thread)}
          >
            <GitForkIcon />
            <span className="max-w-[55cqw] truncate" dir="auto">
              {activeChild.thread.title}
            </span>
          </Button>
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

export function MissionControlView() {
  const gt = useGT();
  const navigateToMainApp = useNavigateToMainApp();
  const wide = useMediaQuery("md");
  const page = useRef<HTMLElement>(null);
  const scrollTop = useRef(0);
  const restoreScroll = useStableCallback((node: HTMLDivElement | null) => {
    if (node) node.scrollTop = scrollTop.current;
  });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [creating, setCreating] = useState(false);
  const [timeline, setTimeline] = useState(false);
  const [filterKey, setFilterKey] = useState<string | null>(null);
  const [workingOpen, setWorkingOpen] = useState(true);
  const [unreadOpen, setUnreadOpen] = useState(true);
  const [recentOpen, setRecentOpen] = useState(true);
  const [olderExpanded, setOlderExpanded] = useState(false);
  const [olderLimit, setOlderLimit] = useState(PAGE_SIZE);
  function openThread(parent: Thread, child?: Thread, panel?: MissionPanel) {
    // Keep focus on the page while the outgoing conversation unmounts.
    page.current?.focus({ preventScroll: true });
    setCreating(false);
    setSelection({
      parent: missionThreadKey(parent),
      child: child && missionThreadKey(child),
      panel,
    });
  }
  function closeThread() {
    page.current?.focus({ preventScroll: true });
    setSelection(null);
  }
  function onFilter(key: string | null) {
    setFilterKey(key);
    setOlderLimit(PAGE_SIZE);
    setSelection(null);
  }
  const data = useMissionControlData({
    filterKey,
    parentKey: selection?.parent,
    olderExpanded,
    olderLimit,
  });
  const {
    selectedParent,
    selectedProject,
    childrenByParent,
    projects,
    filteredProject,
    now,
    groups,
    unread,
    recentlyRead,
  } = data;
  const activeFilter = filteredProject ? projectKey(filteredProject) : null;
  const attention: MissionControlItem[] = [];
  const running: MissionControlItem[] = [];
  const teams = new Map<Thread, MissionControlItem[]>();
  const workingAgents: { parent: Thread; agent: MissionControlItem }[] = [];
  for (const item of groups.working) {
    const family = childrenByParent.get(missionThreadKey(item.thread));
    const agents = missionTeamAgents(item.thread, family);
    teams.set(item.thread, agents);
    for (const agent of agents) {
      if (agent.status === "working" || agent.status === "preparing" || agent.status === "waiting")
        workingAgents.push({ parent: item.thread, agent });
    }
    if (needsInput(item) || family?.working.some(needsInput)) attention.push(item);
    else running.push(item);
  }
  const working = [...attention, ...running];
  const workingCount = working.length + workingAgents.length;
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
  const navigate = useStableCallback(
    (event: KeyboardEvent, target: number | "previous" | "next") => {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || !visible.length) return;
      const current = visible.findIndex(({ thread }) => thread === selectedParent);
      const item =
        typeof target === "number"
          ? visible[target]
          : target === "next"
            ? (visible[current + 1] ?? visible[0])
            : visible.at(current > 0 ? current - 1 : -1);
      if (item) openThread(item.thread);
    },
  );
  const family = selection ? childrenByParent.get(selection.parent) : undefined;
  const selectedChild =
    family && selection?.child
      ? [...family.working, ...family.recent, ...family.older].find(
          ({ thread }) => missionThreadKey(thread) === selection.child,
        )?.thread
      : undefined;
  function back() {
    if (selectedParent && selectedChild) {
      openThread(
        selectedParent,
        undefined,
        selectedChild.lineage.sideChat ? "sideChats" : "agents",
      );
    } else if (!wide && selectedParent && selection?.panel && selection.panel !== "thread") {
      openThread(selectedParent);
    } else closeThread();
  }
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.isComposing ||
      isEditableFocused(event.target)
    )
      return false;
    if ((!timeline || selectedParent) && !creating && (event.key === "j" || event.key === "k")) {
      navigate(event, event.key === "j" ? "next" : "previous");
      return;
    }
    if (event.key !== "Escape" || event.repeat) return false;
    if (creating) setCreating(false);
    else if (selectedParent) back();
    else if (timeline) setTimeline(false);
    else return false;
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the same thread order across the inbox and its chat pages.
  useEffect(() => {
    const commands: CommandHandlers = {
      "thread.previous": (event) => navigate(event, "previous"),
      "thread.next": (event) => navigate(event, "next"),
    };
    for (const [index, command] of THREAD_JUMP_KEYBINDING_COMMANDS.entries())
      commands[command] = (event) => navigate(event, index);
    const when = (event: KeyboardEvent) =>
      !isCommandPaletteOpen() &&
      !isModelPickerOpen() &&
      !isRecentThreadSwitcherOpen() &&
      event.target instanceof Element &&
      !event.target.closest('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]');
    const release = registerCommands(commands, { capture: true, when });
    const releaseKeys = registerCommands({}, { when, onKeyDown });
    return () => {
      release();
      releaseKeys();
    };
  }, [navigate, onKeyDown]);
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
  const showInbox = !timeline && !selectedParent;
  const withSummary = useMissionSummaries(
    showInbox && workingOpen ? [...working, ...workingAgents.map(({ agent }) => agent)] : [],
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
        agents={
          teams.get(item.thread) ??
          missionTeamAgents(item.thread, childrenByParent.get(missionThreadKey(item.thread)))
        }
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
      {selectedParent && selectedProject ? (
        <MissionControlThreadPane
          key={missionThreadKey(selectedParent)}
          parent={selectedParent}
          project={selectedProject}
          projectLabel={labels.get(projectKey(selectedProject)) ?? selectedProject.title}
          child={selectedChild}
          groups={family}
          wide={wide}
          panel={selection?.panel}
          onPanel={(panel) => openThread(selectedParent, undefined, panel)}
          onBack={back}
          onSideChatOpened={(sideChat) => {
            // A fork can finish after the user has switched pages.
            setSelection((current) =>
              current === selection && current
                ? { parent: current.parent, child: missionThreadKey(sideChat) }
                : current,
            );
          }}
          onSelect={(child) => openThread(selectedParent, child)}
          onClose={closeThread}
        />
      ) : (
        <>
          <WorkspacePageHeader
            electron={isElectron}
            className="border-b pl-(--workspace-controls-left)!"
          >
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
              <div className="flex items-center">
                <Button
                  size="compact"
                  variant={timeline ? "ghost-muted" : "outline"}
                  aria-pressed={!timeline}
                  onClick={() => setTimeline(false)}
                >
                  <InboxIcon />
                  <span className="@max-2xl/control:sr-only">{gt`Inbox`}</span>
                  {attention.length > 0 && (
                    <span className="rounded bg-warning-surface px-1 text-warning-foreground">
                      <span className="sr-only">{gt`Needs you`}</span>
                      {attention.length}
                    </span>
                  )}
                </Button>
                <Button
                  size="compact"
                  variant={timeline ? "outline" : "ghost-muted"}
                  aria-pressed={timeline}
                  onClick={() => {
                    setCreating(false);
                    setTimeline(true);
                  }}
                >
                  <ChartNoAxesGanttIcon />
                  <span className="@max-2xl/control:sr-only">{gt`Timeline`}</span>
                </Button>
              </div>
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
                    scrollTop.current = event.currentTarget.scrollTop;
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
                  setSelection((current) =>
                    current === selection ? { parent, child: undefined } : current,
                  );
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
                  count={workingCount}
                  expanded={workingOpen}
                  toggle={() => setWorkingOpen(!workingOpen)}
                >
                  {workingCount ? (
                    <div className="grid gap-3 pb-2 @3xl/control:grid-cols-2 @7xl/control:grid-cols-3">
                      {rows(working, true)}
                      {workingAgents.map(({ parent, agent }) => (
                        <MissionAgentCard
                          key={threadKey(agent)}
                          parent={parent}
                          now={now}
                          item={withSummary(agent)}
                          onSelect={(child) => openThread(parent, child)}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="px-2 pb-2 text-sm text-muted-foreground">{gt`No active threads`}</p>
                  )}
                </Section>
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
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={data.retryOlder}
                      >{gt`Retry`}</Button>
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
        </>
      )}
    </SidebarInset>
  );
}
