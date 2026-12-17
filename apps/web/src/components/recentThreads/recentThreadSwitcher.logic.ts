import type { KeybindingCommand } from "@t3tools/contracts/keybindings";

export interface SwitcherOpen {
  readonly order: readonly string[];
  readonly highlight: number;
  readonly shown: boolean;
  readonly covered: boolean;
}

export type SwitcherEvent =
  | { type: "tab"; backwards: boolean }
  | { type: "show" }
  | { type: "commit" }
  | { type: "choose"; index: number }
  | { type: "cancel" };

export interface SwitcherResult {
  readonly state: SwitcherOpen | null;
  readonly switchTo: string | null;
}

interface OpenOptions {
  readonly backwards: boolean;
  readonly covered: boolean;
  readonly ownCount: number;
}

const closed: SwitcherResult = { state: null, switchTo: null };

export function openSwitcher(order: readonly string[], options: OpenOptions): SwitcherResult {
  if (order.length === 0 || (order.length === 1 && !options.covered)) return closed;
  const highlight = options.covered
    ? 0
    : options.backwards
      ? options.ownCount >= 2
        ? options.ownCount - 1
        : order.length - 1
      : 1;
  return { state: { order, highlight, shown: false, covered: options.covered }, switchTo: null };
}

export function tapTarget(order: readonly string[], options: OpenOptions): string | null {
  const { state } = openSwitcher(order, options);
  return state === null ? null : updateSwitcher(state, { type: "commit" }).switchTo;
}

export function updateSwitcher(state: SwitcherOpen, event: SwitcherEvent): SwitcherResult {
  const count = state.order.length;
  switch (event.type) {
    case "tab": {
      const highlight = state.highlight + (event.backwards ? -1 : 1);
      return {
        state: { ...state, highlight: (highlight + count) % count, shown: true },
        switchTo: null,
      };
    }
    case "show":
      return { state: { ...state, shown: true }, switchTo: null };
    case "commit":
      return choose(state, state.highlight);
    case "choose":
      return choose(state, event.index);
    case "cancel":
      return closed;
  }
}

function choose(state: SwitcherOpen, index: number): SwitcherResult {
  const key = state.order[index];
  if (key === undefined || (index === 0 && !state.covered)) return closed;
  return { state: null, switchTo: key };
}

/**
 * A key-down while the list is open. A list opened by a shortcut lasts while its modifier is held;
 * `released` says that modifier is no longer down.
 */
export function switcherKeyEvent(
  press: {
    readonly key: string;
    readonly shiftKey: boolean;
    readonly released: boolean;
  },
  command: KeybindingCommand | null,
  /** The command the press names without Shift, when it names none with it. */
  unshiftedCommand: KeybindingCommand | null = null,
): SwitcherEvent | null {
  if (press.key === "Escape") return { type: "cancel" };
  // The modifier's key-up was missed, such as when it was released over another window.
  if (press.released) return { type: "commit" };
  if (command === "thread.recent.next" || command === "thread.recentMain.next") {
    return { type: "tab", backwards: false };
  }
  if (command === "thread.recent.previous") return { type: "tab", backwards: true };
  // Main chats have no previous command; Shift steps back, as Shift+Tab does.
  if (unshiftedCommand === "thread.recentMain.next") return { type: "tab", backwards: true };
  if (press.key === "Tab") return { type: "tab", backwards: press.shiftKey };
  if (press.key === "ArrowRight" || press.key === "ArrowDown") {
    return { type: "tab", backwards: false };
  }
  if (press.key === "ArrowLeft" || press.key === "ArrowUp") return { type: "tab", backwards: true };
  if (press.key === "Enter") return { type: "commit" };
  return null;
}
