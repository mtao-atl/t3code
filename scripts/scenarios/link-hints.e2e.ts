/// <reference lib="dom" />
import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

function linkHints(browser: Browser) {
  const hints = browser.locator("kbd[data-link-hint]");
  const pressHint = async (selector: string) => {
    const label = await browser.evaluate((targetSelector) => {
      const target = document.querySelector(targetSelector);
      if (!target) throw new Error("Missing target " + targetSelector);
      const rect = target.getBoundingClientRect();
      const inDetails = target.closest("[data-thread-details-card]");
      const x =
        !inDetails && target.matches("button") && rect.width <= 36
          ? rect.x + rect.width / 2
          : rect.x;
      const y = inDetails ? rect.y + rect.height / 2 : rect.y;
      const badge = [...document.querySelectorAll<HTMLElement>("kbd[data-link-hint]")].find(
        (item) => {
          const box = item.getBoundingClientRect();
          return (
            Math.abs(box.x + box.width / 2 - x) < 12 && Math.abs(box.y + box.height / 2 - y) < 10
          );
        },
      );
      if (!badge?.textContent) throw new Error("No hint next to " + targetSelector);
      return badge.textContent;
    }, selector);
    for (const key of label) await browser.keyboard.press(key);
    await expect(hints).toHaveCount(0);
  };
  return { hints, pressHint };
}

