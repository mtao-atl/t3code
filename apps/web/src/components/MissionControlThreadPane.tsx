import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  GitForkIcon,
  MessageSquareIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { ComposerHandleContext } from "../composerHandleContext";
import { shortcutLabelForCommand } from "../keybindings";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { registerCommands } from "../shortcuts/dispatcher";
import { primaryServerKeybindingsAtom } from "../state/server";
import { threadFamilies } from "../state/threads";
import { useThreadPopout } from "../threadPopoutStore";
import { buildThreadRouteParams } from "../threadRoutes";
import type { Project, Thread } from "../types";
import ChatView from "./ChatView";
import { MissionControlTeam, missionTeamAgents } from "./MissionControlTeam";
import { ProjectFavicon } from "./ProjectFavicon";
import { PoppedOutThreadState } from "./ThreadPopoutHost";
import { useOpenThreadFamily } from "./ThreadRouteView";
import { BackgroundThreadContext } from "./chat/backgroundThread";
import { missionThreadKey, type MissionGroups } from "./missionControlData";
import { recordThreadVisit } from "./recentThreads/recentThreadVisitsStore";
import { Button } from "./ui/button";
import { Kbd } from "./ui/kbd";

function OpenThread({ thread, compact = false }: { thread: Thread; compact?: boolean }) {
  const gt = useGT();
  const link = useRef<HTMLAnchorElement>(null);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const shortcut = shortcutLabelForCommand(keybindings, "missionControl.openMainThread", {
    context: { missionControlPreview: true },
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only the main conversation owns the open-in-main shortcut.
  useEffect(() => {
    if (compact) return;
    return registerCommands(
      {
        "missionControl.openMainThread": (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) link.current?.click();
        },
      },
      {
        capture: true,
        context: () => ({ missionControlPreview: true }),
        when: (event) =>
          !isCommandPaletteOpen() &&
          event.target instanceof Element &&
          !event.target.closest('[role="dialog"]'),
      },
    );
  }, [compact]);
  return (
    <Button
      variant="ghost-muted"
      size={compact ? "icon-sm" : "compact"}
      aria-label={gt`Open in main view`}
      render={
        <Link
          ref={link}
          to="/$environmentId/$threadId"
          params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
        />
      }
    >
      {!compact && <span className="hidden @2xl:inline">{gt`Open in main view`}</span>}
      {!compact && shortcut && (
        <Kbd className="hidden @lg:inline-flex" aria-hidden>
          {shortcut}
        </Kbd>
      )}
      <ArrowUpRightIcon />
    </Button>
  );
}

function Conversation({
  thread,
  onSideChatOpened,
}: {
  thread: Thread;
  onSideChatOpened?: (sideChat: Thread) => void;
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
  onSideChatOpened,
  onSelect,
  onClose,
}: {
  parent: Thread;
  project: Project;
  projectLabel: string;
  child: Thread | undefined;
  groups: MissionGroups | undefined;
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
  const [expanded, setExpanded] = useState(false);
  const agents = missionTeamAgents(parent, groups);
  const showTeam = expanded && agents.length > 0;
  const sideChats = groups
    ? [...groups.working, ...groups.recent, ...groups.older].filter(
        ({ thread }) => thread.lineage.sideChat,
      )
    : [];
  const key = scopedThreadKey(ref);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Inline previews do not navigate; only the parent belongs in the window's switcher.
  useEffect(() => recordThreadVisit(key), [key]);
  return (
    <section
      data-control-plane-preview={key}
      aria-label={parent.title}
      className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2.5">
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`Back to the list`}
          onClick={onClose}
        >
          <ArrowLeftIcon />
        </Button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold" dir="auto">
            {parent.title}
          </h2>
          <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <ProjectFavicon project={project} className="size-4 shrink-0" />
            <span className="truncate">{projectLabel}</span>
            {parent.branch && <span className="truncate font-mono">· {parent.branch}</span>}
          </div>
        </div>
        {agents.length > 0 && (
          <Button
            size="compact"
            variant={showTeam ? "secondary" : "outline"}
            aria-expanded={showTeam}
            data-link-hint-target
            onClick={() => setExpanded(!expanded)}
          >
            <GitForkIcon />
            {gt`Team`} · {agents.length + 1}
          </Button>
        )}
        <OpenThread thread={parent} />
      </div>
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
      {showTeam && (
        <div className="max-h-[40%] shrink-0 overflow-auto border-b">
          <MissionControlTeam
            parent={parent}
            agents={agents}
            selected={child}
            onSelect={onSelect}
          />
        </div>
      )}
      {sideChats.length > 0 && (
        <div
          className="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-2 py-1.5"
          role="group"
          aria-label={gt`Side chats`}
        >
          {sideChats.map(({ thread, unread }) => {
            const active = child && missionThreadKey(child) === missionThreadKey(thread);
            return (
              <Button
                size="compact"
                key={missionThreadKey(thread)}
                variant={active ? "secondary" : "ghost-muted"}
                data-link-hint-target
                aria-pressed={!!active}
                onClick={() => onSelect(thread)}
              >
                <MessageSquareIcon />
                <span className="max-w-44 truncate" dir="auto">
                  {thread.title}
                </span>
                {unread && (
                  <span
                    role="img"
                    aria-label={gt`Unread result`}
                    className="size-1.5 rounded-full bg-info"
                  />
                )}
              </Button>
            );
          })}
        </div>
      )}
      <div
        className={cn(
          "grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)]",
          child && "@max-xl:[&>[data-side-chat-pane]]:hidden @xl:grid-cols-2",
        )}
      >
        <Conversation thread={parent} onSideChatOpened={onSideChatOpened} />
        {child && (
          <div className="flex min-h-0 min-w-0 flex-col @xl:border-l">
            <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1.5">
              <Button
                data-link-hint-target
                variant="ghost-muted"
                size="icon-sm"
                onClick={() => onSelect()}
                aria-label={child.lineage.sideChat ? gt`Close side chat` : gt`Back to subagents`}
              >
                <XIcon />
              </Button>
              {child.lineage.sideChat ? (
                <MessageSquareIcon className="size-4" />
              ) : (
                <GitForkIcon className="size-4" />
              )}
              <h2 className="min-w-0 flex-1 truncate text-sm font-medium" dir="auto">
                {child.lineage.sideChat ? child.title : formatSubagentDisplayTitle(child.title)}
              </h2>
              <OpenThread thread={child} compact />
            </div>
            <Conversation thread={child} />
          </div>
        )}
      </div>
    </section>
  );
}
