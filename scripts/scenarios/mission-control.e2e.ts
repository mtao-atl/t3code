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
    const inbox = browser.locator("[data-control-plane-inbox]");
    const preview = browser.locator("[data-control-plane-preview]");
    const columns = browser.locator("[data-control-plane-preview] [data-chat-column]");
    const related = browser.locator("[data-mission-related]");
    const sidePane = browser.locator("[data-mission-related] [data-chat-column]");
    await inbox.getByText("first fixture turn complete", { exact: false }).waitFor();
    await expect(browser.locator("[data-app-sidebar]")).toHaveCount(0);
    await expect(columns).toHaveCount(0);
    const results = inbox.getByRole("region", "Unread results");
    const completed = inbox.getByRole("region", "Recently completed");
    const sections = browser.locator("[data-control-plane-inbox] > section");
    await expect(sections.nth(0)).toHaveAttribute("aria-label", "Working");
    await expect(sections.nth(1)).toHaveAttribute("aria-label", "Unread results");
    await expect(results.getByRole("link", /Restore tabs/)).toBeVisible();
    await expect(completed.getByRole("link", /Restore tabs/)).toHaveCount(0);
    const unread = inbox
      .getByRole("link", "Restore tabs", { exact: false })
      .getByRole("img", "Unread result");
    await expect(unread).toBeVisible();
    await screen.getByRole("button", "Reply").tap();
    await screen.getByRole("textbox", "Restore tabs").fill("Keep pinned tabs");
    await app.screenshot("quick-reply");
    await browser.locator("main article a").tap();
    await columns.waitFor();
    await expect(inbox).toHaveCount(0);
    await expect(related).toHaveCount(0);
    await expect(preview.getByRole("button", "Agents")).toHaveCount(0);
    await app.screenshot("solo-inbox");
    await browser.keyboard.press("Escape");
    await expect(preview).toBeHidden();
    await screen.getByRole("textbox", "Restore tabs").waitFor();
    await expect(results).toHaveCount(0);
    await expect(completed.getByRole("link", /Restore tabs/)).toBeVisible();
    await expect(unread).toHaveCount(0);
    await screen.getByRole("button", "Send").tap();
    await inbox.getByText("second fixture turn complete", { exact: false }).waitFor();
    await expect(unread).toBeVisible();
    await expect(results.getByRole("link", /Restore tabs/)).toBeVisible();
    await browser.locator("main article a").tap();
    await expect(screen.getByText("Keep pinned tabs")).toBeVisible();
    await preview.getByRole("button", "New side chat", { exact: false }).waitFor();
    await browser.keyboard.press("ControlOrMeta+t");
    const composer = sidePane.getByRole("textbox", "Message Side chat");
    await expect(columns).toHaveCount(2);
    await expect(columns.first().getByText("Keep pinned tabs")).toBeVisible();
    await expect(sidePane).toBeFocused();
    await browser.keyboard.press("i");
    await expect(composer).toBeFocused();
    await app.screenshot("new-side-chat");
    await composer.fill("Check the tab order");
    await composer.press("Enter");
    await expect(sidePane.getByText("Check the tab order", { exact: true })).toBeVisible();
    await preview.getByRole("button", "Close side chat").tap();
    await screen.getByRole("link", "Open in main view").tap();
    await expect(screen.getByText("Keep pinned tabs")).toBeVisible();
    await browser
      .locator('[data-side-chat-pane] [data-message-role="user"]')
      .getByText("Check the tab order", { exact: true })
      .waitFor();
    await screen.getByRole("button", "Control Plane").tap();
    await browser.locator("main article a").tap();
    await columns.waitFor();
    const sideList = related.getByRole("region", "Side chats");
    const sideChat = sideList.getByRole("button", /Check the tab order/);
    await expect(preview.getByRole("button", "Agents")).toHaveCount(0);
    await expect(sideChat).toBeVisible();
    await expect(columns.getByText("Keep pinned tabs")).toBeVisible();
    await app.screenshot("side-chat-list");
    await sideChat.tap();
    await expect(columns).toHaveCount(2);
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
    await expect(preview).toHaveAttribute("aria-label", "Restore tabs");
    await expect(sideChat).toBeVisible();
    await app.screenshot("back-to-side-chats");
    await browser.keyboard.press("Escape");
    await expect(preview).toBeHidden();
    await browser.locator("main article a").tap();
    await sideChat.tap();
    await expect(sideComposer).toHaveText("Keep this draft");
    await sideComposer.press("ControlOrMeta+t");
    await composer.fill("Check keyboard navigation");
    await composer.press("Enter");
    await expect(sidePane.getByText("Check keyboard navigation", { exact: true })).toBeVisible();
    await preview.getByRole("button", "Close side chat").tap();
    await expect(sideList.getByRole("button")).toHaveCount(2);
    await sideChat.tap();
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
    await expect(results).toHaveCount(0);
    await expect(inbox.getByText("Check the tab order")).toHaveCount(0);
    await app.screenshot("unread-side-chats");
    await sideBadge.tap();
    await expect(screen.getByRole("menu", "Side chats").getByRole("menuitem")).toHaveCount(2);
    await app.screenshot("side-chat-menu");
    await browser.keyboard.press("Escape");
    await expect(sideBadge).toHaveAttribute("aria-label", "Unread side chats (2)");
    for (const title of ["Check the tab order", "Check keyboard navigation"]) {
      await sideBadge.tap();
      await screen.getByRole("menuitem", title, { exact: false }).tap();
      await expect(sidePane.getByText(title, { exact: true })).toBeVisible();
      await preview.getByRole("button", "Back to the list").tap();
      await inbox.waitFor();
      if (title === "Check the tab order") {
        await expect(sideBadge).toHaveAttribute("aria-label", "Unread side chats (1)");
      }
    }
    await expect(sideBadge).toHaveCount(0);
    await screen.getByRole("button", "New chat").tap();
    await browser.locator("main textarea").fill("Investigate startup delays");
    await screen.getByRole("button", "Send").tap();
    await preview.getByText("Investigate startup delays", { exact: true }).first().waitFor();
    await expect(preview.getByRole("button", "Agents")).toHaveCount(0);
    await browser.keyboard.down("ControlOrMeta");
    await browser.keyboard.press("g");
    const cards = browser.locator('[role="listbox"] [role="option"]');
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(cards.nth(1).getByText("Restore tabs", { exact: true }).first()).toBeVisible();
    await expect(screen.getByText("Recent main chats")).toBeVisible();
    await app.screenshot("main-chats-only");
    await browser.keyboard.press("Escape");
    await browser.keyboard.up("ControlOrMeta");
    await expect(preview).toBeVisible();
    await browser.keyboard.press("ControlOrMeta+g");
    await screen.getByRole("button", "Thread actions for Restore tabs").waitFor();
    await screen.getByRole("textbox", "Message Restore tabs").tap();
    await browser.keyboard.press("ControlOrMeta+f");
    const find = screen.getByRole("searchbox", "Find in thread");
    await find.fill("fixture turn complete");
    const match = browser.locator("[data-thread-find-bar] span[aria-hidden]");
    await expect(match).toHaveText(/^[12]\/2$/);
    const firstMatch = await match.textContent();
    await browser.keyboard.press("ControlOrMeta+g");
    await expect(match).toHaveText(firstMatch === "1/2" ? "2/2" : "1/2");
    await browser.keyboard.press("Escape");
    await screen.getByRole("button", "Control Plane").tap();
    await screen.getByRole("button", "Timeline").tap();
    const lanes = screen.getByRole("region", "Runs by time");
    await lanes.getByRole("button", /Restore tabs/).waitFor();
    await lanes.getByRole("button", /Check the tab order/).tap();
    await app.screenshot("timeline");
    await screen.getByRole("button", "Open thread").tap();
    await expect(sideComposer).toHaveText("Keep this draft");
    await preview.getByRole("button", "Back to the list").tap();
    await lanes.waitFor();
    await screen.getByRole("button", /^Inbox/).tap();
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
          ["Check keyboard focus", "bench-stream"],
          ["Test screen readers", "multi-turn"],
          ["Review color contrast", "multi-turn"],
          ["Audit shortcuts", "multi-turn"],
          ["Measure startup time", "multi-turn"],
          ["Check narrow screens", "multi-turn"],
          ["Test navigation history", "multi-turn"],
          ["Review unread indicators", "multi-turn"],
          ["Verify that draft replies survive switching between projects", "multi-turn"],
        ] as const) {
          yield* client["orchestration.dispatchCommand"]({
            type: "delegated_task.request",
            commandId: CommandId.make("scenario:mission:" + title.replaceAll(" ", "-")),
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
    const working = inbox.getByRole("region", "Working");
    await expect(inbox.getByRole("region", "Needs you")).toHaveCount(0);
    await expect(working.getByRole("link", /Review sidebar/)).toBeVisible();
    await expect(working.getByRole("button", "Send")).toBeVisible();
    const workingAgent = working.getByRole("button", /Check keyboard focus/);
    await expect(workingAgent).toBeVisible();
    await expect(results.getByText("Baseline")).toHaveCount(0);
    await app.screenshot("active-agents");
    await workingAgent.tap();
    await expect(preview).toHaveAttribute("aria-label", "Review sidebar");
    await expect(related.getByRole("heading", "Check keyboard focus")).toBeVisible();
    await expect(columns).toHaveCount(2);
    await preview.getByRole("button", "Back to the list").tap();
    await working.getByRole("button", "Agents").tap();
    const team = preview.getByRole("region", "Delegated tasks");
    await expect(inbox).toHaveCount(0);
    await expect(columns).toHaveCount(1);
    await expect(team.getByRole("listitem")).toHaveCount(12);
    await expect(team.getByRole("button", /Render audit/)).toBeVisible();
    const baseline = team.getByRole("button", /Baseline/);
    const childUnread = baseline.getByRole("img", "Unread result");
    await expect(childUnread).toBeVisible();
    await app.screenshot("subagents");
    const search = team.getByRole("searchbox", "Search");
    await search.fill("baseline");
    await expect(team.getByRole("listitem")).toHaveCount(1);
    await baseline.tap();
    await screen.getByRole("button", "Back to subagents").waitFor();
    await sidePane.waitFor();
    await expect(team).toBeHidden();
    await expect(columns).toHaveCount(2);
    await app.screenshot("selected-child");
    await expect(sidePane).toBeFocused();
    await browser.keyboard.press("i");
    await expect(sideComposer).toBeFocused();
    await browser.keyboard.press("Escape");
    await screen.getByRole("button", "Back to subagents").tap();
    await baseline.waitFor();
    await expect(search).toHaveValue("baseline");
    await team.getByRole("button", "Clear search").tap();
    await expect(team.getByRole("listitem")).toHaveCount(12);
    await expect(childUnread).toHaveCount(0);
    const lastAgent = team.getByRole("listitem").last().getByRole("button");
    await lastAgent.tap();
    await screen.getByRole("button", "Back to subagents").tap();
    await lastAgent.waitFor();
    const listBox = (await team.boundingBox())!;
    expect((await lastAgent.boundingBox())!.y).toBeLessThan(listBox.y + listBox.height);
    await preview.getByRole("button", "New side chat").tap();
    await composer.fill("Independent side draft");
    await preview.getByRole("button", "Agents").tap();
    await expect(team).toBeVisible();
    await expect(columns).toHaveCount(1);
    await preview.getByRole("button", "Back to the list").tap();
    await inbox.waitFor();
    await expect(results.getByText("Baseline")).toHaveCount(0);
    await app.screenshot("parent-activity");
    const titles = browser.locator("main article h3");
    const second = (await titles.nth(1).textContent())!.trim();
    await screen.getByRole("link", "Review sidebar", { exact: false }).tap();
    await expect(sideList).toBeVisible();
    await expect(preview.getByRole("button", "Side chats")).toHaveAttribute("aria-pressed", "true");
    await expect(columns).toHaveCount(1);
    await app.screenshot("parent-with-side-chats");
    await sideList.getByRole("listitem").first().getByRole("button").tap();
    await expect(sideComposer).toHaveText("Independent side draft");
    await preview.getByRole("button", "Agents").tap();
    await expect(team.getByRole("listitem")).toHaveCount(12);
    await app.screenshot("parent-with-agents");
    await team.getByRole("button", /Render audit/).tap();
    await screen.getByRole("button", "Back to subagents").waitFor();
    await sidePane.getByRole("textbox").press("ControlOrMeta+Shift+]");
    await expect(preview).toHaveAttribute("aria-label", second);
    await browser.keyboard.press("ControlOrMeta+Shift+[");
    await expect(preview).toHaveAttribute("aria-label", "Review sidebar");
    await browser.keyboard.press("Escape");
    await working.getByRole("button", /^Working/).tap();
    await expect(workingAgent).toHaveCount(0);
    await browser.keyboard.press("F7");
    await expect(preview).toHaveAttribute("aria-label", second);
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
    await preview.getByRole("link", "Open in main view").waitFor();
    await expect(
      browser.locator("[data-control-plane-preview] [data-workspace-titlebar-controls] kbd"),
    ).toHaveCount(0);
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
    await expect(main.getByRole("button", /^Unread results\s*1/)).toBeVisible();
    await expect(main.getByRole("button", /^Recently completed\s*0/)).toBeVisible();
    await expect(main.getByRole("button", /^Older threads\s*0/)).toBeVisible();
    await expect(browser.locator("main article")).toHaveCount(1);
    await browser.keyboard.press("F7");
    await expect(preview).toHaveAttribute("aria-label", "Check refunds");
    await browser.keyboard.press("Escape");
    await expect(main.getByRole("button", /^Recently completed\s*1/)).toBeVisible();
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
    await screen.getByRole("link", "Review sidebar", { exact: false }).tap();
    await expect(columns).toHaveCount(1);
    await preview.getByRole("button", "Agents").tap();
    await expect(team).toBeVisible();
    await expect(columns).toHaveCount(0);
    await app.screenshot("narrow-agents");
    await preview.getByRole("button", "Side chats").tap();
    await expect(sideList).toBeVisible();
    await preview.getByRole("button", "Thread", { exact: true }).tap();
    await expect(columns).toHaveCount(1);
  },
);
