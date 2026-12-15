import { CommandId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { expect } from "e2e";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

test(
  "Control Plane keeps a follow-up in the right thread",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const project = await t3.project("dashboard");
    const tabs = await t3.thread({ project, title: "Restore tabs", messages: ["first"] });
    await t3.open("/mission-control");
    await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
    const unread = browser.locator("main article").getByRole("img", "Unread result");
    await expect(unread).toBeVisible();
    await screen.getByRole("button", "Reply").tap();
    await screen.getByRole("textbox", "Restore tabs").fill("Keep pinned tabs");
    await app.screenshot("quick-reply");
    await browser.locator("main article a").tap();
    await browser.locator('[role="dialog"] [data-chat-column]').waitFor();
    await app.screenshot("thread-island");
    await browser.keyboard.press("Escape");
    await screen.getByRole("textbox", "Restore tabs").waitFor();
    await expect(unread).toHaveCount(0);
    await screen.getByRole("button", "Send").tap();
    await screen.getByText("second fixture turn complete", { exact: false }).waitFor();
    await expect(unread).toBeVisible();
    await browser.locator("main article a").tap();
    await expect(screen.getByText("Keep pinned tabs")).toBeVisible();
    await expect(screen.getByRole("button", "Open side chat")).toHaveCount(0);
    await browser.keyboard.press("ControlOrMeta+t");
    const sidePane = browser.locator('[role="dialog"] [data-chat-column]').nth(1);
    const composer = sidePane.getByRole("textbox", "Message Side chat");
    await expect(sidePane).toBeFocused();
    await browser.keyboard.press("i");
    await expect(composer).toBeFocused();
    await app.screenshot("new-side-chat");
    await composer.fill("Check the tab order");
    await composer.press("Enter");
    await expect(sidePane.getByText("Check the tab order", { exact: true })).toBeVisible();
    await screen.getByRole("button", "Back to the list").tap();
    await screen.getByRole("link", "Open in main view").tap();
    await expect(screen.getByText("Keep pinned tabs")).toBeVisible();
    await browser
      .locator('[data-side-chat-pane] [data-message-role="user"]')
      .getByText("Check the tab order", { exact: true })
      .waitFor();
    await screen.getByRole("button", "Control Plane").tap();
    await browser.locator("main article a").tap();
    await browser.locator('[role="dialog"] [data-chat-column]').waitFor();
    const sideChat = browser.locator('[role="dialog"] section article a');
    await app.screenshot("side-chat-list");
    await expect(sideChat).toHaveCount(1);
    await sideChat.tap();
    await expect(sidePane.getByText("Check the tab order", { exact: true })).toBeVisible();
    await app.screenshot("selected-side-chat");
    const sideComposer = sidePane.getByRole("textbox");
    await sideComposer.pressSequentially("/mod");
    await expect(screen.getByRole("listbox")).toBeVisible();
    await sideComposer.press("Escape");
    await expect(screen.getByRole("listbox")).toBeHidden();
    await expect(sideComposer).toBeFocused();
    await sideComposer.fill("Keep this draft");
    await sideComposer.press("Escape");
    await expect(sidePane).toBeFocused();
    await browser.keyboard.press("Escape");
    await expect(sideChat).toHaveCount(1);
    await app.screenshot("back-to-side-chats");
    await browser.keyboard.press("Escape");
    await expect(screen.getByRole("dialog")).toBeHidden();
    await browser.locator("main article a").tap();
    await sideChat.tap();
    await expect(sideComposer).toHaveText("Keep this draft");
    await sideComposer.press("ControlOrMeta+t");
    await composer.fill("Check keyboard navigation");
    await composer.press("Enter");
    await expect(sidePane.getByText("Check keyboard navigation", { exact: true })).toBeVisible();
    await screen.getByRole("button", "Back to the list").tap();
    await expect(sideChat).toHaveCount(2);
    await browser.locator('[role="dialog"] section:nth-of-type(2) article a').nth(1).waitFor();
    await screen.getByRole("link", "Check the tab order", { exact: false }).tap();
    await expect(sideComposer).toHaveText("Keep this draft");
    await sideComposer.press("ControlOrMeta+o");
    await expect(screen.getByRole("button", "Thread actions for Restore tabs")).toBeVisible();
    await screen.getByRole("button", "Control Plane").tap();
    await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
        const family = yield* client["orchestration.getThreadFamily"]({
          threadId: ThreadId.make(tabs.threadId),
        });
        for (const child of family.threads) {
          if (!child.lineage.sideChat) continue;
          yield* client["orchestration.dispatchCommand"]({
            type: "thread.mark-unread",
            commandId: CommandId.make("scenario:mission:unread:" + child.id),
            threadId: child.id,
          });
        }
      }).pipe(Effect.scoped),
    );
    const sideBadge = browser.locator("main article").getByRole("img", /^Unread side chats/);
    await expect(sideBadge).toHaveAttribute("aria-label", "Unread side chats (2)");
    await expect(unread).toHaveCount(0);
    await app.screenshot("unread-side-chats");
    await sideBadge.tap();
    await expect(sideChat).toHaveCount(2);
    await browser.keyboard.press("Escape");
    await expect(sideBadge).toHaveAttribute("aria-label", "Unread side chats (2)");
    for (const title of ["Check the tab order", "Check keyboard navigation"]) {
      await sideBadge.tap();
      await screen.getByRole("link", title, { exact: false }).tap();
      await expect(sidePane.getByText(title, { exact: true })).toBeVisible();
      await screen.getByRole("button", "Back to the list").tap();
      await browser.keyboard.press("Escape");
      if (title === "Check the tab order") {
        await expect(sideBadge).toHaveAttribute("aria-label", "Unread side chats (1)");
      }
    }
    await expect(sideBadge).toHaveCount(0);
    await browser.locator("main header").getByRole("button", "New thread").tap();
    await browser.locator("main textarea").fill("Investigate startup delays");
    await screen.getByRole("button", "Send").tap();
    await browser.locator("main article").nth(1).waitFor();
    await app.screenshot("new-thread");

    const parent = await t3.thread({
      project,
      title: "Review sidebar",
      model: "question",
      messages: ["profile"],
    });
    await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
        // Browser tabs own the default number keys. Exercise a custom jump in the web app.
        yield* client["server.upsertKeybinding"]({ key: "f7", command: "thread.jump.1" });
        const parentThreadId = ThreadId.make(parent.threadId);
        const { runs, thread } = yield* client["orchestration.getThreadProjection"]({
          threadId: parentThreadId,
        });
        const run = runs.at(-1);
        if (!run?.rootNodeId) throw new Error("Missing parent run");
        // A thread without a recent run belongs in Older threads.
        yield* client["orchestration.dispatchCommand"]({
          type: "thread.create",
          commandId: CommandId.make("scenario:mission:older"),
          threadId: ThreadId.make("scenario:mission:older"),
          projectId: thread.projectId,
          title: "Plan migration",
          createdBy: "user",
          creationSource: "web",
          modelSelection: thread.modelSelection,
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          branch: null,
          worktreePath: null,
        });
        for (const [title, model] of [
          ["Render audit", "question"],
          ["Load tests", "approval"],
          ["Baseline", "multi-turn"],
        ] as const) {
          yield* client["orchestration.dispatchCommand"]({
            type: "delegated_task.request",
            commandId: CommandId.make("scenario:mission:" + model),
            parentThreadId,
            parentNodeId: run.rootNodeId,
            parentRunId: run.id,
            task: title,
            title,
            runtimeMode: thread.runtimeMode,
            interactionMode: thread.interactionMode,
            modelSelection: { ...thread.modelSelection, model },
            createdBy: "agent",
            creationSource: "mcp",
          });
        }
      }).pipe(Effect.scoped),
    );
    await screen.getByRole("link", "Review sidebar", { exact: false }).tap();
    await browser.locator('[role="dialog"] section:nth-of-type(2) article a').waitFor();
    await expect(screen.getByRole("link", "Render audit", { exact: false })).toBeVisible();
    const baseline = screen.getByRole("link", "Baseline", { exact: false });
    const childUnread = baseline.getByRole("img", "Unread result");
    await expect(childUnread).toBeVisible();
    await app.screenshot("subagents");
    await baseline.tap();
    await screen.getByRole("button", "Back to subagents").waitFor();
    await browser.locator('[role="dialog"] [data-chat-column]').nth(1).waitFor();
    await app.screenshot("selected-child");
    await screen.getByRole("button", "Back to subagents").tap();
    await baseline.waitFor();
    await expect(childUnread).toHaveCount(0);
    await browser.keyboard.press("Escape");
    await app.screenshot("parent-activity");
    await expect(sideBadge).toHaveCount(0);
    await screen.getByRole("button", "Render audit", { exact: false }).tap();
    await screen.getByRole("button", "Back to subagents").waitFor();
    const titles = browser.locator("main article h3");
    const second = (await titles.nth(1).textContent())!.trim();
    await browser
      .locator('[role="dialog"] [data-testid="composer-editor"]')
      .nth(1)
      .press("ControlOrMeta+Shift+]");
    await expect(screen.getByRole("dialog", second)).toBeVisible();
    await browser.keyboard.press("ControlOrMeta+Shift+[");
    await expect(screen.getByRole("dialog", "Review sidebar")).toBeVisible();
    await browser.keyboard.press("Escape");
    await screen.getByRole("button", /^Working/).tap();
    await browser.keyboard.press("F7");
    await expect(screen.getByRole("dialog", second)).toBeVisible();
    await browser.keyboard.press("Escape");

    await t3.open("/settings/keybindings");
    const label = "Open main thread from Control Plane";
    await screen.getByLabel("Search keybindings").fill("Control Plane");
    await screen.getByRole("button", "Edit shortcut for Thread: Jump: 1: F7").waitFor();
    await screen.getByRole("button", "Edit shortcut for " + label, { exact: false }).tap();
    await screen.getByRole("textbox", "Keybinding for " + label, { exact: true }).press("F8");
    await screen.getByRole("button", "Save", { exact: true }).tap();
    await screen.getByRole("button", "Edit shortcut for " + label + ": F8").waitFor();
    await app.screenshot("rebound-shortcut");
    await t3.open("/mission-control");
    await browser.locator("main article h3").first().waitFor();
    await browser.keyboard.press("F7");
    await browser.locator('[role="dialog"]').getByText("F8", { exact: true }).waitFor();
    await browser.keyboard.press("F8");
    await expect(screen.getByRole("button", "Thread actions for Review sidebar")).toBeVisible();

    const payments = await t3.project("Payments");
    await t3.thread({ project: payments, title: "Check refunds", messages: ["ledger"] });
    await t3.open("/mission-control");
    const main = browser.locator("main");
    await main.getByText("All projects", { exact: true }).waitFor();
    const badge = main.getByRole("button", "Payments", { exact: true });
    await badge.waitFor();
    await main.getByRole("button", /^Older threads\s*1/).tap();
    await main.getByRole("link", "Plan migration", { exact: false }).waitFor();
    await app.screenshot("project-labels");
    await badge.tap();
    await expect(main.getByRole("button", /^Working\s*0/)).toBeVisible();
    await expect(main.getByRole("button", /^Recently completed\s*1/)).toBeVisible();
    await expect(main.getByRole("button", /^Older threads\s*0/)).toBeVisible();
    await expect(browser.locator("main article")).toHaveCount(1);
    await browser.keyboard.press("F7");
    await expect(screen.getByRole("dialog", "Check refunds")).toBeVisible();
    await browser.keyboard.press("Escape");
    await badge.tap();
    await main.getByRole("link", "Review sidebar", { exact: false }).waitFor();
    await main.getByRole("combobox", "Select a project").tap();
    await screen.getByRole("option", "Payments").tap();
    await expect(browser.locator("main article")).toHaveCount(1);
    await app.screenshot("project-filter");
    await main.getByRole("button", "Show all projects").tap();
    await main.getByRole("link", "Plan migration", { exact: false }).waitFor();
    await main.getByRole("link", "Review sidebar", { exact: false }).waitFor();
    await browser.setViewport({ width: 390, height: 900 });
    await app.screenshot("narrow-project-labels");
  },
);
