import { useGT } from "gt-react";
import { GalleryHorizontalIcon } from "lucide-react";
import { useSyncExternalStore } from "react";

import { Button } from "../ui/button";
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
    <Button
      size="compact"
      variant="outline"
      aria-haspopup="listbox"
      aria-expanded={open}
      onClick={openRecentMainChats}
    >
      <GalleryHorizontalIcon />
      <span className="max-sm:sr-only">{gt`Recent chats`}</span>
    </Button>
  );
}
