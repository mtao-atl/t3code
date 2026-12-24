import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { PanelRightCloseIcon } from "lucide-react";
import { Activity, useState, type ReactNode } from "react";

import { ComposerHandleContext } from "~/composerHandleContext";
import { observeResize } from "~/lib/observeResize";
import ChatView from "./ChatView";
import { MissionControlRelatedPane } from "./MissionControlRelatedPane";
import { BackgroundThreadContext } from "./chat/backgroundThread";
import { Button } from "./ui/button";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

export function WorkspaceAgentChat({ threadRef }: { threadRef: ScopedThreadRef }) {
  return (
    <section data-side-chat-pane="" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <ChatView key={threadRef.threadId} {...threadRef} routeKind="server" embedded="review" />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </section>
  );
}

export function AgentWorkspace({
  open,
  onClose,
  title,
  toolbar,
  renderPanel,
  children,
}: {
  open: boolean | "auto";
  onClose: () => void;
  title: string;
  toolbar?: ReactNode;
  renderPanel: (mainVisible: boolean) => ReactNode;
  children: (mainVisible: boolean) => ReactNode;
}) {
  const gt = useGT();
  const [width, setWidth] = useState(() => window.innerWidth);
  const wide = width >= 720;
  const showAgent = open === "auto" ? wide : open;
  const mainVisible = wide || !showAgent;
  const [visited, setVisited] = useState(showAgent);
  if (showAgent && !visited) setVisited(true);
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
      ref={(row) => {
        if (!row) return;
        const measure = () => setWidth(row.clientWidth);
        measure();
        return observeResize(row, measure);
      }}
    >
      <Activity mode={mainVisible ? "visible" : "hidden"}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children(mainVisible)}</div>
      </Activity>
      {visited && (
        <Activity mode={showAgent ? "visible" : "hidden"}>
          <MissionControlRelatedPane
            label={title}
            inlineWidth={wide ? width : undefined}
            storageKey="t3code:workspace-agent-width"
          >
            <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
              <h2 className="truncate text-sm font-medium">{title}</h2>
              <div className="ms-auto flex min-w-0 items-center gap-1">{toolbar}</div>
              <SharedTooltipTrigger
                label={gt`Close agent panel`}
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={gt`Close agent panel`}
                    onClick={onClose}
                  >
                    <PanelRightCloseIcon />
                  </Button>
                }
              />
            </div>
            {renderPanel(mainVisible)}
          </MissionControlRelatedPane>
        </Activity>
      )}
    </div>
  );
}
