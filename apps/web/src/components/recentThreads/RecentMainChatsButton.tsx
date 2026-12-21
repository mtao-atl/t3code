import { useGT } from "gt-react";
import { GalleryHorizontalIcon } from "lucide-react";
import { useSyncExternalStore } from "react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  isRecentThreadSwitcherOpen,
  openRecentMainChats,
  subscribeToRecentThreadSwitcherOpen,
} from "./recentThreadVisitsStore";

/** Opens the recent main chats, as the shortcut does, for arrows, Enter or a click to choose. */
export function RecentMainChatsButton() {
  const gt = useGT();
  const open = useSyncExternalStore(
    subscribeToRecentThreadSwitcherOpen,
    isRecentThreadSwitcherOpen,
    isRecentThreadSwitcherOpen,
  );
  return (
    <SharedTooltipTrigger
      label={gt`Recent chats`}
      side="bottom"
      render={
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`Recent chats`}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={openRecentMainChats}
        />
      }
    >
      <GalleryHorizontalIcon />
    </SharedTooltipTrigger>
  );
}
