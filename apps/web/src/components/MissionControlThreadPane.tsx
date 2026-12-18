import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  GitForkIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
} from "lucide-react";
import { Activity, use, useEffect, useRef, useState, type ReactNode, type Ref } from "react";

import { isElectron } from "../env";
import { useOpenSurfaceInMainView } from "../hooks/useOpenSurfaceInMainView";
import { useStableCallback } from "../hooks/useStableCallback";
import { isEditableFocused } from "../lib/editableFocus";
import { observeResize } from "../lib/observeResize";
import type { SideChatParentPanel } from "../lib/sideChatPane";
import { isTerminalFocused } from "../lib/terminalFocus";
import { useRightPanelStore, type RightPanelSurface } from "../rightPanelStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { registerCommands } from "../shortcuts/dispatcher";
import { backgroundVoiceInput, hasPresentedActiveVoiceInput } from "../speech/voiceInputSession";
import { useQuietThreadShell } from "../state/entities";
import { threadFamilies } from "../state/threads";
import type { Thread } from "../types";
import { MissionControlRelatedPane } from "./MissionControlRelatedPane";
import { MissionAgents, MissionThreadList, missionTeamAgents } from "./MissionControlTeam";
import { useOpenThreadFamily } from "./ThreadRouteView";
import { WorkspacePageHeader } from "./WorkspacePageHeader";
import { LinkedThreadPane } from "./chat/LinkedThreadPane";
import SideThreadPane from "./chat/SideThreadPane";
import { HiddenThreadContext } from "./chat/backgroundThread";
import { ESCAPE_LAYER_SELECTOR } from "./chat/composerFocusRedirect";
import { threadFindStoreOf } from "./chat/threadFindStore";
import { missionThreadKey, useMissionThreadGroups, type MissionGroups } from "./missionControlData";
import { missionShortcutAllowed, useMissionNavigation } from "./missionControlNavigation";
import { Button } from "./ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "./ui/menu";

export type MissionPanel = "thread" | "agents" | "sideChats";

function sideChatsOf(groups: MissionGroups) {
  return [...groups.working, ...groups.recent, ...groups.older].filter(
    ({ thread }) => thread.lineage.sideChat,
  );
}

