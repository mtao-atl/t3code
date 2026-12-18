import { isEditableFocused } from "../lib/editableFocus";
import { observeResize } from "../lib/observeResize";
import { isPreviewFocused } from "../lib/previewFocus";
import { surfaceShortcutKey } from "../lib/surfaceShortcutKey";
import { isTerminalFocused } from "../lib/terminalFocus";
import { registerCommands } from "./dispatcher";

const COMPOSER = '[data-vimium] .composer-tiptap[contenteditable="true"]';
const NORMAL_BUTTON = '[data-vimium-mode="normal"]';
const TARGETS = [
  "a[href]",
  '[role="link"]',
  "button[data-markdown-copy]",
  "[data-thread-item] [data-sidebar-row]",
  '[data-sidebar-row^="draft:"]',
  COMPOSER,
  "[data-vimium-prompt] textarea",
  '[data-thread-details-card] :is(button, [role="button"]):not([aria-roledescription="sortable"])',
  "[data-link-hint-target]",
].join(",");
const LETTERS = "asdfghjklqwertyuiopzxcvbnm";

// Replace a short label with its children so no complete hint is a prefix of another.
function hintLabels(count: number) {
  const labels = [...LETTERS];
  while (labels.length < count) {
    const prefix = labels.shift()!;
    for (const letter of LETTERS) labels.push(prefix + letter);
  }
  return labels;
}

