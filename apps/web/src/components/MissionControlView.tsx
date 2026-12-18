import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowUpIcon,
  ChartNoAxesGanttIcon,
  ChevronDownIcon,
  GitForkIcon,
  InboxIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  PlusIcon,
  ReplyIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { composerSubmissionIntentForKey } from "../composer-logic";
import { isElectron } from "../env";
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
import { MissionAvatar, missionTeamAgents } from "./MissionControlTeam";
import { MissionControlThreadPane } from "./MissionControlThreadPane";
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
    <div className="rounded-xl border bg-card p-4">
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

type Selection = { parent: string; child: string | undefined };
type OpenThread = (thread: Thread, child?: Thread) => void;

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
  selection,
}: {
  item: MissionControlItem;
  jumpLabel: string | undefined;
  now: number;
  projectLabel: string;
  filtered: boolean;
  onFilter: (key: string | null) => void;
  family: MissionGroups | undefined;
  onOpen: OpenThread;
  selection: Selection | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread, unread } = item;
  const selected = selection?.parent === missionThreadKey(thread);
  const response = useMissionControlAction(thread);
  const { action, question, requestId } = response;
  const { sendPrompt } = useMissionControlActions();
  const target = JSON.stringify([threadKey(item), requestId]);
  const hasDraft = useAtomValue(drafts, (map) => map.has(target));
  const [editing, setEditing] = useState(hasDraft);
  const agents = missionTeamAgents(thread, family);
  const sideChats = family
    ? [...family.working, ...family.recent, ...family.older].filter(
        (child) => child.thread.lineage.sideChat,
      )
    : [];
  const sideCount = family?.unreadSideChats ?? 0;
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
        "min-w-0 rounded-lg border border-transparent p-2 hover:bg-accent/60",
        selected && "border-info/25 bg-info/5",
      )}
    >
      <div className="relative flex items-center gap-2.5">
        <MissionAvatar thread={thread} size={30} />
        <div className="min-w-0 flex-1">
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
            aria-current={selected && !selection.child ? "true" : undefined}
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
              className={cn("truncate text-sm", unread ? "font-semibold" : "font-medium")}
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
          <GitForkIcon aria-label={gt`Team`} className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        {sideCount > 0 && (
          <button
            type="button"
            onClick={() => onOpen(thread)}
            className="relative flex shrink-0 cursor-pointer items-center gap-1 rounded bg-info/10 px-1 text-xs text-info-foreground"
          >
            <span role="img" aria-label={gt`Unread side chats (${{ count: sideCount }})`}>
              <MessageSquareIcon className="size-3" />
            </span>
            {sideCount}
          </button>
        )}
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
      <div className="mt-1 flex items-start gap-1 pl-10">
        <p
          className={cn(
            "min-w-0 flex-1 text-xs wrap-anywhere text-secondary-label",
            !question && "line-clamp-2",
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
      {activeChild && !activeChild.thread.lineage.sideChat && agents.includes(activeChild) && (
        <button
          type="button"
          className="mt-1 flex w-full cursor-pointer items-center gap-1.5 rounded py-1 pl-10 text-xs text-warning-foreground hover:underline"
          onClick={() => onOpen(thread, activeChild.thread)}
          data-link-hint-target
        >
          <GitForkIcon className="size-3 shrink-0" />
          <span dir="auto" className="truncate">
            {activeChild.thread.title}
          </span>
        </button>
      )}
      {sideChats.length > 0 && (
        <div className="mt-1 max-h-36 overflow-y-auto pl-7">
          {sideChats.map((side) => (
            <button
              key={missionThreadKey(side.thread)}
              type="button"
              data-link-hint-target
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
              aria-pressed={selected && selection.child === missionThreadKey(side.thread)}
              onClick={() => onOpen(thread, side.thread)}
            >
              <MessageSquareIcon className="size-3.5 shrink-0" />
              <span dir="auto" className="truncate">
                {side.thread.title}
              </span>
              {side.unread && (
                <span
                  role="img"
                  aria-label={gt`Unread result`}
                  className="size-1.5 shrink-0 rounded-full bg-info"
                />
              )}
              {needsInput(side) && (
                <span
                  className="ml-auto size-1.5 shrink-0 rounded-full bg-warning"
                  aria-label={gt`Needs you`}
                />
              )}
            </button>
          ))}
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
    <section aria-label={label}>
      <h2>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={expanded}
          className="flex w-full cursor-pointer items-center gap-1.5 px-1 py-2 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ChevronDownIcon className={cn("size-3", !expanded && "-rotate-90")} />
          {label}
          <span className="tabular-nums">{count}</span>
        </button>
      </h2>
      {expanded && children}
    </section>
  );
}

export function MissionControlView() {
  const gt = useGT();
  const inbox = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [creating, setCreating] = useState(false);
  const [timeline, setTimeline] = useState(false);
  const [filterKey, setFilterKey] = useState<string | null>(null);
  const [attentionOpen, setAttentionOpen] = useState(true);
  const [unreadOpen, setUnreadOpen] = useState(true);
  const [workingOpen, setWorkingOpen] = useState(true);
  const [recentOpen, setRecentOpen] = useState(true);
  const [olderExpanded, setOlderExpanded] = useState(false);
  const [olderLimit, setOlderLimit] = useState(PAGE_SIZE);
  function openThread(parent: Thread, child?: Thread) {
    // Reading a result moves its row. Keep focus off the outgoing row or child so recovery
    // doesn't enter Insert mode in the parent.
    inbox.current?.focus({ preventScroll: true });
    setTimeline(false);
    setCreating(false);
    setSelection({ parent: missionThreadKey(parent), child: child && missionThreadKey(child) });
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
    resultParents,
  } = data;
  function openResult(item: MissionControlItem) {
    const parent = resultParents.get(missionThreadKey(item.thread));
    if (parent) openThread(parent, item.thread);
    else openThread(item.thread);
  }
  const activeFilter = filteredProject ? projectKey(filteredProject) : null;
  const attention: MissionControlItem[] = [];
  const working: MissionControlItem[] = [];
  for (const item of groups.working) {
    const family = childrenByParent.get(missionThreadKey(item.thread));
    if (needsInput(item) || family?.working.some(needsInput)) attention.push(item);
    else working.push(item);
  }
  // A child result opens in its parent and must not take a main-chat shortcut slot.
  const unreadMain = unreadOpen
    ? unread.filter((item) => !resultParents.has(missionThreadKey(item.thread)))
    : [];
  const visible = [
    ...(attentionOpen ? attention : []),
    ...unreadMain,
    ...(workingOpen ? working : []),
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
    if (!timeline && !creating && (event.key === "j" || event.key === "k")) {
      navigate(event, event.key === "j" ? "next" : "previous");
      return;
    }
    if (event.key !== "Escape" || event.repeat) return false;
    if (creating) setCreating(false);
    else if (timeline) setTimeline(false);
    else if (selectedChild && selectedParent) openThread(selectedParent);
    else if (selectedParent) setSelection(null);
    else return false;
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scope thread navigation to the dashboard and both embedded conversations.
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
  const withSummary = useMissionSummaries(
    timeline ? [] : groups.working,
    timeline ? [] : [...unreadMain, ...(recentOpen ? recentlyRead : [])],
    timeline ? [] : groups.older,
  );
  const rows = (items: readonly MissionControlItem[]) =>
    items.map((item) => {
      const owner = resultParents.get(missionThreadKey(item.thread));
      if (owner) {
        const Icon = item.thread.lineage.sideChat ? MessageSquareIcon : GitForkIcon;
        return (
          <button
            key={threadKey(item)}
            type="button"
            data-link-hint-target
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg p-2 text-start hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={() => openResult(item)}
          >
            <MissionAvatar thread={item.thread} size={30} />
            <span className="min-w-0 flex-1">
              <span dir="auto" className="block truncate text-sm font-semibold">
                <span
                  role="img"
                  aria-label={gt`Unread result`}
                  className="me-1.5 inline-block size-2 rounded-full bg-info align-middle"
                />
                {item.thread.lineage.sideChat
                  ? item.thread.title
                  : formatSubagentDisplayTitle(item.thread.title)}
              </span>
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Icon className="size-3 shrink-0" />
                <span
                  className="truncate"
                  dir="auto"
                >{gt`Part of ${{ thread: owner.title }}`}</span>
              </span>
            </span>
          </button>
        );
      }
      return (
        <ThreadRow
          key={threadKey(item)}
          item={withSummary(item)}
          jumpLabel={jumpLabels.get(item.thread)}
          now={now}
          family={childrenByParent.get(missionThreadKey(item.thread))}
          selection={selection}
          projectLabel={labels.get(projectKey(item.project)) ?? item.project.title}
          filtered={filteredProject === item.project}
          onOpen={openThread}
          onFilter={onFilter}
        />
      );
    });
  const top = (attentionOpen && attention[0]) || (unreadOpen && unread[0]) || visible[0];
  const first = top && withSummary(top);
  const preview = selectedParent && selectedProject;
  return (
    <SidebarInset
      {...workspaceAreaProps("mission-control", 1)}
      className="@container/control h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium">
          <LayoutGridIcon className="size-4 shrink-0" />
          <span className="truncate @max-xl/control:sr-only">{gt`Control Plane`}</span>
        </h1>
        <div
          data-workspace-titlebar-controls
          className="flex min-w-0 items-center gap-1 [-webkit-app-region:no-drag]"
        >
          <div className="flex items-center rounded-lg bg-muted/60 p-0.5">
            <Button
              size="compact"
              variant={timeline ? "ghost-muted" : "outline"}
              aria-pressed={!timeline}
              onClick={() => setTimeline(false)}
            >
              <InboxIcon />
              {gt`Inbox`}
              {attention.length > 0 && (
                <span className="rounded bg-warning-surface px-1 text-warning-foreground">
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
              {gt`Timeline`}
            </Button>
          </div>
          <RecentMainChatsButton />
        </div>
      </WorkspacePageHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-3 @3xl/control:p-5">
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 flex-1 truncate text-xl font-semibold tracking-tight">
            {timeline ? gt`Timeline` : gt`Inbox`}
          </h2>
          {activeFilter && (
            <Button size="icon-xs" variant="ghost-muted" onClick={() => onFilter(null)}>
              <XIcon />
              <span className="sr-only">
                <T>Show all projects</T>
              </span>
            </Button>
          )}
          <div className="min-w-0 max-w-[40%]">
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
              <span className="@max-md/control:sr-only">{creating ? gt`Close` : gt`New chat`}</span>
            </Button>
          )}
        </div>
        {creating && (
          <NewThread
            key={activeFilter}
            projects={data.scopedProjects}
            labels={labels}
            onSent={(parent) => {
              setCreating(false);
              setWorkingOpen(true);
              setAttentionOpen(true);
              setSelection((current) =>
                current === selection ? { parent, child: undefined } : current,
              );
            }}
          />
        )}
        {timeline ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <MissionControlTimeline
              items={[...groups.working, ...groups.recent, ...groups.older]}
              childrenByParent={childrenByParent}
              now={now}
              onOpen={openThread}
            />
          </div>
        ) : (
          <div
            ref={inbox}
            tabIndex={-1}
            role="group"
            aria-label={gt`Inbox`}
            className="flex min-h-0 flex-1 overflow-hidden rounded-xl border bg-card"
          >
            <div
              data-control-plane-inbox=""
              className={cn(
                "min-h-0 w-full overflow-y-auto overscroll-contain bg-muted/20 p-2 @2xl/control:w-[clamp(16rem,34%,25rem)] @2xl/control:shrink-0 @2xl/control:border-r",
                preview && "@max-2xl/control:hidden",
              )}
            >
              {attention.length > 0 && (
                <Section
                  label={gt`Needs you`}
                  count={attention.length}
                  expanded={attentionOpen}
                  toggle={() => setAttentionOpen(!attentionOpen)}
                >
                  {rows(attention)}
                </Section>
              )}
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
                label={gt`Working`}
                count={working.length}
                expanded={workingOpen}
                toggle={() => setWorkingOpen(!workingOpen)}
              >
                {rows(working)}
              </Section>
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
            {selectedParent && selectedProject ? (
              <MissionControlThreadPane
                key={missionThreadKey(selectedParent)}
                parent={selectedParent}
                project={selectedProject}
                projectLabel={labels.get(projectKey(selectedProject)) ?? selectedProject.title}
                child={selectedChild}
                groups={family}
                onSideChatOpened={(sideChat) => {
                  // A fork can finish after a different parent or child was selected.
                  setSelection((current) =>
                    current === selection && current
                      ? { ...current, child: missionThreadKey(sideChat) }
                      : current,
                  );
                }}
                onSelect={(child) => openThread(selectedParent, child)}
                onClose={() => setSelection(null)}
              />
            ) : (
              <div className="scrollbar-gutter-both hidden min-w-0 flex-1 flex-col items-center justify-center gap-3 overflow-auto p-6 text-center @2xl/control:flex">
                {first ? (
                  <>
                    <MissionAvatar thread={first.thread} size={44} />
                    <span className="text-xs text-muted-foreground">
                      {labels.get(projectKey(first.project))}
                    </span>
                    <h2 className="max-w-md text-lg font-semibold wrap-anywhere" dir="auto">
                      {first.thread.title}
                    </h2>
                    {first.summary && (
                      <p
                        className="max-w-md text-sm wrap-anywhere text-muted-foreground"
                        dir="auto"
                      >
                        {first.summary}
                      </p>
                    )}
                    <Button
                      data-link-hint-target
                      size="sm"
                      variant="outline"
                      onClick={() => openResult(first)}
                    >{gt`Open thread`}</Button>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">{gt`No active threads`}</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </SidebarInset>
  );
}
