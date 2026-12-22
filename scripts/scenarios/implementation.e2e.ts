/// <reference lib="dom" />
import {
  ThreadId,
  type IssueDetail,
  type IssueListResult,
  type IssueTrackerKind,
  type ProjectId,
} from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

test(
  "Implementation keeps OpenSpec with the Jira ticket in the selected project",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("webhooks");
    const template = await t3.thread({ project, title: "Replay", messages: ["Start"] });
    const projectId = await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(T3_HOME, app.baseUrl);
        const projection = yield* client["orchestration.getThreadProjection"]({
          threadId: ThreadId.make(template.threadId),
        });
        return projection.thread.projectId;
      }).pipe(Effect.scoped),
    );
    await browser.addInitScript(
      ({ projectId }) => {
        const date = "2026-10-01T00:00:00.000Z";
        const tracker = "jira" as IssueTrackerKind;
        const host = "atlassian.net";
        const scope = "PLAT";
        const entry = {
          projectId: "project-1" as ProjectId,
          projectTitle: "platform",
          tracker,
          host,
          scope,
          key: "PLAT-284",
          displayKey: "PLAT-284",
          url: "https://example.atlassian.net/browse/PLAT-284",
          title: "Honor retry delays",
          priority: "High",
          state: { category: "open", name: "In progress" },
          author: null,
          assignees: [],
          labels: [],
          createdAt: date,
          updatedAt: date,
          closedAt: null,
          commentCount: 0,
        } as const;
        const send = WebSocket.prototype.send;
        WebSocket.prototype.send = function (data) {
          const request: {
            _tag: string;
            id: string;
            tag: string;
            payload: {
              type: string;
              projectId: ProjectId;
              threadId: string;
              text: string;
              url: string;
            };
          } | null = typeof data === "string" ? JSON.parse(data) : null;
          if (request?._tag !== "Request") return send.call(this, data);
          const { tag, payload } = request;
          const reply = (value: unknown) =>
            queueMicrotask(() =>
              this.dispatchEvent(
                new MessageEvent("message", {
                  data: JSON.stringify({
                    _tag: "Exit",
                    requestId: request.id,
                    exit: { _tag: "Success", value },
                  }),
                }),
              ),
            );
          if (tag === "issues.list")
            return reply({
              entries: [entry],
              errors: [],
              viewers: {},
              nextCursors: {},
              scopes: [
                {
                  tracker,
                  host,
                  scope,
                  projectId: entry.projectId,
                  additionalProjects: [{ projectId, projectTitle: "webhooks" }],
                },
              ],
              trackers: [
                {
                  tracker,
                  host,
                  projectCount: 2,
                  configured: true,
                  capabilities: null,
                  detail: null,
                },
              ],
            } satisfies IssueListResult);
          if (tag === "issues.detail")
            return reply({
              ...entry,
              projectId: payload.projectId,
              body: "Use the Retry-After response header. See https://bitbucket.org/example/webhooks/pull-requests/418",
              additionalFields: [{ name: "Sprint", value: "Platform 42" }],
              writable: true,
              capabilities: {
                create: false,
                edit: false,
                comment: true,
                labels: false,
                assignees: false,
                reactions: false,
                templates: false,
                linkedPullRequests: false,
                events: false,
                search: true,
              },
              viewerPermissions: {
                setState: false,
                comment: true,
                edit: false,
                labels: false,
                assignees: false,
              },
              states: [],
              viewer: null,
              comments: [],
              commentsCursor: null,
              events: [],
              linkedPullRequests: [],
            } satisfies IssueDetail);
          if (tag === "issues.linkedThreads") return reply({ threads: [] });
          if (tag === "orchestration.dispatchCommand" && payload.type === "thread.issue.link") {
            sessionStorage.setItem("linked", payload.url);
            sessionStorage.setItem("project", payload.projectId);
            return reply({ sequence: 0 });
          }
          // Only the issue tracker is simulated. Let Replay execute the real dispatch.
          if (tag === "orchestration.dispatchCommand" && payload.type === "message.dispatch") {
            sessionStorage.setItem("agent", payload.threadId);
            sessionStorage.setItem("instructions", payload.text);
            sessionStorage.setItem("runs", String(Number(sessionStorage.getItem("runs")) + 1));
          }
          return send.call(this, data);
        };
      },
      { projectId },
    );
    await browser.setViewport({ width: 1440, height: 940 });
    await t3.open("/implementation");
    const ticket = screen.getByRole("button", /Honor retry delays/);
    await expect(ticket).toBeVisible();
    const columns = await browser.evaluate(() =>
      Array.from(
        document.querySelectorAll("[data-implementation-stage]"),
        (lane) => lane.getBoundingClientRect().top,
      ),
    );
    expect(columns).toHaveLength(5);
    expect(new Set(columns).size).toBe(1);
    await app.screenshot("tickets");
    async function dropOn(stage: string) {
      const lane = browser.locator(`[data-implementation-stage="${stage}"]`);
      const source = (await ticket.boundingBox())!;
      const target = (await lane.boundingBox())!;
      await browser.mouse.move(source.x + 22, source.y + 9);
      await browser.mouse.down();
      try {
        await browser.mouse.move(source.x + 35, source.y + 9);
        await browser.mouse.move(target.x + 30, target.y + 42);
        await browser.mouse.move(target.x + 32, target.y + 43);
      } finally {
        await browser.mouse.up();
      }
    }
    await dropOn("explore");
    const chooser = screen.getByRole("dialog", "Project for OpenSpec");
    await expect(chooser).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(chooser).toHaveCount(0);
    expect(await browser.evaluate(() => sessionStorage.getItem("runs"))).toBe(null);
    await ticket.tap();
    const explore = screen.getByRole("button", "Explore", { exact: true });
    await expect(explore).toBeDisabled();
    const details = screen.getByRole("navigation", "Ticket details");
    await expect(screen.getByText("Platform 42")).toBeVisible();
    await details.getByRole("button", "Links").tap();
    await expect(screen.getByRole("link", "example/webhooks#418")).toBeVisible();
    await details.getByRole("button", "Overview").tap();
    await screen.getByRole("combobox", "Project for OpenSpec").tap();
    await screen.getByRole("option", "webhooks").tap();
    await expect(explore).toBeEnabled();
    await screen.getByRole("button", "Back to tickets").tap();
    await dropOn("explore");
    await chooser.getByRole("button", "webhooks").tap();
    const inStage = (stage: string) =>
      browser
        .locator(`[data-implementation-stage="${stage}"]`)
        .getByRole("button", /Honor retry delays/);
    await expect(inStage("explore")).toBeVisible();
    await ticket.tap();
    const agent = browser.locator('aside[aria-label="OpenSpec"]');
    const proposal = agent.getByRole("button", "Create proposal");
    await expect(proposal).toBeVisible();
    await expect(details).toBeVisible();
    expect(await browser.evaluate(() => sessionStorage.getItem("project"))).toBe(projectId);
    const issue = "https://example.atlassian.net/browse/PLAT-284";
    expect(await browser.evaluate(() => sessionStorage.getItem("linked"))).toBe(issue);
    const instructions = await browser.evaluate(() => sessionStorage.getItem("instructions"));
    expect(instructions).toContain("$openspec-explore");
    expect(instructions).toContain(issue);
    const thread = await browser.evaluate(() => sessionStorage.getItem("agent"));
    const width = (await agent.boundingBox())!.width;
    await agent.getByRole("separator").press("ArrowLeft");
    expect((await agent.boundingBox())!.width).toBe(width + 16);
    await app.screenshot("explore");
    await agent.getByRole("button", "Close agent panel").tap();
    await expect(agent).toBeHidden();
    await screen.getByRole("button", "OpenSpec", { exact: true }).tap();
    await expect(proposal).toBeVisible();
    await screen.getByRole("button", "Back to tickets").tap();
    await expect(ticket).toBeVisible();
    await t3.open("/implementation");
    await screen.getByRole("button", "Open OpenSpec for PLAT-284").tap();
    await expect(proposal).toBeVisible();
    expect(await browser.evaluate(() => sessionStorage.getItem("runs"))).toBe("1");
    await proposal.tap();
    await expect(agent.getByRole("button", "Apply change")).toBeVisible();
    expect(await browser.evaluate(() => sessionStorage.getItem("agent"))).toBe(thread);
    expect(await browser.evaluate(() => sessionStorage.getItem("instructions"))).toContain(
      "$openspec-propose",
    );
    await browser.setViewport({ width: 390, height: 900 });
    await expect(details).toBeHidden();
    await agent.getByRole("button", "Close agent panel").tap();
    await expect(details).toBeVisible();
    await browser.setViewport({ width: 1440, height: 940 });
    await screen.getByRole("button", "Back to tickets").tap();
    await expect(inStage("propose")).toBeVisible();
    await dropOn("apply");
    await expect(inStage("apply")).toBeVisible();
    const move = screen.getByRole("button", "Move PLAT-284 and run");
    await expect(move).toBeEnabled();
    const configure = screen.getByRole("button", "Configure integration review");
    const settings = screen.getByRole("dialog", "Configure integration review");
    const instructionsField = settings.getByRole("textbox", "Review instructions");
    await configure.tap();
    await expect(instructionsField).toBeVisible();
    await expect(settings.getByText(/one fix attempt/)).toBeVisible();
    const dialogVisible = await browser.evaluate(async () => {
      const dialog = document.querySelector('[role="dialog"]')!;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished));
      return getComputedStyle(dialog).opacity === "1";
    });
    expect(dialogVisible).toBe(true);
    await app.screenshot("review-settings");
    await instructionsField.fill("");
    await expect(settings.getByRole("button", "Save")).toBeDisabled();
    const checks =
      "Build webhooks locally and run make integration-test with an isolated test broker.";
    await instructionsField.fill(checks);
    await settings.getByRole("button", "Save").tap();
    await expect(settings).toHaveCount(0);
    await t3.open("/implementation");
    await expect(move).toBeEnabled();
    await configure.tap();
    await expect(instructionsField).toHaveValue(checks);
    await settings.getByRole("button", "Reset to default").tap();
    await settings.getByRole("button", "Cancel").tap();
    await expect(settings).toHaveCount(0);
    await dropOn("apply");
    expect(await browser.evaluate(() => sessionStorage.getItem("runs"))).toBe("3");
    await dropOn("review");
    await expect(inStage("review")).toBeVisible();
    await expect(move).toBeEnabled();
    await app.screenshot("review-board");
    const review = await browser.evaluate(() => sessionStorage.getItem("instructions"));
    expect(review).toContain(checks);
    expect(review).toContain("integration review");
    expect(review).toContain("failed and blocked");
    expect(review).toContain("exactly one focused repair attempt");
    expect(await browser.evaluate(() => sessionStorage.getItem("agent"))).toBe(thread);
    expect(await browser.evaluate(() => sessionStorage.getItem("runs"))).toBe("4");
    await screen.getByRole("button", "List", { exact: true }).tap();
    await expect(ticket).toBeVisible();
    await t3.open("/implementation");
    await expect(browser.locator("[data-implementation-stage]")).toHaveCount(0);
    await screen.getByRole("button", "Board", { exact: true }).tap();
    await expect(inStage("review")).toBeVisible();
    await ticket.tap();
    await expect(agent.getByRole("button", "Back to Apply")).toBeVisible();
    await screen.getByRole("button", "Back to tickets").tap();
    await move.tap();
    await screen.getByRole("menuitem", "Archive").tap();
    await expect(inStage("archive")).toBeVisible();
    await expect(move).toBeEnabled();
    expect(await browser.evaluate(() => sessionStorage.getItem("instructions"))).toContain(
      "$openspec-archive-change",
    );
    expect(await browser.evaluate(() => sessionStorage.getItem("instructions"))).not.toContain(
      checks,
    );
    expect(await browser.evaluate(() => sessionStorage.getItem("runs"))).toBe("5");
    await t3.open("/mission-control");
    const inbox = browser.locator("[data-control-plane-inbox]");
    await expect(inbox.getByRole("link", /Replay/)).toBeVisible();
    await expect(inbox.getByText(/OpenSpec/)).toHaveCount(0);
    await browser.keyboard.press("ControlOrMeta+b");
    const navigation = screen.getByRole("navigation", "Threads");
    await expect(navigation).toBeVisible();
    await expect(navigation.getByText("OpenSpec · PLAT-284")).toHaveCount(0);
  },
);
