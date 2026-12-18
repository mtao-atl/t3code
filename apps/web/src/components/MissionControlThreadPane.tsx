import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import { AuthOrchestrationOperateScope, isDelegatedAppThread } from "@t3tools/contracts";
import { orchestrationV2WorktreePending } from "@t3tools/shared/orchestrationV2ThreadError";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  GitForkIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { useComposerDraftStore } from "../composerDraftStore";
import { ComposerHandleContext } from "../composerHandleContext";
import { isElectron } from "../env";
import { shortcutLabelForCommand } from "../keybindings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { registerCommands } from "../shortcuts/dispatcher";
import { useQuietThreadProjection, useServerConfigs } from "../state/entities";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { threadFamilies } from "../state/threads";
import { useThreadPopout } from "../threadPopoutStore";
import { buildThreadRouteParams } from "../threadRoutes";
import type { Project, Thread } from "../types";
import ChatView from "./ChatView";
import { MissionControlTeam, missionTeamAgents } from "./MissionControlTeam";
import { ProjectFavicon } from "./ProjectFavicon";
import { PoppedOutThreadState } from "./ThreadPopoutHost";
import { useOpenThreadFamily } from "./ThreadRouteView";
import { WorkspacePageHeader } from "./WorkspacePageHeader";
import { BackgroundThreadContext } from "./chat/backgroundThread";
import { useSideChat } from "./chat/useSideChat";
import { missionThreadKey, type MissionGroups } from "./missionControlData";
import { RecentMainChatsButton } from "./recentThreads/RecentMainChatsButton";
import { recordThreadVisit } from "./recentThreads/recentThreadVisitsStore";
import { Button } from "./ui/button";
import { Kbd } from "./ui/kbd";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "./ui/menu";
import { toastManager } from "./ui/toast";