test(
  "Letter hints navigate visible links and threads without grabbing text input",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const project = await t3.project("workbench", { "notes.md": "# Tab layout" });
    const first = await t3.thread({
      project,
      title: "Restore saved tabs",
      messages: ['See :codex-file-citation{path="notes.md"}'],
    });
    const second = await t3.thread({
      project,
      title: "Review navigation",
      messages: ["Check the keyboard shortcuts"],
    });
    const { hints, pressHint } = linkHints(browser);
    const normal = browser.locator('[data-vimium-mode="normal"]');
    const insert = browser.locator('[data-vimium-mode="insert"]');
    const editor = browser.locator('[data-testid="composer-editor"]');
    await t3.open(second);
    await editor.waitFor();
    await expect(normal).toBeVisible();
    await browser.keyboard.press("f");
    await pressHint('[data-sidebar-row*="' + first.threadId + '"]');
    await screen.getByRole("button", "Thread actions for Restore saved tabs").waitFor();
    await screen.getByRole("button", "New thread", { exact: true }).tap();
    await browser.waitForURL(/\/draft\//);
    await editor.waitFor();
    await expect(normal).toBeVisible();
    await browser.keyboard.press("f");
    await hints.nth(0).waitFor();
    await browser.keyboard.press("Escape");
    await browser.keyboard.press("i");
    await expect(insert).toBeVisible();
    await browser.keyboard.press("f");
    await expect(editor).toContainText("f");
    await browser.keyboard.press("Escape");
    await expect(normal).toBeVisible();
    await browser.keyboard.press("f");
    await pressHint('[data-slot="sidebar"] [data-link-hint-target]');
    const card = 'main article a[href*="' + encodeURIComponent(first.threadId) + '"]';
    await browser.locator(card).waitFor();
    await screen.getByRole("button", "Reply").nth(0).tap();
    await browser.locator("main textarea").press("f");
    await expect(hints).toHaveCount(0);
    await expect(browser.locator("main textarea")).toHaveValue("f");
    await browser.keyboard.press("Escape");
    await browser.keyboard.press("f");
    await expect(browser.locator("main textarea")).toHaveValue("f");
    await hints.nth(0).waitFor();
    await app.screenshot("dashboard-hints");
    await pressHint("main textarea");
    await browser.keyboard.press("Escape");
    await browser.keyboard.press("i");
    await browser.keyboard.type("ocus");
    await expect(browser.locator("main textarea")).toHaveValue("focus");
    await browser.keyboard.press("Escape");
    await browser.keyboard.press("f");
    await pressHint(card);
    const pane = "[data-control-plane-preview]";
    const previewSelector = pane + ' [data-testid="composer-editor"]';
    const preview = browser.locator(previewSelector);
    await preview.waitFor();
    await browser.keyboard.press("f");
    await app.screenshot("preview-hints");
    await hints.nth(1).waitFor();
    await browser.keyboard.press("Escape");
    await expect(hints).toHaveCount(0);
    await expect(preview).toBeVisible();
    await browser.keyboard.press("f");
    await pressHint(previewSelector);
    await browser.keyboard.type("first draft");
    await expect(insert).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(normal).toBeVisible();
    await expect(preview).toBeVisible();
    await expect(preview).toContainText("first draft");
    await browser.keyboard.press("Escape");
    await expect(preview).toHaveCount(0);
    await browser.locator(card).tap();
    await preview.waitFor();
    await browser.keyboard.press("i");
    await browser.keyboard.type("xyz");
    await expect(preview).toContainText("first draftxyz");
    await browser.keyboard.press("Escape");
    await browser.keyboard.press("f");
    await pressHint(pane + ' a[aria-label="Open in main view"]');
    await screen.getByRole("button", "Thread actions for Restore saved tabs").waitFor();
    await editor.waitFor();
    await browser.locator("[data-thread-details-card]").waitFor();
    await expect(normal).toBeVisible();
    await browser.keyboard.press("q");
    await expect(editor).not.toContainText("q");
    await browser.keyboard.press("f");
    await app.screenshot("main-normal");
    await pressHint('[data-thread-details-card] [aria-label="Choose editor"]');
    const menu = browser.locator('[role="menu"]');
    await expect(menu).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await browser.keyboard.press("i");
    await expect(insert).toBeVisible();
    await browser.keyboard.type("ff");
    await expect(editor).toContainText("first draftxyzff");
    await expect(hints).toHaveCount(0);
    await app.screenshot("main-insert");
    await browser.keyboard.press("Escape");
    await expect(normal).toBeVisible();
    await browser.keyboard.press("f");
    await hints.nth(0).waitFor();
    await app.screenshot("thread-hints");
    await browser.keyboard.press("Escape");
    await screen.getByRole("button", "Control Plane").tap();
    await browser.locator(card).waitFor();
    await browser.keyboard.press("f");
    await expect(browser.locator("main textarea")).toHaveValue("focus");
    await pressHint('main button[aria-label="Back"]');
    await screen.getByRole("button", "Control Plane").waitFor();
    await browser.keyboard.press("f");
    await pressHint('[data-sidebar-row^="draft:"]');
    await browser.waitForURL(/\/draft\//);
    await expect(editor).toContainText("f");
    await expect(normal).toBeVisible();
    await browser.keyboard.press("f");
    await pressHint('[data-sidebar-row*="' + first.threadId + '"]');
    await screen.getByRole("button", "Thread actions for Restore saved tabs").waitFor();
    await screen.getByRole("button", /^Agent See/).tap();
    await screen.getByRole("link", /^notes\.md/).waitFor();
    await browser.keyboard.press("f");
    await app.screenshot("chat-link-hints");
    await pressHint("[data-user-message-body] a");
    await screen.getByRole("button", "Show rendered markdown").waitFor();
    await t3.open("/settings/keybindings");
    const label = "Show link hints";
    await screen.getByLabel("Search keybindings").fill(label);
    await screen.getByRole("button", "Edit shortcut for " + label, { exact: false }).tap();
    await screen.getByRole("textbox", "Keybinding for " + label, { exact: true }).press("F8");
    await screen.getByRole("button", "Save", { exact: true }).tap();
    await screen.getByRole("button", "Edit shortcut for " + label + ": F8").waitFor();
    await t3.open("/mission-control");
    await browser.locator(card).waitFor();
    await browser.keyboard.press("f");
    await expect(hints).toHaveCount(0);
    await browser.keyboard.press("F8");
    await pressHint(card);
    await preview.waitFor();
    // The scenarios share a server, including its keybindings.
    await t3.open("/settings/keybindings");
    await screen.getByLabel("Search keybindings").fill(label);
    await screen.getByRole("button", "Actions for " + label).tap();
    await screen.getByRole("menuitem", "Reset to default").tap();
    await screen
      .getByRole("button", "Edit shortcut for " + label + ": F", { exact: true })
      .waitFor();
  },
);

test(
  "Letter hints focus, close and reopen a side chat without typing in the parent",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("side-chat-hints");
    const parent = await t3.thread({ project, title: "Parent", messages: ["Start here"] });
    await t3.open(parent);
    const { pressHint } = linkHints(browser);
    const composer = screen.getByRole("textbox", "Message Parent");
    await composer.fill("/side Check the tab order");
    await composer.press("Enter");
    const pane = "[data-side-chat-pane]";
    const normal = '[data-vimium-mode="normal"]';
    const sideEditor = browser.locator(pane + ' [data-testid="composer-editor"]');
    await browser.locator(pane + ' [data-message-role="user"]').waitFor();
    await sideEditor.waitFor();
    await app.screenshot("side-chat-open");
    await expect(browser.locator(pane + " " + normal)).toBeVisible();
    await browser.keyboard.press("f");
    await app.screenshot("side-chat-hints");
    await pressHint(pane + ' [data-testid="composer-editor"]');
    await browser.keyboard.type("follow up");
    await expect(sideEditor).toContainText("follow up");
    await expect(composer).not.toContainText("follow up");
    await browser.keyboard.press("Escape");
    await browser.keyboard.press("f");
    await pressHint(pane + ' [aria-label="Close side chat"]');
    await expect(browser.locator(pane)).toHaveCount(0);
    await expect(browser.locator(normal)).toBeVisible();
    const row = "[data-thread-side-chats-panel] [data-link-hint-target]";
    await browser.locator(row).waitFor();
    await browser.keyboard.press("f");
    await app.screenshot("side-chat-reopen");
    await pressHint(row);
    await expect(sideEditor).toContainText("follow up");
    await expect(browser.locator(pane + " " + normal)).toBeVisible();
    await browser.keyboard.press("f");
    await pressHint('[aria-label="Add panel surface"]');
    await browser.locator('[role="menu"]').waitFor();
    await browser.keyboard.press("s");
    const tab = '[data-right-panel-tab-list] [data-active-tab="false"] button[aria-pressed]';
    await browser.locator(tab).waitFor();
    await expect(browser.locator(pane + " " + normal)).toBeVisible();
    await browser.keyboard.press("f");
    await app.screenshot("side-chat-tabs");
    await pressHint(tab);
    await expect(sideEditor).toContainText("follow up");
    await expect(browser.locator(pane + " " + normal)).toBeVisible();
    await browser.keyboard.press("i");
    await browser.keyboard.type(" here");
    await expect(sideEditor).toContainText("follow up here");
    await browser.keyboard.press("Escape");
    await browser.keyboard.press("f");
    await pressHint(pane + " button[data-link-hint-target]");
    await app.screenshot("side-chat-attached");
    await browser.locator('[aria-label="Thread, Check the tab order"]').waitFor();
  },
);