function visibleRect(target: HTMLElement, view: Window) {
  if (target.closest('[inert], [aria-hidden="true"], [aria-disabled="true"], :disabled')) return;
  if (!target.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
  // Multiline links can start outside the viewport. Hit testing also excludes covered rows.
  for (const rect of target.getClientRects()) {
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    const right = Math.min(view.innerWidth, rect.right);
    const bottom = Math.min(view.innerHeight, rect.bottom);
    if (left >= right || top >= bottom) continue;
    const hit = view.document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    if (target.contains(hit)) return { left, right, top, bottom };
  }
}

function takeKey(event: KeyboardEvent) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

export function installLinkHints(view: Window) {
  const doc = view.document;
  let dismiss: (() => void) | undefined;
  const blocked = () =>
    doc.querySelector(
      '[data-surface-launcher-keys], [role="menu"][data-open], [role="alertdialog"], [role="listbox"][data-open]',
    ) !== null;

  const handleModeKey = (event: KeyboardEvent) => {
    const key = surfaceShortcutKey(event);
    if (
      (key !== "i" && key !== "escape") ||
      event.repeat ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      isTerminalFocused(doc) ||
      isPreviewFocused(doc) ||
      blocked()
    )
      return false;
    const active = doc.activeElement;
    const prompt = active?.closest<HTMLElement>("[data-vimium-prompt]");
    if (key === "escape") {
      if (!prompt || !active?.matches("textarea")) return false;
      takeKey(event);
      prompt.focus({ preventScroll: true });
      return;
    }
    if (isEditableFocused(event.target)) return false;
    if (prompt && active === prompt) {
      const reply = prompt.querySelector("textarea");
      if (!reply || reply.disabled) return false;
      takeKey(event);
      reply.focus({ preventScroll: true });
      return;
    }
    const scope = doc.activeElement?.closest('[data-vimium], [role="dialog"]') ?? doc;
    const trigger = [...scope.querySelectorAll<HTMLElement>(NORMAL_BUTTON)].find(
      (button) =>
        button.checkVisibility() &&
        !button.closest('[inert], [data-chat-column-maximized-away="true"]'),
    );
    if (!trigger) return false;
    takeKey(event);
    trigger.click();
  };

  const show = (event: KeyboardEvent) => {
    if (blocked()) return false;
    takeKey(event);
    if (event.repeat) return;
    const scope = doc.activeElement?.closest('[role="dialog"]') ?? doc;
    const targets = Array.from(scope.querySelectorAll<HTMLElement>(TARGETS)).flatMap((target) => {
      const rect = visibleRect(target, view);
      return rect ? [{ target, rect }] : [];
    });
    if (targets.length === 0) return;

    const overlay = doc.createElement("div");
    overlay.setAttribute("aria-hidden", "true");
    overlay.className = "pointer-events-none fixed inset-0 z-[2147483647] select-none";
    const labels = hintLabels(targets.length);
    const cards = new Set<Element>();
    const cardPositions: Array<() => void> = [];
    const hints = targets.map(({ target, rect }, index) => {
      const key = labels[index]!;
      const badge = doc.createElement("kbd");
      badge.dataset.linkHint = key;
      badge.className =
        "absolute rounded border border-background bg-primary px-1 font-mono text-xs font-bold uppercase text-primary-foreground shadow-md";
      // Keep close hints centered on the X, away from the adjacent delete action.
      const inDetails = target.closest("[data-thread-details-card]") !== null;
      if (!inDetails && target.matches("button") && rect.right - rect.left <= 36) {
        badge.style.left =
          Math.min(view.innerWidth - 14, Math.max(14, (rect.left + rect.right) / 2)) + "px";
        badge.style.transform = "translateX(-50%)";
      } else {
        badge.style.left = Math.min(view.innerWidth - 32, Math.max(2, rect.left - 10)) + "px";
      }
      const top = inDetails ? (rect.top + rect.bottom) / 2 - 9 : rect.top - 12;
      const place = (y: number) => {
        badge.style.top = Math.min(view.innerHeight - 20, Math.max(2, y)) + "px";
      };
      place(top);
      const card = target.closest("article");
      if (card) {
        cards.add(card);
        cardPositions.push(() => place(target.getBoundingClientRect().top - 12));
      }
      // A draft can move the other sidebar rows while hints are already opening.
      const row = target.matches("[data-sidebar-row]") ? target.closest("li") : null;
      if (row?.getAnimations().length) {
        const followRow = () => {
          if (!badge.isConnected) return;
          place(target.getBoundingClientRect().top - 12);
          if (row.getAnimations().length) view.requestAnimationFrame(followRow);
        };
        view.requestAnimationFrame(followRow);
      }
      badge.textContent = key;
      overlay.append(badge);
      return { key, badge, target };
    });
    doc.body.append(overlay);
    // Run summaries can arrive after the hint layer opens, moving replies and later cards.
    const stopFollowingCards = observeResize([...cards], () => {
      for (const update of cardPositions) update();
    });

    let prefix = "";
    const controller = new AbortController();
    const close = () => {
      controller.abort();
      stopFollowingCards();
      release();
      overlay.remove();
      dismiss = undefined;
    };
    const onKeyDown = (next: KeyboardEvent) => {
      if (next.key === "Shift") return false;
      const key = surfaceShortcutKey(next);
      if (
        next.isComposing ||
        next.keyCode === 229 ||
        next.metaKey ||
        next.altKey ||
        next.ctrlKey ||
        !key ||
        (!/^[a-z]$/.test(key) && key !== "escape" && key !== "backspace")
      ) {
        close();
        return false;
      }
      takeKey(next);
      if (next.repeat) return;
      if (key === "escape") return close();
      prefix = key === "backspace" ? prefix.slice(0, -1) : prefix + key;
      const match = hints.find((hint) => hint.key === prefix);
      if (match) {
        close();
        const { target } = match;
        if (!visibleRect(target, view)) return;
        if (target.matches(COMPOSER)) {
          // Use the same editor handle as i so Tiptap restores the draft's caret.
          target.closest("form")?.querySelector<HTMLElement>(NORMAL_BUTTON)?.click();
        } else if (target.matches("textarea")) {
          target.focus({ preventScroll: true });
        } else {
          // A synthetic click leaves focus in the outgoing conversation. Its removal can
          // otherwise move focus into the next draft's editor and enter Insert mode.
          if (target.matches("[data-sidebar-row]")) target.focus({ preventScroll: true });
          target.click();
        }
        return;
      }
      if (!hints.some((hint) => hint.key.startsWith(prefix))) return close();
      for (const hint of hints) {
        hint.badge.hidden = !hint.key.startsWith(prefix);
        hint.badge.textContent = hint.key.slice(prefix.length);
      }
    };
    const release = registerCommands({}, { view, capture: true, onKeyDown });
    dismiss = close;
    for (const type of ["blur", "focusin", "pointerdown", "resize", "scroll"]) {
      view.addEventListener(type, close, { capture: true, signal: controller.signal });
    }
  };

  // Capture before chat redirects printable keys into the composer.
  const unregister = registerCommands({ "navigation.linkHints": show }, { view, capture: true });
  const unregisterModeKeys = registerCommands({}, { view, onKeyDown: handleModeKey });
  return () => {
    dismiss?.();
    unregisterModeKeys();
    unregister();
  };
}
