import { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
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
    const workspace = browser.locator("[data-control-plane-thread]");
    const threadControls = browser.locator(
      "[data-control-plane-thread] [data-workspace-titlebar-controls]",
    );
    const sideChatsToggle = threadControls.getByRole("button", "Side chats");
    const agentsToggle = threadControls.getByRole("button", "Agents");
    const columns = browser.locator("[data-control-plane-thread] [data-chat-column]");
    const related = browser.locator("[data-mission-related]");
    const sidePane = browser.locator("[data-mission-related] [data-chat-column]");
    const resize = browser.locator(
      '[data-mission-related] [role="separator"][aria-orientation="vertical"]',
    );
    const panelWidth = async () => (await related.boundingBox())!.width;
    await inbox.getByText("first fixture turn complete", { exact: false }).waitFor();
    const shell = browser.locator('[data-slot="sidebar-wrapper"]');
    await expect(shell).toHaveAttribute("data-sidebar-state", "collapsed");
    await browser.keyboard.press("ControlOrMeta+b");
    await expect(shell).toHaveAttribute("data-sidebar-state", "expanded");
    await expect(screen.getByRole("navigation", "Threads")).toBeVisible();
    await app.screenshot("inbox-sidebar");
    await browser.keyboard.press("ControlOrMeta+b");
    await expect(shell).toHaveAttribute("data-sidebar-state", "collapsed");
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
    await expect(shell).toHaveAttribute("data-sidebar-state", "expanded");
    const threadUrl = new URL(await browser.url());
    expect(decodeURIComponent(threadUrl.pathname.split("/").at(-1)!)).toBe(tabs.threadId);
    await expect(workspace.getByRole("link", "Open in main view")).toHaveCount(0);
    await expect(inbox).toHaveCount(0);
    await expect(related).toHaveCount(0);
    await expect(workspace.getByRole("button", "Agents")).toHaveCount(0);
    await app.screenshot("solo-inbox");
    await browser.keyboard.press("Escape");
    await expect(workspace).toBeHidden();
    await expect(shell).toHaveAttribute("data-sidebar-state", "collapsed");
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
    await expect(workspace.getByRole("button", "New side chat")).toHaveCount(0);
    await expect(workspace.getByRole("button", "Recent chats")).toHaveCount(0);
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
    await workspace.getByRole("button", "Close side chat").tap();
    await expect(sidePane).toHaveCount(0);
    // Direct navigation must mount the same workspace as opening the inbox card.
    await t3.open(tabs);
    await expect(workspace).toHaveAttribute("aria-label", "Restore tabs");
    const sideList = related.getByRole("region", "Side chats");
    const sideChat = sideList.getByRole("button", /Check the tab order/);
    await expect(workspace.getByRole("button", "Agents")).toHaveCount(0);
    await expect(sideChat).toBeVisible();
    await expect(columns.getByText("Keep pinned tabs")).toBeVisible();
    await resize.press("End");
    await expect.poll(async () => (await columns.boundingBox())!.width).toBe(360);
    await resize.press("Home");
    await expect.poll(panelWidth).toBe(360);
    const initialWidth = await panelWidth();
    const handle = (await resize.boundingBox())!;
    const x = handle.x + 2;
    const y = handle.y + handle.height / 2;
    await browser.mouse.move(x, y);
    await browser.mouse.down();
    await browser.mouse.move(x - 96, y);
    await browser.mouse.up();
    await expect.poll(panelWidth).toBeGreaterThan(initialWidth + 80);
    const draggedWidth = await panelWidth();
    await resize.press("ArrowRight");
    await expect.poll(panelWidth).toBeLessThan(draggedWidth);
    await resize.press("ArrowLeft");
    await expect.poll(panelWidth).toBe(draggedWidth);
    await expect(related.getByRole("group", "Threads")).toHaveCount(0);
    await sideChatsToggle.tap();
    await expect(related).toBeHidden();
    await expect(sideChatsToggle).toHaveAttribute("aria-pressed", "false");
    await sideChatsToggle.tap();
    await expect(sideChat).toBeVisible();
    expect(await panelWidth()).toBe(draggedWidth);
    await app.screenshot("side-chat-list");
    await sideChat.tap();
    await expect(columns).toHaveCount(2);
    await expect(sidePane.getByText("Check the tab order", { exact: true })).toBeVisible();
    expect(await panelWidth()).toBe(draggedWidth);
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
    await expect(workspace).toHaveAttribute("aria-label", "Restore tabs");
    await expect(sideChat).toBeVisible();
    expect(await panelWidth()).toBe(draggedWidth);
    await app.screenshot("back-to-side-chats");
    await browser.keyboard.press("Escape");
    await expect(workspace).toBeHidden();
    await browser.locator("main article a").tap();
    await sideChat.tap();
    await expect(sideComposer).toHaveText("Keep this draft");
    await sideComposer.press("ControlOrMeta+t");
    await composer.fill("Check keyboard navigation");
    await composer.press("Enter");
    await expect(sidePane.getByText("Check keyboard navigation", { exact: true })).toBeVisible();
    await workspace.getByRole("button", "Close side chat").tap();
    await expect(sideList.getByRole("listitem")).toHaveCount(2);
    await sideChat.tap();
    await expect(sideComposer).toHaveText("Keep this draft");
    await sideComposer.press("ControlOrMeta+o");
    await expect(sidePane).toHaveCount(0);
    await expect(columns).toBeFocused();
    const tools = browser.locator("[data-preview-panel-mode]");
    await workspace.getByRole("button", "Toggle right panel").tap();
    await expect(tools).toBeVisible();
    await expect(tools.getByRole("group", "Open a surface")).toBeVisible();
    await expect(related).toBeHidden();
    await browser.keyboard.press("Escape");
    await expect(tools).toBeHidden();
    await expect(sideChat).toBeVisible();
    await expect(columns).toBeFocused();
    expect(await panelWidth()).toBe(draggedWidth);
    await browser.keyboard.press("Escape");
    await inbox.waitFor();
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
      await workspace.getByRole("button", "Back to the list").tap();
      await inbox.waitFor();
      if (title === "Check the tab order") {
        await expect(sideBadge).toHaveAttribute("aria-label", "Unread side chats (1)");
      }
    }
    await expect(sideBadge).toHaveCount(0);
    await screen.getByRole("button", "New chat").tap();
    await browser.locator("main textarea").fill("Investigate startup delays");
    await screen.getByRole("button", "Send").tap();
    await workspace.getByText("Investigate startup delays", { exact: true }).first().waitFor();
    await expect(workspace.getByRole("button", "Agents")).toHaveCount(0);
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
    await expect(workspace).toBeVisible();
    await browser.keyboard.press("ControlOrMeta+g");
    await expect(workspace).toHaveAttribute("aria-label", "Restore tabs");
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
    await expect(find).toBeHidden();
    await expect(workspace).toHaveAttribute("aria-label", "Restore tabs");
    await workspace.getByRole("button", "Back to the list").tap();
    await screen.getByRole("button", "Timeline").tap();
    const lanes = screen.getByRole("region", "Runs by time");
    await lanes.getByRole("button", /Restore tabs/).waitFor();
    await lanes.getByRole("button", /Check the tab order/).tap();
    await app.screenshot("timeline");
    await screen.getByRole("button", "Open thread").tap();
    await expect(sideComposer).toHaveText("Keep this draft");
    await workspace.getByRole("button", "Back to the list").tap();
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
    await expect(working.getByRole("button", /^Working\s*1$/)).toBeVisible();
    await expect(working.getByRole("article")).toHaveCount(1);
    const workingAgent = working.getByRole("article").getByRole("button", /Check keyboard focus/);
    await expect(workingAgent).toBeVisible();
    await expect(results.getByText("Baseline")).toHaveCount(0);
    await app.screenshot("active-agents");
    await workingAgent.tap();
    await expect(workspace).toHaveAttribute("aria-label", "Review sidebar");
    await expect(related.getByRole("heading", "Check keyboard focus")).toBeVisible();
    await expect(columns).toHaveCount(2);
    // Leaving a running agent should never send a stop command.
    await browser.keyboard.press("Escape");
    const team = workspace.getByRole("region", "Delegated tasks");
    await expect(team).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(workingAgent).toBeVisible();
    await working.getByRole("button", "Agents").tap();
    await expect(inbox).toHaveCount(0);
    await expect(columns).toHaveCount(1);
    await expect(team.getByRole("listitem")).toHaveCount(12);
    await expect(
      browser.locator('[data-mission-related] [data-testid="thread-subagents-panel"]'),
    ).toBeVisible();
    await expect(team.getByRole("button", "Stop subagent Check keyboard focus")).toHaveCount(1);
    await expect(team.getByRole("button", /Render audit/).first()).toBeVisible();
    expect(await panelWidth()).toBe(draggedWidth);
    const baseline = team.getByRole("button", /Baseline/).first();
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
    expect(await panelWidth()).toBe(draggedWidth);
    await app.screenshot("selected-child");
    await expect(sidePane).toBeFocused();
    await browser.keyboard.press("i");
    await expect(sideComposer).toBeFocused();
    await browser.keyboard.press("Escape");
    await expect(sidePane).toBeFocused();
    await browser.keyboard.press("Escape");
    await baseline.waitFor();
    await expect(search).toHaveValue("baseline");
    expect(await panelWidth()).toBe(draggedWidth);
    await team.getByRole("button", "Clear search").tap();
    await expect(team.getByRole("listitem")).toHaveCount(12);
    await expect(childUnread).toHaveCount(0);
    const lastAgent = team.getByRole("listitem").last().getByRole("button").first();
    await lastAgent.tap();
    await screen.getByRole("button", "Back to subagents").tap();
    await lastAgent.waitFor();
    const listBox = (await team.boundingBox())!;
    expect((await lastAgent.boundingBox())!.y).toBeLessThan(listBox.y + listBox.height);
    await browser.keyboard.press("ControlOrMeta+t");
    await composer.fill("Independent side draft");
    await workspace.getByRole("button", "Agents").tap();
    await expect(team).toBeVisible();
    await expect(columns).toHaveCount(1);
    await workspace.getByRole("button", "Back to the list").tap();
    await inbox.waitFor();
    await expect(results.getByText("Baseline")).toHaveCount(0);
    await app.screenshot("parent-activity");
    const titles = browser.locator("main article h3");
    const second = (await titles.nth(1).textContent())!.trim();
    await screen.getByRole("link", "Review sidebar", { exact: false }).tap();
    await expect(sideList).toBeVisible();
    await expect(sideChatsToggle).toHaveAttribute("aria-pressed", "true");
    await expect(columns).toHaveCount(1);
    const olderSideChats = sideList.getByRole("button", /^Older threads\s*1$/);
    await olderSideChats.tap();
    await expect(olderSideChats).toHaveAttribute("aria-expanded", "false");
    await expect(sideList.getByRole("listitem")).toHaveCount(0);
    await olderSideChats.press("Enter");
    await expect(olderSideChats).toHaveAttribute("aria-expanded", "true");
    await app.screenshot("parent-with-side-chats");
    await sideList.getByRole("listitem").first().getByRole("button").tap();
    await expect(sideComposer).toHaveText("Independent side draft");
    await agentsToggle.tap();
    await expect(agentsToggle).toHaveAttribute("aria-pressed", "true");
    await expect(team.getByRole("listitem")).toHaveCount(12);
    await app.screenshot("parent-with-agents");
    await team
      .getByRole("button", /Render audit/)
      .first()
      .tap();
    await screen.getByRole("button", "Back to subagents").waitFor();
    await sidePane.getByRole("textbox").press("ControlOrMeta+Shift+]");
    await expect(workspace).toHaveAttribute("aria-label", second);
    await browser.keyboard.press("ControlOrMeta+Shift+[");
    await expect(workspace).toHaveAttribute("aria-label", "Review sidebar");
    await browser.keyboard.press("Escape");
    await working.getByRole("button", /^Working/).tap();
    await expect(workingAgent).toHaveCount(0);
    await browser.keyboard.press("F7");
    await expect(workspace).toHaveAttribute("aria-label", second);
    await browser.keyboard.press("Escape");

    await t3.open("/settings/keybindings");
    const rebind = async (label: string, key: string) => {
      await screen.getByRole("button", "Edit shortcut for " + label, { exact: false }).tap();
      await screen.getByRole("textbox", "Keybinding for " + label, { exact: true }).press(key);
      await screen.getByRole("button", "Save", { exact: true }).tap();
      await screen.getByRole("button", "Edit shortcut for " + label + ": " + key).waitFor();
    };
    await screen.getByLabel("Search keybindings").fill("Control Plane");
    await screen.getByRole("button", "Edit shortcut for Thread: Jump: 1: F7").waitFor();
    await rebind("Open main thread from Control Plane", "F8");
    await app.screenshot("rebound-shortcut");
    await screen.getByLabel("Search keybindings").fill("Sidebar");
    await rebind("Sidebar: Toggle", "F9");
    await t3.open("/mission-control");
    await browser.locator("main article h3").first().waitFor();
    await browser.keyboard.press("F9");
    await expect(shell).toHaveAttribute("data-sidebar-state", "expanded");
    await browser.keyboard.press("F9");
    await expect(shell).toHaveAttribute("data-sidebar-state", "collapsed");
    await browser.keyboard.press("F7");
    await expect(workspace).toHaveAttribute("aria-label", "Review sidebar");
    await expect(
      browser.locator("[data-control-plane-thread] [data-workspace-titlebar-controls] kbd"),
    ).toHaveCount(0);
    await sideList.getByRole("listitem").first().getByRole("button").tap();
    await sidePane.waitFor();
    await browser.keyboard.press("F8");
    await expect(sidePane).toHaveCount(0);
    await expect(columns).toBeFocused();

    const payments = await t3.project("Payments");
    await t3.thread({ project: payments, title: "Check refunds", messages: ["ledger"] });
    await t3.open("/mission-control");
    const main = browser.locator("main");
    await expect(main.getByRole("combobox", "Select a project")).toHaveAttribute(
      "aria-description",
      "All projects",
    );
    await expect(main.getByRole("button", "Recent chats")).toBeVisible();
    await expect(main.getByText("All projects", { exact: true })).toHaveCount(0);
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
    await expect(workspace).toHaveAttribute("aria-label", "Check refunds");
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
    await expect(columns).toBeVisible();
    await agentsToggle.tap();
    await expect(team).toBeVisible();
    await expect(columns).toBeHidden();
    await expect(resize).toHaveCount(0);
    await app.screenshot("narrow-agents");
    await sideChatsToggle.tap();
    await expect(sideList).toBeVisible();
    await sideChatsToggle.tap();
    await expect(columns).toBeVisible();
    await expect(columns).toBeFocused();
    await agentsToggle.tap();
    await baseline.tap();
    await sidePane.waitFor();
    await browser.keyboard.press("Escape");
    await expect(team).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(columns).toBeVisible();
    await expect(columns).toBeFocused();
    await expect(related).toHaveCount(0);
    await browser.keyboard.press("Escape");
    await expect(inbox).toBeVisible();

    // A large family exposes search. It must still include rows in collapsed groups.
    await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
        for (let index = 1; index <= 6; index++) {
          yield* client["orchestration.dispatchCommand"]({
            type: "thread.fork",
            commandId: CommandId.make("scenario:mission:side:" + index),
            sourceThreadId: ThreadId.make(parent.threadId),
            targetThreadId: ThreadId.make("scenario:mission:side:" + index),
            sourcePoint: { type: "latest_stable" },
            sideChat: true,
            title: "Layout check " + index,
            createdBy: "user",
            creationSource: "web",
          });
        }
      }).pipe(Effect.scoped),
    );
    await screen.getByRole("link", "Review sidebar", { exact: false }).tap();
    await sideChatsToggle.tap();
    const olderGroup = sideList.getByRole("button", /^Older threads\s*7$/);
    await olderGroup.tap();
    await expect(sideList.getByRole("listitem")).toHaveCount(0);
    const sideSearch = sideList.getByRole("searchbox", "Search");
    await sideSearch.fill("Layout check 4");
    await expect(sideList.getByRole("listitem")).toHaveCount(1);
    await expect(sideList.getByText("Layout check 4")).toBeVisible();
    await sideSearch.fill("");
    await expect(olderGroup).toHaveAttribute("aria-expanded", "false");
    await expect(sideList.getByRole("listitem")).toHaveCount(0);
  },
);
