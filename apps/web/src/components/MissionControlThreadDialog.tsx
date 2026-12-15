import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, ArrowUpRightIcon, MessageSquareIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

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
import { ProjectFavicon } from "./ProjectFavicon";
import { PoppedOutThreadState } from "./ThreadPopoutHost";
import { useOpenThreadFamily } from "./ThreadRouteView";
import { BackgroundThreadContext } from "./chat/backgroundThread";
import { Button } from "./ui/button";
import { Dialog, DialogPopup, DialogTitle } from "./ui/dialog";
import { Kbd } from "./ui/kbd";

export function MissionChildTitle({ thread }: { thread: Thread }) {
  const gt = useGT();
  if (!thread.lineage.sideChat) return formatSubagentDisplayTitle(thread.title);
  return (
    <>
      <MessageSquareIcon
        className="mr-1 inline size-3.5 text-muted-foreground"
        aria-label={gt`Side chat`}
      />
      {thread.title}
    </>
  );
}

function OpenThread({ thread, compact = false }: { thread: Thread; compact?: boolean }) {
  const gt = useGT();
  const link = useRef<HTMLAnchorElement>(null);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const shortcut = shortcutLabelForCommand(keybindings, "missionControl.openMainThread", {
    context: { missionControlPreview: true },
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Register only the parent link while its preview is open.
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
          event.target instanceof Element &&
          event.target.closest('[role="dialog"]') === link.current?.closest('[role="dialog"]'),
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
      {!compact && <span className="hidden sm:inline">{gt`Open in main view`}</span>}
      {!compact && shortcut && (
        <Kbd className="hidden sm:inline-flex" aria-hidden>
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

export function MissionControlThreadDialog({
  parent,
  project,
  projectLabel,
  child,
  onSideChatOpened,
  onBack,
  onClose,
  children,
}: {
  parent: Thread;
  project: Project;
  projectLabel: string;
  child: Thread | undefined;
  onSideChatOpened: (thread: Thread) => void;
  onBack: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const ref = scopeThreadRef(parent.environmentId, parent.id);
  useOpenThreadFamily(ref, true);
  const family = threadFamilyRead(
    useAtomValue(threadFamilies.familyAtom(parent.environmentId, parent.id)),
  );
  const showPanel = !!children || family === "failed";
  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (details.reason === "escape-key") {
          if (details.event.repeat) return details.cancel();
          if (child) {
            details.cancel();
            onBack();
            return;
          }
        }
        onClose();
      }}
    >
      <DialogPopup
        data-control-plane-preview=""
        bottomStickOnMobile={false}
        className="h-[90dvh] w-[90vw] max-w-none overflow-hidden"
      >
        <div className="flex shrink-0 items-center gap-3 border-b bg-background py-3 pr-12 pl-4">
          <div className="min-w-0 flex-1">
            <DialogTitle dir="auto">
              <span className="block truncate">{parent.title}</span>
            </DialogTitle>
            <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <ProjectFavicon project={project} className="size-4 shrink-0" />
              <span className="truncate">{projectLabel}</span>
              {parent.branch && <span className="truncate font-mono">· {parent.branch}</span>}
            </div>
          </div>
          <OpenThread thread={parent} />
        </div>
        <div
          className={cn(
            "grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] bg-background",
            showPanel && "max-md:grid-rows-2 md:grid-cols-[minmax(0,1fr)_minmax(0,46%)]",
          )}
        >
          <Conversation thread={parent} onSideChatOpened={onSideChatOpened} />
          {showPanel && (
            <div className="@container flex min-h-0 min-w-0 flex-col max-md:border-t md:border-l">
              {child ? (
                <>
                  <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1.5">
                    <Button
                      data-link-hint-target
                      variant="ghost-muted"
                      size="icon-sm"
                      onClick={onBack}
                      aria-label={
                        child.lineage.sideChat ? gt`Back to the list` : gt`Back to subagents`
                      }
                    >
                      <ArrowLeftIcon />
                    </Button>
                    <h2 className="min-w-0 flex-1 truncate text-sm font-medium" dir="auto">
                      <MissionChildTitle thread={child} />
                    </h2>
                    <OpenThread thread={child} compact />
                  </div>
                  <Conversation thread={child} />
                </>
              ) : (
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 @md:p-4">
                  {family === "failed" && (
                    <div
                      role="alert"
                      className="flex items-center justify-between gap-2 text-xs text-muted-foreground"
                    >
                      <T>Could not load this thread</T>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          threadFamilies.refresh(appAtomRegistry, parent.environmentId, parent.id)
                        }
                      >
                        {gt`Retry`}
                      </Button>
                    </div>
                  )}
                  {children}
                </div>
              )}
            </div>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
