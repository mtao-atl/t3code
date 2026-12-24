import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import { ScopedThreadRef } from "@t3tools/contracts/environment";
import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@t3tools/contracts/keybindings";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { useStableCallback } from "../hooks/useStableCallback";
import { isEditableFocused } from "../lib/editableFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import {
  isThreadPaneSurface,
  selectActiveRightPanelSurface,
  useRightPanelStore,
} from "../rightPanelStore";
import { registerCommands, type CommandHandlers } from "../shortcuts/dispatcher";
import { buildThreadRouteParams } from "../threadRoutes";
import { isRecentThreadSwitcherOpen } from "./recentThreads/recentThreadVisitsStore";

// A visit can move an unread row. Keep the order the user saw until they revisit the inbox.
let inboxOrder: readonly string[] = [];

export function missionShortcutAllowed(event: KeyboardEvent) {
  return (
    !isCommandPaletteOpen() &&
    !isModelPickerOpen() &&
    !isRecentThreadSwitcherOpen() &&
    event.target instanceof Element &&
    !event.target.closest('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')
  );
}

export function useMissionNavigation(input: {
  order?: readonly string[];
  current?: ScopedThreadRef;
  enabled: boolean;
  letters: boolean;
}) {
  const navigate = useNavigate();
  const open = useStableCallback(
    (ref: ScopedThreadRef, child?: ScopedThreadRef, agents = false) => {
      if (input.order) inboxOrder = input.order;
      const panel = useRightPanelStore.getState();
      const surface = selectActiveRightPanelSurface(panel.byThreadKey, ref);
      if (child && child.environmentId === ref.environmentId) panel.openThread(ref, child.threadId);
      else if (agents) panel.open(ref, "subagents");
      else if (surface && isThreadPaneSurface(surface)) panel.close(ref);
      const target = child && child.environmentId !== ref.environmentId ? child : ref;
      void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(target) });
    },
  );
  const jump = useStableCallback((event: KeyboardEvent, target: number | "previous" | "next") => {
    const order = input.order ?? inboxOrder;
    const current = input.current ? order.indexOf(threadKey(input.current)) : -1;
    if (!order.length || (input.current && current === -1)) return false;
    const key =
      typeof target === "number"
        ? order[target]
        : target === "next"
          ? (order[current + 1] ?? order[0])
          : order.at(current > 0 ? current - 1 : -1);
    event.preventDefault();
    event.stopPropagation();
    if (key && !event.repeat) open(parseThreadKey(key));
  });
  const letters = useStableCallback((event: KeyboardEvent) => {
    if (
      !input.letters ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.isComposing ||
      isEditableFocused(event.target)
    )
      return false;
    if (event.key === "j" || event.key === "k")
      return jump(event, event.key === "j" ? "next" : "previous");
    return false;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the inbox and the thread route share the same keyboard order
  useEffect(() => {
    if (!input.enabled) return;
    const commands: CommandHandlers = {
      "thread.previous": (event) => jump(event, "previous"),
      "thread.next": (event) => jump(event, "next"),
    };
    for (const [index, command] of THREAD_JUMP_KEYBINDING_COMMANDS.entries())
      commands[command] = (event) => jump(event, index);
    const release = registerCommands(commands, { capture: true, when: missionShortcutAllowed });
    const releaseKeys = registerCommands({}, { when: missionShortcutAllowed, onKeyDown: letters });
    return () => {
      release();
      releaseKeys();
    };
  }, [input.enabled, jump, letters]);
  return open;
}
