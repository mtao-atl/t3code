import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { threadSearchRecency } from "@t3tools/client-runtime/state/thread-search";
import { threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import {
  movedThreadCopyKeys,
  resolveListedAncestorThreadRef,
} from "@t3tools/client-runtime/state/threads";
import { EnvironmentMachineKind, ScopedThreadRef } from "@t3tools/contracts/environment";
import { KeybindingCommand } from "@t3tools/contracts/keybindings";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import { ProjectIconColor } from "@t3tools/contracts/project";
import { isMacPlatform, type ShortcutEventLike } from "@t3tools/shared/keybindings";
import { threadRecentUse } from "@t3tools/shared/paletteSearch";
import { useRouter, type AnyRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { use, useId, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import {
  findStepFromShortcut,
  resolveShortcutCommand,
  shortcutLabelForCommand,
} from "../../keybindings";
import { isEditableFocused } from "../../lib/editableFocus";
import { cn } from "../../lib/utils";
import {
  groupIconColor,
  PROJECT_ICON_COLORS,
  projectIconColorClassName,
} from "../../projectIconColors";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { registerCommands } from "../../shortcuts/dispatcher";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentIdentities, useEnvironmentMachines } from "../../state/environments";
import { environmentThreadShells } from "../../state/threads";
import {
  buildThreadRouteParams,
  isThreadRoutePathname,
  resolveThreadRouteRef,
} from "../../threadRoutes";
import { textDirection } from "~/textDirection";
import { useUiStateStore } from "../../uiStateStore";
import { useProjectLookups } from "../CommandPaletteLookups";
import { ProjectFavicon } from "../ProjectFavicon";
import { sidebarProviderEntriesAtom } from "../Sidebar";
import { resolveThreadLastVisitedAt, threadShortcutContext } from "../Sidebar.logic";
import {
  RelativeTimeLabel,
  resolveSidebarThreadStatus,
  SidebarProviderStack,
  ThreadTopStatusLabel,
  type SidebarProviderEntry,
} from "../sidebar/SidebarThreadRow";
import { CommandFooter, CommandListHeading, CommandOverlayPopup } from "../ui/command";
import { Kbd, KbdGroup } from "../ui/kbd";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import {
  openSwitcher,
  switcherKeyEvent,
  tapTarget,
  updateSwitcher,
  type SwitcherEvent,
  type SwitcherOpen,
  type SwitcherResult,
} from "./recentThreadSwitcher.logic";
import {
  mainChatVisits,
  RECENT_MAIN_CHAT_LIMIT,
  recentThreadList,
} from "./recentThreadVisits.logic";
import {
  readThreadVisits,
  recordThreadVisit,
  setRecentMainChatsOpener,
  setRecentThreadSwitcherOpen,
} from "./recentThreadVisitsStore";

const SHOW_DELAY_MS = 200;
const EMPTY_PROVIDER_ENTRIES: ReadonlyMap<string, SidebarProviderEntry> = new Map();

/** Every recent thread as a list, or only main chats as preview cards. */
type SwitcherMode = "threads" | "mainChats";

const MODE_COMMANDS: Record<SwitcherMode, ReadonlySet<KeybindingCommand>> = {
  threads: new Set(["thread.recent.next", "thread.recent.previous"]),
  mainChats: new Set(["thread.recentMain.next"]),
};

interface SwitcherView {
  readonly open: SwitcherOpen;
  readonly mode: SwitcherMode;
  /** The modifier the switcher lasts while held; null when its button opened it. */
  readonly holdKey: "Control" | "Meta" | null;
  // Read once, when the switcher opens.
  readonly now: string;
}

type SwitcherOpening = Omit<SwitcherView, "open">;

type Dispatch = (event: SwitcherEvent) => void;

const threadKeyOf = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

// Closed popups can stay mounted, so only open ones count.
const MODAL_SELECTOR =
  '[data-slot="dialog-popup"][data-open],[data-slot="media-dialog-popup"][data-open],[data-slot="alert-dialog-popup"][data-open],[data-slot="sheet-popup"][data-open]';

// Window listeners added after the dispatcher's, such as the chat's while the terminal is
// focused, act on handled keys too.
function takeEvent(event: KeyboardEvent) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

const withoutShift = (event: KeyboardEvent): ShortcutEventLike => ({
  type: event.type,
  key: event.key,
  code: event.code,
  metaKey: event.metaKey,
  ctrlKey: event.ctrlKey,
  altKey: event.altKey,
  shiftKey: false,
  getModifierState: (key) => event.getModifierState(key),
});

function createRecentThreadSwitcher(router: AnyRouter, registry: AtomRegistry.AtomRegistry) {
  let view: SwitcherView | null = null;
  let showTimer: ReturnType<typeof setTimeout> | null = null;
  let releaseKeys: (() => void) | null = null;
  let stop: (() => void) | null = null;
  const listeners = new Set<() => void>();

  // Persisted, non-archived, non-hidden, non-moved threads (includes subagents opened in main view).
  const openableThreads = () => {
    const active = registry
      .get(environmentThreadShells.visibleThreadShellsAtom)
      .filter((t) => t.archivedAt === null);
    const moved = movedThreadCopyKeys(active);
    return {
      active,
      openable: active.filter((t) => !moved.has(threadKey(scopeThreadRef(t.environmentId, t.id)))),
    };
  };
  const openableThreadKeys = () => new Set(openableThreads().openable.map(threadKeyOf));

  // Side chats, subagents, delegated tasks and workflow steps count as the main chat they belong to.
  const mainChats = () => {
    const { active, openable } = openableThreads();
    const keys = new Set(
      openable
        .filter((t) => isListedThreadLineage(t.lineage) && t.delegatedFrom == null)
        .map(threadKeyOf),
    );
    const mainChatOf = (key: string) => {
      const ref = parseScopedThreadKey(key);
      if (ref === null) return null;
      const main = scopedThreadKey(resolveListedAncestorThreadRef(ref, active));
      return keys.has(main) ? main : null;
    };
    return { keys, mainChatOf };
  };

  const routeThreadRef = () => resolveThreadRouteRef(router.state.matches.at(-1)?.params ?? {});

  const navigateTo = (key: string) => {
    const ref = parseScopedThreadKey(key);
    if (ref === null) return;
    void router.navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };

  const apply = (result: SwitcherResult, opening: SwitcherOpening | null = view) => {
    view = result.state === null || opening === null ? null : { ...opening, open: result.state };
    setRecentThreadSwitcherOpen(view !== null);
    for (const listener of listeners) listener();
    if (view === null) {
      clearTimeout(showTimer ?? undefined);
      showTimer = null;
      releaseKeys?.();
      releaseKeys = null;
    }
    // A thread archived or deleted while the list was open is not opened.
    if (result.switchTo !== null && openableThreadKeys().has(result.switchTo))
      navigateTo(result.switchTo);
  };

  const dispatch: Dispatch = (event) => {
    if (view !== null) apply(updateSwitcher(view.open, event));
  };

  const fillCandidates = () =>
    registry.get(environmentThreadShells.liveNavigationThreadShellsAtom).map((thread) => ({
      key: threadKeyOf(thread),
      // Not `threadSearchSubject`: its cache holds one subject per shell, the palette's.
      recentUse: threadRecentUse(threadSearchRecency(thread)),
    }));

  const readList = (mode: SwitcherMode, backwards: boolean) => {
    // The latest location already names a switch that has not resolved yet, so a quick second
    // tap sees where the first went.
    if (mode === "mainChats") {
      const main = mainChats();
      const { keys, ownCount } = recentThreadList(
        mainChatVisits(readThreadVisits(), main.mainChatOf),
        main.keys,
        fillCandidates,
        RECENT_MAIN_CHAT_LIMIT,
      );
      // Covered unless the window is on the first main chat or one of its side threads.
      const routeRef = resolveThreadRouteRef(
        router.matchRoutes(router.latestLocation).at(-1)?.params ?? {},
      );
      const current = routeRef ? main.mainChatOf(scopedThreadKey(routeRef)) : null;
      const covered = keys[0] === undefined || current !== keys[0];
      return { keys, options: { backwards, covered, ownCount } };
    }
    const { keys, ownCount } = recentThreadList(
      readThreadVisits(),
      openableThreadKeys(),
      fillCandidates,
    );
    // The first row is covered unless the window is on its thread.
    const firstRef = keys[0] === undefined ? null : parseScopedThreadKey(keys[0]);
    const covered =
      firstRef === null || !isThreadRoutePathname(router.latestLocation.pathname, firstRef);
    return { keys, options: { backwards, covered, ownCount } };
  };

  const onKeyDown = (event: KeyboardEvent) => {
    takeEvent(event);
    if (view === null) return true;
    const commands = MODE_COMMANDS[view.mode];
    const resolve = (press: ShortcutEventLike) =>
      resolveShortcutCommand(press, registry.get(primaryServerKeybindingsAtom), {
        matchCommand: (candidate) => commands.has(candidate),
        readContext: () => ({
          ...threadShortcutContext(routeThreadRef()),
          editableFocus: isEditableFocused(event.target),
        }),
      });
    const command = resolve(event);
    const unshiftedCommand =
      command === null && event.shiftKey ? resolve(withoutShift(event)) : null;
    const { holdKey } = view;
    const released = holdKey !== null && !(holdKey === "Meta" ? event.metaKey : event.ctrlKey);
    const switcherEvent = switcherKeyEvent(
      { key: event.key, shiftKey: event.shiftKey, released },
      command,
      unshiftedCommand,
    );
    if (switcherEvent !== null) dispatch(switcherEvent);
    return true;
  };

  const show = (list: ReturnType<typeof readList>, opening: SwitcherOpening) => {
    apply(openSwitcher(list.keys, list.options), opening);
    if (view === null) return;
    // Capture scopes run newest first, so this one beats any a component (the composer's stash)
    // registered since mount.
    releaseKeys = registerCommands({}, { capture: true, onKeyDown });
  };

  const open = (event: KeyboardEvent, mode: SwitcherMode, backwards = false) => {
    if (isCommandPaletteOpen() || document.querySelector(MODAL_SELECTOR) !== null) return false;
    // Find owns Mod+G throughout its pane, including after focus returns to the composer.
    if (mode === "mainChats" && findStepFromShortcut(event) !== null) {
      const pane =
        event.target instanceof Element ? event.target.closest("[data-side-chat-pane]") : null;
      const bar = document.querySelector("[data-thread-find-bar]:not([inert] *)");
      if (bar && bar.closest("[data-side-chat-pane]") === pane) return false;
    }
    takeEvent(event);
    const list = readList(mode, backwards);
    // Only Ctrl, or Command for main chats, is held for the list; any other binding switches at once.
    const holdKey = event.ctrlKey
      ? "Control"
      : mode === "mainChats" && event.metaKey
        ? "Meta"
        : null;
    if (holdKey === null) {
      const target = tapTarget(list.keys, list.options);
      if (target !== null) navigateTo(target);
      return;
    }
    show(list, { mode, holdKey, now: new Date().toISOString() });
    if (view !== null) showTimer = setTimeout(() => dispatch({ type: "show" }), SHOW_DELAY_MS);
  };

  const openMainChats = () => {
    if (view !== null) return;
    show(readList("mainChats", false), {
      mode: "mainChats",
      holdKey: null,
      now: new Date().toISOString(),
    });
    dispatch({ type: "show" });
  };

  const onKeyUp = (event: KeyboardEvent) => {
    if (view !== null && event.key === view.holdKey) dispatch({ type: "commit" });
  };
  const onBlur = () => dispatch({ type: "cancel" });
  // Once shown, the list's own backdrop takes outside presses.
  const onPointerDown = () => {
    if (view !== null && !view.open.shown) dispatch({ type: "cancel" });
  };
  const recordVisit = (ref: ScopedThreadRef | null) => {
    if (ref !== null) recordThreadVisit(scopedThreadKey(ref));
  };

  const start = () => {
    recordVisit(routeThreadRef());
    const disposers = [
      // onBeforeLoad counts a visit before its route resolves and still fires after redirects like /settings.
      router.subscribe("onBeforeLoad", ({ toLocation }) =>
        recordVisit(resolveThreadRouteRef(router.matchRoutes(toLocation).at(-1)?.params ?? {})),
      ),
      registerCommands(
        {
          "thread.recent.next": (event) => open(event, "threads"),
          "thread.recent.previous": (event) => open(event, "threads", true),
          "thread.recentMain.next": (event) => open(event, "mainChats"),
        },
        {
          capture: true,
          context: () => threadShortcutContext(routeThreadRef()),
          keybindings: () => registry.get(primaryServerKeybindingsAtom),
        },
      ),
    ];
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("pointerdown", onPointerDown, true);
    setRecentMainChatsOpener(openMainChats);
    return () => {
      for (const dispose of disposers) dispose();
      setRecentMainChatsOpener(null);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("pointerdown", onPointerDown, true);
      onBlur();
    };
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    if (listeners.size === 1) stop = start();
    return () => {
      listeners.delete(listener);
      if (listeners.size > 0) return;
      stop?.();
      stop = null;
    };
  };

  return { subscribe, getSnapshot: () => view, dispatch };
}

/** Tap to switch back, or hold to show the thread list or main chat cards. */
export function RecentThreadSwitcher() {
  const router = useRouter();
  const registry = use(RegistryContext);
  const [liveRegion, setLiveRegion] = useState<HTMLElement | null>(null);
  const [switcher] = useState(() => createRecentThreadSwitcher(router, registry));
  const view = useSyncExternalStore(switcher.subscribe, switcher.getSnapshot, switcher.getSnapshot);

  return (
    <>
      {/* Focus stays where it was, so the highlighted row is read out here. Mounted while closed:
          screen readers often skip a live region that arrives already holding text. */}
      <div ref={setLiveRegion} aria-live="polite" aria-atomic="true" className="sr-only" />
      {view?.open.shown ? (
        view.mode === "mainChats" ? (
          <RecentMainChatCards view={view} liveRegion={liveRegion} dispatch={switcher.dispatch} />
        ) : (
          <RecentThreadList view={view} liveRegion={liveRegion} dispatch={switcher.dispatch} />
        )
      ) : null}
    </>
  );
}

const scrollIntoView = (node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" });

function RecentThreadList(props: {
  readonly view: SwitcherView;
  readonly liveRegion: HTMLElement | null;
  readonly dispatch: Dispatch;
}) {
  const { open } = props.view;
  const headingId = useId();
  const projectLookups = useProjectLookups();
  const providerEntriesByEnvironment = useAtomValue(sidebarProviderEntriesAtom);
  const environmentMachineById = useEnvironmentMachines();
  const environmentLabelById = new Map(
    useEnvironmentIdentities().map((environment) => [environment.environmentId, environment.label]),
  );

  return (
    <div
      className="fixed inset-0 z-[130] [-webkit-app-region:no-drag]"
      onPointerDown={(event) => {
        event.preventDefault();
        props.dispatch({ type: "cancel" });
      }}
    >
      {/* Pressing on the list keeps focus where it was. */}
      <CommandOverlayPopup
        onPointerDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <div className="flex min-h-0 flex-col p-2">
          <CommandListHeading id={headingId}>
            <T>Recent threads</T>
          </CommandListHeading>
          <div
            role="listbox"
            aria-labelledby={headingId}
            className="min-h-0 overflow-y-auto overscroll-contain"
          >
            {open.order.map((key, index) => (
              <RecentThreadRow
                key={key}
                threadKey={key}
                index={index}
                view={props.view}
                projectLookups={projectLookups}
                environmentLabelById={environmentLabelById}
                environmentMachineById={environmentMachineById}
                providerEntriesByEnvironment={providerEntriesByEnvironment}
                liveRegion={props.liveRegion}
                dispatch={props.dispatch}
              />
            ))}
          </div>
        </div>
        <CommandFooter>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <KbdGroup>
              <Kbd>{isMacPlatform(navigator.platform) ? "⌃" : "Ctrl"}</Kbd>
              <span>
                <T>Release to open</T>
              </span>
            </KbdGroup>
            <KbdGroup>
              <Kbd>Esc</Kbd>
              <span>
                <T>Cancel</T>
              </span>
            </KbdGroup>
          </div>
        </CommandFooter>
      </CommandOverlayPopup>
    </div>
  );
}

interface SwitcherEntryProps {
  readonly threadKey: string;
  readonly index: number;
  readonly view: SwitcherView;
  readonly projectLookups: ReturnType<typeof useProjectLookups>;
  readonly environmentLabelById: ReadonlyMap<string, string>;
  readonly liveRegion: HTMLElement | null;
  readonly dispatch: Dispatch;
}

/** What a row and a card both show and read out; null for a thread gone since the list opened. */
function useSwitcherEntry({
  threadKey,
  index,
  view,
  projectLookups,
  environmentLabelById,
}: SwitcherEntryProps) {
  const thread = useQuietThreadShell(parseScopedThreadKey(threadKey));
  const gt = useGT();
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById[threadKey]);
  if (thread === null || thread.archivedAt !== null) return null;
  const current = index === 0 && !view.open.covered;
  const selected = index === view.open.highlight;
  const projectKey = `${thread.environmentId}:${thread.projectId}`;
  const project = projectLookups.projectByKey.get(projectKey) ?? null;
  const fallbackProjects = projectLookups.projectIconFallbacksByKey.get(projectKey) ?? [];
  const environmentLabel = environmentLabelById.get(thread.environmentId) ?? null;
  const { status, topStatus } = resolveSidebarThreadStatus(
    thread,
    resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt),
    threadWokeAt(thread, { now: view.now }),
    gt,
  );
  const spoken = [
    thread.title,
    project?.title,
    environmentLabel,
    topStatus?.label,
    current ? gt({ context: "the thread you are on now" })`current` : null,
    gt`${{ position: index + 1 }} of ${{ count: view.open.order.length }}`,
  ]
    .filter(Boolean)
    .join(", ");
  return {
    thread,
    project,
    fallbackProjects,
    environmentLabel,
    status,
    topStatus,
    current,
    selected,
    spoken,
  };
}

function RecentThreadRow(
  props: SwitcherEntryProps & {
    readonly environmentMachineById: ReadonlyMap<string, EnvironmentMachineKind>;
    readonly providerEntriesByEnvironment: ReadonlyMap<
      string,
      ReadonlyMap<string, SidebarProviderEntry>
    >;
  },
) {
  const { index, dispatch } = props;
  const gt = useGT();
  const entry = useSwitcherEntry(props);
  if (entry === null) return null;
  const { thread, project, environmentLabel, status, topStatus, current, selected, spoken } = entry;

  return (
    <div
      ref={selected ? scrollIntoView : undefined}
      role="option"
      aria-selected={selected}
      aria-label={spoken}
      className="flex cursor-default select-none items-center gap-2.5 rounded-sm px-2 py-1.5 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground"
      onClick={() => dispatch({ type: "choose", index })}
      // On macOS a primary click with Ctrl held, as the list is, is a context menu.
      onContextMenu={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        dispatch({ type: "choose", index });
      }}
    >
      {project ? (
        <ProjectFavicon
          project={project}
          fallbackProjects={entry.fallbackProjects}
          className="size-4 shrink-0"
        />
      ) : null}
      <span aria-hidden="true" className="flex min-w-0 flex-1 flex-col">
        <span className="flex h-5 min-w-0 items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate font-medium" dir={textDirection(thread.title)}>
            {thread.title}
          </span>
          <span className="flex shrink-0 items-center text-muted-foreground text-xs tabular-nums">
            {topStatus ? (
              <ThreadTopStatusLabel topStatus={topStatus} status={status} thread={thread} />
            ) : current ? (
              gt({ context: "the thread you are on now" })`Current`
            ) : (
              <RelativeTimeLabel timestamp={resolveThreadActivityTimestamp(thread)} />
            )}
          </span>
        </span>
        <span className="flex h-4 min-w-0 items-center gap-1.5 text-secondary-label text-xs">
          {project ? (
            <span className="max-w-[40%] shrink-0 truncate" dir={textDirection(project.title)}>
              {project.title}
            </span>
          ) : null}
          {environmentLabel !== null ? (
            <>
              {project ? <span className="shrink-0 text-muted-foreground/70">·</span> : null}
              <EnvironmentMachineIcon
                aria-hidden
                kind={props.environmentMachineById.get(thread.environmentId) ?? "server"}
                className="size-3.5 shrink-0 text-icon-muted"
              />
              <span className="min-w-0 flex-1 truncate" dir={textDirection(environmentLabel)}>
                {environmentLabel}
              </span>
            </>
          ) : (
            <span className="flex-1" />
          )}
          <span className="inline-flex shrink-0 items-center gap-1">
            <SidebarProviderStack
              thread={thread}
              providerEntryByInstanceId={
                props.providerEntriesByEnvironment.get(thread.environmentId) ??
                EMPTY_PROVIDER_ENTRIES
              }
            />
          </span>
        </span>
      </span>
      {selected && props.liveRegion ? createPortal(spoken, props.liveRegion) : null}
    </div>
  );
}