export function MissionSideChats({
  groups,
  onSelect,
}: {
  groups: MissionGroups | undefined;
  onSelect: (thread: Thread) => void;
}) {
  const gt = useGT();
  if (!groups) return null;
  const chats = sideChatsOf(groups);
  if (!chats.length) return null;
  const count = groups.unreadSideChats;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            data-link-hint-target
            variant="ghost-muted"
            size="compact"
            aria-label={gt`Side chats`}
          />
        }
      >
        <MessageSquareIcon />
        {count > 0 ? (
          <span
            role="img"
            aria-label={gt`Unread side chats (${{ count }})`}
            className="rounded bg-info/15 px-1 text-info-foreground"
          >
            {count}
          </span>
        ) : (
          chats.length
        )}
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="end" aria-label={gt`Side chats`} className="max-w-80">
        {chats.map(({ thread, unread }) => (
          <MenuItem key={missionThreadKey(thread)} onClick={() => onSelect(thread)}>
            <MessageSquareIcon />
            <span className="min-w-0 truncate" dir="auto">
              {thread.title}
            </span>
            {unread && (
              <span
                role="img"
                aria-label={gt`Unread result`}
                className="ms-auto size-1.5 shrink-0 rounded-full bg-info"
              />
            )}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

export function MissionControlThreadPane({
  parent,
  parentPanel,
  server,
  surface,
  toolsOpen,
  onCloseTools,
  subagentsAvailable,
  onNewSideChat,
  header,
  headerRef,
  controls,
  children,
}: {
  parent: Thread;
  parentPanel: SideChatParentPanel;
  server: boolean;
  surface: RightPanelSurface | null;
  toolsOpen: boolean;
  onCloseTools: () => void;
  subagentsAvailable: boolean;
  onNewSideChat: (() => void) | undefined;
  header: ReactNode;
  headerRef: Ref<HTMLElement>;
  controls: ReactNode;
  children: ReactNode;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const hidden = use(HiddenThreadContext);
  const [rowWidth, setRowWidth] = useState(() => window.innerWidth);
  const wide = rowWidth >= 768;
  const ref = parentPanel.hostRef;
  const key = scopedThreadKey(ref);
  const main = useRef<HTMLDivElement>(null);
  useOpenThreadFamily(server ? ref : null, server);
  const family = threadFamilyRead(
    useAtomValue(threadFamilies.familyAtom(parent.environmentId, parent.id)),
  );
  const groups = useMissionThreadGroups(parent);
  const agents = missionTeamAgents(parent, groups);
  const chats = groups ? sideChatsOf(groups) : [];
  const child = surface?.kind === "thread" || surface?.kind === "linked-thread" ? surface : null;
  const childShell = useQuietThreadShell(
    child?.kind === "thread" ? scopeThreadRef(ref.environmentId, child.threadId) : null,
  );
  const openInMainView = useOpenSurfaceInMainView(ref);
  const hasAgents = agents.length > 0 || subagentsAvailable;
  const hasRelated = chats.length > 0 || hasAgents || !!child;
  const [selection, setSelection] = useState<{ key: string; panel: MissionPanel | undefined }>({
    key,
    panel: undefined,
  });
  if (selection.key !== key) setSelection({ key, panel: undefined });
  const panel =
    surface?.kind === "subagents" ? "agents" : selection.key === key ? selection.panel : undefined;
  const showAgents = child
    ? !childShell?.lineage.sideChat
    : hasAgents && (panel === "agents" || !chats.length);
  const showRelated =
    server && !toolsOpen && (!!child || (hasRelated && (panel ? panel !== "thread" : wide)));
  const showMain = wide || !showRelated;
  const focusParent = () => {
    const column = main.current?.querySelector<HTMLElement>("[data-chat-column]");
    (column?.hasAttribute("tabindex") ? column : main.current)?.focus({ preventScroll: true });
  };
  const onPanel = (next?: MissionPanel) => {
    if (surface) useRightPanelStore.getState().close(ref);
    setSelection({ key, panel: next });
    if (wide) focusParent();
    // On small screens the main chat is inert until the next render.
    else if (next === "thread") requestAnimationFrame(focusParent);
  };
  const backToList = () => onPanel(showAgents ? "agents" : "sideChats");
  const close = () => void navigate({ to: "/mission-control" });
  const openParent = useStableCallback((event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (!wide) onPanel("thread");
    else if (child) backToList();
    else focusParent();
  });
  const newChat = useStableCallback((event: KeyboardEvent) => {
    if (!onNewSideChat || toolsOpen) return false;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) onNewSideChat();
  });
  const onEscape = useStableCallback((event: KeyboardEvent) => {
    if (
      event.key !== "Escape" ||
      event.repeat ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.metaKey ||
      isTerminalFocused(document) ||
      hasPresentedActiveVoiceInput() ||
      backgroundVoiceInput() ||
      document.querySelector(ESCAPE_LAYER_SELECTOR) ||
      threadFindStoreOf(window).getState().threadKey !== null
    )
      return false;
    if (isEditableFocused(event.target) && event.target instanceof HTMLElement) {
      event.target.blur();
    } else if (toolsOpen) {
      onCloseTools();
      focusParent();
    } else if (child) backToList();
    else if (!wide && showRelated) onPanel("thread");
    else close();
    event.preventDefault();
    event.stopPropagation();
  });
  const openThread = useMissionNavigation({
    current: ref,
    enabled: !hidden && server,
    letters: !toolsOpen,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the route owns these shortcuts while its thread is in the foreground
  useEffect(() => {
    if (hidden || !server) return;
    const release = registerCommands(
      { "missionControl.openMainThread": openParent, "rightPanel.new": newChat },
      {
        capture: true,
        context: () => ({ rightPanelOpen: true, missionControlPreview: true }),
        when: missionShortcutAllowed,
      },
    );
    const releaseEscape = registerCommands(
      {},
      { when: missionShortcutAllowed, onKeyDown: onEscape },
    );
    return () => {
      release();
      releaseEscape();
    };
  }, [hidden, server, openParent, newChat, onEscape]);
  const switcher = hasRelated && (
    <div
      role="group"
      aria-label={gt`Threads`}
      className="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-3 py-2"
    >
      {!wide && (
        <Button
          size="compact"
          variant={!showRelated ? "outline" : "ghost-muted"}
          aria-pressed={!showRelated}
          onClick={() => onPanel("thread")}
        >
          {gt`Thread`}
        </Button>
      )}
      {chats.length > 0 && (
        <Button
          size="compact"
          variant={showRelated && !showAgents ? "outline" : "ghost-muted"}
          data-link-hint-target
          aria-label={gt`Side chats`}
          aria-pressed={showRelated && !showAgents}
          onClick={() => onPanel("sideChats")}
        >
          <MessageSquareIcon />
          {gt`Side chats`}
          <span className="tabular-nums text-muted-foreground">{chats.length}</span>
          {!!groups?.unreadSideChats && (
            <span
              className="size-1.5 rounded-full bg-info"
              role="img"
              aria-label={gt`Unread side chats (${{ count: groups.unreadSideChats }})`}
            />
          )}
        </Button>
      )}
      {hasAgents && (
        <Button
          size="compact"
          variant={showRelated && showAgents ? "outline" : "ghost-muted"}
          data-link-hint-target
          aria-label={gt`Agents`}
          aria-pressed={showRelated && showAgents}
          onClick={() => onPanel("agents")}
        >
          <GitForkIcon />
          {gt`Agents`}
          {agents.length > 0 && (
            <span className="tabular-nums text-muted-foreground">{agents.length}</span>
          )}
          {agents.some((agent) => agent.unread) && (
            <span
              role="img"
              aria-label={gt`Unread result`}
              className="size-1.5 rounded-full bg-info"
            />
          )}
        </Button>
      )}
    </div>
  );
  return (
    <section
      ref={(section) => {
        if (!section) return;
        const measure = () => setRowWidth(section.clientWidth);
        measure();
        return observeResize(section, measure);
      }}
      data-control-plane-thread={server ? key : undefined}
      aria-label={parent.title}
      className="@container/control flex min-h-0 min-w-0 flex-1 flex-col"
    >
      {header && (
        <WorkspacePageHeader
          ref={headerRef}
          data-chat-header
          electron={isElectron}
          className="border-b"
        >
          <Button
            size="icon-sm"
            variant="ghost-muted"
            data-link-hint-target
            aria-label={gt`Back to the list`}
            onClick={close}
          >
            <ArrowLeftIcon />
          </Button>
          <div className="flex min-w-0 flex-1 items-center">
            {header}
            {parent.branch && (
              <span className="hidden max-w-40 truncate font-mono text-xs text-muted-foreground @5xl/control:block">
                {parent.branch}
              </span>
            )}
          </div>
          <div
            data-workspace-titlebar-controls
            className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]"
          >
            {wide && hasRelated && (
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label={gt`Threads`}
                aria-expanded={showRelated}
                data-link-hint-target
                onClick={() => onPanel(showRelated ? "thread" : undefined)}
              >
                <MessagesSquareIcon />
              </Button>
            )}
            {controls}
          </div>
        </WorkspacePageHeader>
      )}
      {server && family === "failed" && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b p-2 text-xs text-destructive-foreground"
        >
          <T>Could not load this thread</T>
          <Button
            size="xs"
            variant="outline"
            onClick={() => threadFamilies.refresh(appAtomRegistry, parent.environmentId, parent.id)}
          >
            {gt`Retry`}
          </Button>
        </div>
      )}
      {!wide && server && !toolsOpen && switcher}
      <div className="flex min-h-0 flex-1">
        <div
          ref={main}
          tabIndex={-1}
          className={showMain ? "flex min-h-0 min-w-0 flex-1 outline-none" : "hidden"}
          inert={!showMain}
        >
          {children}
        </div>
        {showRelated && (
          <MissionControlRelatedPane
            inlineWidth={wide ? rowWidth : undefined}
            label={showAgents ? gt`Agents` : gt`Side chats`}
          >
            {wide && (!child || (chats.length > 0 && hasAgents)) && switcher}
            <Activity mode={child ? "hidden" : "visible"}>
              {showAgents ? (
                <MissionAgents key={key} threadRef={ref} items={agents} />
              ) : (
                groups && (
                  <MissionThreadList
                    key={key}
                    items={chats}
                    groups={groups}
                    label={gt`Side chats`}
                    onSelect={(thread) => {
                      if (thread.environmentId === ref.environmentId)
                        useRightPanelStore.getState().openThread(ref, thread.id);
                      else openThread(scopeThreadRef(thread.environmentId, thread.id));
                    }}
                  />
                )
              )}
            </Activity>
            {child?.kind === "linked-thread" ? (
              <LinkedThreadPane
                key={child.id}
                panelRef={ref}
                surface={child}
                visible
                onClose={backToList}
                onBackToSubagents={backToList}
                onOpenInMainView={() => openInMainView(child)}
              />
            ) : (
              child && (
                <SideThreadPane
                  key={child.id}
                  parentRef={ref}
                  surface={child}
                  parentPanel={parentPanel}
                  onClose={backToList}
                  onBackToSubagents={backToList}
                  onOpenInMainView={() => openInMainView(child)}
                />
              )
            )}
          </MissionControlRelatedPane>
        )}
      </div>
    </section>
  );
}
