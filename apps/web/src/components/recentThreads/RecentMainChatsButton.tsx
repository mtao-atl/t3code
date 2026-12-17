import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { GalleryHorizontalIcon } from "lucide-react";
import { useSyncExternalStore } from "react";

import { shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import {
  isRecentThreadSwitcherOpen,
  openRecentMainChats,
  subscribeToRecentThreadSwitcherOpen,
} from "./recentThreadVisitsStore";

/** Opens the recent main chats, as the shortcut does, for arrows, Enter or a click to choose. */
export function RecentMainChatsButton() {
  const gt = useGT();
  const shortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "thread.recentMain.next",
  );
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
      {shortcut ? (
        <Kbd className="max-sm:hidden" aria-hidden>
          {shortcut}
        </Kbd>
      ) : null}
    </Button>
  );
}