const HOLD_KEY_LABELS = { Meta: "⌘", Control: "⌃" } as const;

function RecentMainChatCards(props: {
  readonly view: SwitcherView;
  readonly liveRegion: HTMLElement | null;
  readonly dispatch: Dispatch;
}) {
  const { open, holdKey } = props.view;
  const headingId = useId();
  const gt = useGT();
  const projectLookups = useProjectLookups();
  const environmentLabelById = new Map(
    useEnvironmentIdentities().map((environment) => [environment.environmentId, environment.label]),
  );
  const shortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "thread.recentMain.next",
  );
  const mac = isMacPlatform(navigator.platform);

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/20 backdrop-blur-xs [-webkit-app-region:no-drag]"
      onPointerDown={(event) => {
        event.preventDefault();
        props.dispatch({ type: "cancel" });
      }}
    >
      {/* Pressing on the cards keeps focus where it was. */}
      <CommandOverlayPopup
        className="w-fit max-w-full"
        onPointerDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <div className="flex min-w-0 items-center gap-2 px-4 pt-3 pb-2 text-sm">
          <span id={headingId} className="truncate font-medium">
            <T>Recent main chats</T>
          </span>
          {shortcut ? <Kbd aria-hidden>{shortcut}</Kbd> : null}
          <span className="ms-auto shrink-0 text-muted-foreground text-xs tabular-nums">
            {gt`${{ position: open.highlight + 1 }} of ${{ count: open.order.length }}`}
          </span>
        </div>
        <div
          role="listbox"
          aria-labelledby={headingId}
          aria-orientation="horizontal"
          className="grid min-h-0 auto-cols-[clamp(8.5rem,17vw,11.5rem)] grid-flow-col justify-center-safe gap-2 overflow-x-auto overscroll-contain px-3 pb-3"
        >
          {open.order.map((key, index) => (
            <RecentMainChatCard
              key={key}
              threadKey={key}
              index={index}
              view={props.view}
              projectLookups={projectLookups}
              environmentLabelById={environmentLabelById}
              liveRegion={props.liveRegion}
              dispatch={props.dispatch}
            />
          ))}
        </div>
        <CommandFooter>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <KbdGroup>
              <Kbd>←</Kbd>
              <Kbd>→</Kbd>
              <span>
                <T>Move</T>
              </span>
            </KbdGroup>
            <KbdGroup>
              <Kbd>
                {holdKey === null
                  ? "↵"
                  : holdKey === "Control" && !mac
                    ? "Ctrl"
                    : HOLD_KEY_LABELS[holdKey]}
              </Kbd>
              <span>{holdKey === null ? <T>Open</T> : <T>Release to open</T>}</span>
            </KbdGroup>
            <KbdGroup>
              <Kbd>Esc</Kbd>
              <span>
                <T>Cancel</T>
              </span>
            </KbdGroup>
          </div>
        </CommandFooter>
      </CommandOverlayPopup>
    </div>
  );
}