export function MissionSideChats({
  groups,
  onSelect,
  compact = false,
}: {
  groups: MissionGroups | undefined;
  onSelect: (thread: Thread) => void;
  compact?: boolean;
}) {
  const gt = useGT();
  if (!groups) return null;
  const chats = [...groups.working, ...groups.recent, ...groups.older].filter(
    ({ thread }) => thread.lineage.sideChat,
  );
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
        {!compact && <span className="hidden @3xl/control:inline">{gt`Side chats`}</span>}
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

function Conversation({
  thread,
  onSideChatOpened,
}: {
  thread: Thread;
  onSideChatOpened?: ((sideChat: Thread) => void) | undefined;
}) {
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const poppedOut = useThreadPopout(ref);
  return (
    <div data-side-chat-pane={thread.id} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {poppedOut ? (
        <PoppedOutThreadState threadRef={ref} />
      ) : (
        <BackgroundThreadContext value>
          <ComposerHandleContext value={null}>
            <ChatView
              key={scopedThreadKey(ref)}
              environmentId={thread.environmentId}
              threadId={thread.id}
              routeKind="server"
              embedded="mission-control"
              onPreviewSideChatOpened={onSideChatOpened}
            />
          </ComposerHandleContext>
        </BackgroundThreadContext>
      )}
    </div>
  );
}

export function MissionControlThreadPane({
  parent,
  project,
  projectLabel,
  child,
  groups,
  team,
  onTeam,
  onBack,
  onSideChatOpened,
  onSelect,
  onClose,
}: {
  parent: Thread;
  project: Project;
  projectLabel: string;
  child: Thread | undefined;
  groups: MissionGroups | undefined;
  team: boolean;
  onTeam: () => void;
  onBack: () => void;
  onSideChatOpened: (thread: Thread) => void;
  onSelect: (child?: Thread) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const ref = scopeThreadRef(parent.environmentId, parent.id);
  useOpenThreadFamily(ref, true);
  const family = threadFamilyRead(
    useAtomValue(threadFamilies.familyAtom(parent.environmentId, parent.id)),
  );
  const agents = missionTeamAgents(parent, groups);
  const showTeam = team && !child && agents.length > 0;
  const active = child ?? parent;
  const key = scopedThreadKey(ref);
  const link = useRef<HTMLAnchorElement>(null);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const context = { rightPanelOpen: true, missionControlPreview: true };
  const shortcut = shortcutLabelForCommand(keybindings, "missionControl.openMainThread", {
    context,
  });
  const sideShortcut = shortcutLabelForCommand(keybindings, "rightPanel.new", { context });
  const canOperate = useEnvironmentScope(parent.environmentId, AuthOrchestrationOperateScope);
  const config = useServerConfigs().get(parent.environmentId);
  const projection = useQuietThreadProjection(ref)?.projection;
  const poppedOut = useThreadPopout(ref);
  const canFork =
    canOperate &&
    !poppedOut &&
    config?.environment.capabilities.sideChats === true &&
    !parent.lineage.sideChat &&
    !isDelegatedAppThread({
      lineage: parent.lineage,
      delegatedFrom: parent.delegatedFrom ?? undefined,
    }) &&
    !orchestrationV2WorktreePending(parent.worktreePath, projection?.runs ?? []);
  // The parent chat is not mounted while reading a child. New side chats are always siblings.
  const sideChat = useSideChat({
    threadRef: canFork ? ref : null,
    onOpened: onSideChatOpened,
    readSettings: () => {
      const draft = useComposerDraftStore.getState().getComposerDraft(ref);
      return {
        runtimeMode: draft?.runtimeMode ?? parent.runtimeMode,
        modelSelection:
          draft?.modelSelectionByProvider[draft.activeProvider ?? parent.providerInstanceId] ??
          parent.modelSelection,
      };
    },
    onError: (title) => toastManager.add({ type: "error", title }),
  });
  const openSideChat = sideChat.open;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The switcher tracks only the parent, even on a child page.
  useEffect(() => recordThreadVisit(key), [key]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep parent shortcuts available across every page of this thread.
  useEffect(
    () =>
      registerCommands(
        {
          "missionControl.openMainThread": (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) link.current?.click();
          },
          "rightPanel.new": (event) => {
            if (!canFork) return false;
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) void openSideChat();
          },
        },
        {
          capture: true,
          context: () => context,
          when: (event) =>
            !isCommandPaletteOpen() &&
            event.target instanceof Element &&
            !event.target.closest(
              '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]',
            ),
        },
      ),
    [canFork, context, openSideChat],
  );
  const title = showTeam
    ? gt`Agents`
    : child && !child.lineage.sideChat
      ? formatSubagentDisplayTitle(child.title)
      : active.title;
  return (
    <section
      data-control-plane-preview={key}
      aria-label={title}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <WorkspacePageHeader
        electron={isElectron}
        className="border-b pl-(--workspace-controls-left)!"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="[-webkit-app-region:no-drag]">
            <Button
              size="icon-sm"
              variant="ghost-muted"
              data-link-hint-target
              aria-label={gt`Back to the list`}
              onClick={onClose}
            >
              <ArrowLeftIcon />
            </Button>
          </div>
          <div className="hidden min-w-0 max-w-48 items-center gap-1.5 text-xs text-muted-foreground @4xl/control:flex">
            <ProjectFavicon project={project} className="size-4 shrink-0" />
            <span className="truncate">{projectLabel}</span>
            {parent.branch && <span className="truncate font-mono">· {parent.branch}</span>}
            <span aria-hidden>/</span>
          </div>
          {(child || showTeam) && (
            <button
              type="button"
              data-link-hint-target
              onClick={onBack}
              aria-label={
                child?.lineage.sideChat
                  ? gt`Close side chat`
                  : child && team
                    ? gt`Back to subagents`
                    : parent.title
              }
              className="flex max-w-[40%] shrink-0 cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground [-webkit-app-region:no-drag]"
            >
              {child?.lineage.sideChat ? (
                <MessageSquareIcon className="size-3.5 shrink-0" />
              ) : (
                <GitForkIcon className="size-3.5 shrink-0" />
              )}
              <span className="hidden truncate @xl/control:inline" dir="auto">
                {child && team ? gt`Agents` : parent.title}
              </span>
              <span aria-hidden>/</span>
            </button>
          )}
          <h1 className="truncate text-sm font-medium" dir="auto">
            {title}
          </h1>
        </div>
        <div
          data-workspace-titlebar-controls
          className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]"
        >
          {agents.length > 0 && !team && (
            <Button
              size="compact"
              variant="ghost-muted"
              data-link-hint-target
              aria-label={gt`Agents`}
              onClick={onTeam}
            >
              <GitForkIcon />
              <span className="hidden @xl/control:inline">{gt`Agents`}</span>
              {agents.length}
            </Button>
          )}
          <MissionSideChats groups={groups} onSelect={onSelect} />
          {canFork && (
            <Button
              size="compact"
              variant="ghost-muted"
              aria-label={gt`New side chat`}
              onClick={() => void openSideChat()}
              data-link-hint-target
            >
              <MessageSquarePlusIcon />
              <span className="hidden @4xl/control:inline">{gt`New side chat`}</span>
              {sideShortcut && (
                <Kbd className="hidden @4xl/control:inline-flex" aria-hidden>
                  {sideShortcut}
                </Kbd>
              )}
            </Button>
          )}
          <Button
            size="compact"
            variant="ghost-muted"
            aria-label={gt`Open in main view`}
            render={
              <Link
                ref={link}
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(ref)}
              />
            }
          >
            <ArrowUpRightIcon />
            {shortcut && (
              <Kbd className="hidden @2xl/control:inline-flex" aria-hidden>
                {shortcut}
              </Kbd>
            )}
          </Button>
          <div className="hidden @3xl/control:block">
            <RecentMainChatsButton />
          </div>
        </div>
      </WorkspacePageHeader>
      {family === "failed" && (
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
      {showTeam ? (
        <div className="min-h-0 flex-1 overflow-auto p-4">
          <MissionControlTeam parent={parent} agents={agents} onSelect={onSelect} />
        </div>
      ) : (
        <Conversation thread={active} onSideChatOpened={child ? undefined : onSideChatOpened} />
      )}
    </section>
  );
}