const CARD_COLORS = PROJECT_ICON_COLORS.flatMap(({ value }) => (value === "gray" ? [] : [value]));

/** The project's own color, else one that stays with the thread. */
function cardColor(project: EnvironmentProject | null, threadKey: string): ProjectIconColor {
  const own = groupIconColor(project?.projectIcon ?? undefined);
  if (own !== undefined) return own;
  let hash = 0;
  for (let index = 0; index < threadKey.length; index += 1) {
    hash = (hash * 31 + threadKey.charCodeAt(index)) >>> 0;
  }
  return CARD_COLORS[hash % CARD_COLORS.length] ?? "blue";
}

function RecentMainChatCard(props: SwitcherEntryProps) {
  const { index, dispatch } = props;
  const entry = useSwitcherEntry(props);
  if (entry === null) return null;
  const { thread, project, environmentLabel, status, topStatus, selected, spoken } = entry;
  const summary = thread.source.latestVisibleMessage?.text
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 280);
  const place = [project?.title, environmentLabel].filter(Boolean).join(" · ");

  return (
    <div
      ref={selected ? scrollIntoView : undefined}
      role="option"
      aria-selected={selected}
      aria-label={spoken}
      className={cn(
        "flex min-w-0 cursor-default select-none flex-col gap-1.5 rounded-xl border-2 border-transparent p-1.5 hover:bg-current/5 aria-selected:border-current aria-selected:bg-current/10",
        projectIconColorClassName(cardColor(project, props.threadKey)),
      )}
      onClick={() => dispatch({ type: "choose", index })}
      // On macOS a primary click with Ctrl held is a context menu.
      onContextMenu={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        dispatch({ type: "choose", index });
      }}
    >
      <span
        aria-hidden="true"
        className="flex aspect-[1.24] max-h-36 min-h-0 flex-col gap-1.5 overflow-hidden rounded-lg bg-linear-to-br from-current/25 to-current/5 p-2.5 ring-1 ring-current/20 ring-inset"
      >
        <span className="flex h-4 min-w-0 items-center gap-1.5 text-xs">
          {project ? (
            <ProjectFavicon
              project={project}
              fallbackProjects={entry.fallbackProjects}
              className="size-4 shrink-0"
            />
          ) : null}
          <span className="ms-auto flex min-w-0 items-center text-muted-foreground tabular-nums">
            {topStatus ? (
              <ThreadTopStatusLabel topStatus={topStatus} status={status} thread={thread} />
            ) : (
              <RelativeTimeLabel timestamp={resolveThreadActivityTimestamp(thread)} />
            )}
          </span>
        </span>
        <span
          dir="auto"
          className="line-clamp-4 text-2xs leading-snug wrap-anywhere text-foreground"
        >
          {summary || thread.branch || thread.title}
        </span>
      </span>
      <span aria-hidden="true" className="flex min-w-0 flex-col px-0.5">
        <span dir="auto" className="truncate font-medium text-foreground text-xs">
          {thread.title}
        </span>
        {place ? <span className="truncate text-2xs text-muted-foreground">{place}</span> : null}
      </span>
      {selected && props.liveRegion ? createPortal(spoken, props.liveRegion) : null}
    </div>
  );
}
