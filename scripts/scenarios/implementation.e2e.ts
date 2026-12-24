/// <reference lib="dom" />
import { ThreadId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { IssueDetail, IssueListResult, IssueTrackerKind } from "@t3tools/contracts/issue";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

test(
  "Implementation keeps OpenSpec with the Jira ticket in the selected project",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("webhooks", {
      "openspec/changes/plat-284-retry/.openspec.yaml": "schema: spec-driven",
      "openspec/changes/plat-284-retry/design.md": "# Queue design\n\nUse scheduled delivery.",
      "openspec/changes/plat-284-retry/tasks.md": "- [ ] Honor the delay\n- [x] Verify the parser",
      "openspec/changes/plat-284-retry/specs/delivery/spec.md": "# Delivery behavior",
      "openspec/changes/plat-284-retry/specs/worker/spec.md": "# Worker behavior",
      "openspec/changes/plat-284-retry/notes.txt": "Additional test notes",
      "openspec/changes/plat-284-retry/proposal.md":
        "# Respect server delays\n\nHonor **Retry-After** in webhook delivery.",
      "openspec/changes/plat-2840-unrelated/proposal.md": "# Unrelated proposal",
      "openspec/changes/archive/2026-12-22-plat-284-retry/proposal.md": "# Archived retry proposal",
    });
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
          state: { category: "open", id: "2", name: "In progress" },
          author: null,
          assignees: [],
          labels: [],
          createdAt: date,
          updatedAt: date,
          closedAt: null,
          commentCount: 0,
        } as const;
        function issue(key: string, title: string, status: string) {
          return {
            ...entry,
            key,
            displayKey: key,
            url: "https://example.atlassian.net/browse/" + key,
            title,
            state: { ...entry.state, name: status, id: status === "Backlog" ? "1" : "3" },
          };
        }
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
              jiraBoard?: { id: number; scope: string };
              involvement: string;
              state: string;
              key: string;
              jiraTransition: { id: string; from: string; to: string };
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
          const current = sessionStorage.getItem("moved")
            ? { ...entry, state: { ...entry.state, id: "4", name: "QA" } }
            : entry;
          if (tag === "issues.list") {
            if (
              payload.jiraBoard &&
              (payload.involvement !== "assigned" ||
                payload.jiraBoard.scope !== scope ||
                payload.projectId !== entry.projectId ||
                payload.state !== "all")
            )
              throw new Error("Invalid board filters");
            return reply({
              ...(payload.jiraBoard
                ? {
                    jiraColumns: [
                      { name: "Backlog", statuses: [{ id: "1" }] },
                      { name: "Building", statuses: [{ id: "2" }] },
                      { name: "In Review", statuses: [{ id: "3" }, { id: "4" }] },
                      { name: "Done", statuses: [{ id: "5" }] },
                    ],
                  }
                : {}),
              entries:
                payload.jiraBoard?.id === 2
                  ? []
                  : [
                      issue("PLAT-285", "Retain webhook delivery logs", "Backlog"),
                      issue("PLAT-286", "Handle expired signatures", "In Review"),
                      current,
                      issue("PLAT-287", "Add delivery filters", "Backlog"),
                      issue("PLAT-288", "Document retry policy", "In Review"),
                    ],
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
                  jiraBoards: [
                    { id: 1, name: "Platform" },
                    { id: 2, name: "Infrastructure" },
                  ],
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
          }
          if (tag === "issues.setState") {
            if (
              payload.key !== entry.key ||
              payload.state !== "QA" ||
              payload.jiraTransition.id !== "14" ||
              payload.jiraTransition.from !== "2" ||
              payload.jiraTransition.to !== "4"
            )
              throw new Error("Wrong transition");
            sessionStorage.setItem("moved", String(Number(sessionStorage.getItem("moved")) + 1));
            return reply(null);
          }
          if (tag === "issues.detail")
            return reply({
              ...(payload.key === "PLAT-285"
                ? issue("PLAT-285", "Retain webhook delivery logs", "Backlog")
                : current),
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
                setState: true,
                comment: true,
                edit: false,
                labels: false,
                assignees: false,
              },
              states: [
                current.state,
                {
                  id: "3",
                  name: "In Review",
                  category: "open",
                  transitions: [{ id: "13", name: "Review" }],
                },
                {
                  id: "4",
                  name: "QA",
                  category: "open",
                  transitions: [{ id: "14", name: "Test" }],
                },
              ],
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
    const jira = screen.getByRole("region", "My Jira tickets");
    const ticket = jira.getByRole("button", /Honor retry delays/);
    await expect(ticket).toBeVisible();
    const columns = await browser.evaluate(() =>
      Array.from(
        document.querySelectorAll("[data-implementation-stage]"),
        (lane) => lane.getBoundingClientRect().top,
      ),
    );
    expect(columns).toHaveLength(5);
    expect(new Set(columns).size).toBe(1);
    const backlog = screen.getByRole("region", "Backlog", { exact: true });
    const inReview = screen.getByRole("region", "In Review", { exact: true });
    await expect(inReview.getByRole("listitem")).toHaveCount(2);
    await expect(backlog.getByRole("listitem")).toHaveCount(2);
    expect((await inReview.boundingBox())!.y).toBe((await backlog.boundingBox())!.y);
    expect((await inReview.boundingBox())!.y).toBeGreaterThan(columns[0]!);
    expect((await inReview.boundingBox())!.x).toBeGreaterThan((await backlog.boundingBox())!.x);
    const done = jira.getByRole("region", "Done");
    await expect(done).toBeVisible();
    await expect(done.getByRole("listitem")).toHaveCount(0);
    await app.screenshot("tickets");
    const picker = jira.getByRole("combobox", "Jira board");
    await picker.tap();
    await screen.getByRole("option", /Infrastructure/).tap();
    await expect(jira.getByRole("listitem")).toHaveCount(0);
    await picker.tap();
    await screen.getByRole("option", /Platform/).tap();
    await expect(ticket).toBeVisible();
    async function dropOn(stage: string, jiraMove = false, card = ticket) {
      const lane = browser.locator(
        jiraMove ? `[data-jira-column="${stage}"]` : `[data-implementation-stage="${stage}"]`,
      );
      const source = (await card.boundingBox())!;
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
    const back = screen.getByRole("button", "Back to boards");
    await back.tap();
    await dropOn("explore");
    await chooser.getByRole("button", "webhooks").tap();
    const inStage = (stage: string) =>
      browser
        .locator(`[data-implementation-stage="${stage}"]`)
        .getByRole("button", /Honor retry delays/);
    await expect(inStage("explore")).toBeVisible();
    await ticket.tap();
    const agent = browser.locator('aside[aria-label="OpenSpec"]');
    const proposal = screen.getByRole("button", "Move PLAT-284 to Propose and run");
    await expect(proposal).toBeEnabled();
    await expect(agent.getByRole("button", "Create proposal")).toHaveCount(0);
    await expect(details).toBeVisible();
    const compact = screen.getByRole("region", "OpenSpec board");
    await expect(compact).toBeVisible();
    await expect(inStage("explore")).toBeVisible();
    const before = (await compact.boundingBox())!;
    expect(before.x + before.width).toBeLessThanOrEqual((await agent.boundingBox())!.x + 1);
    expect(before.y + before.height).toBeLessThan((await details.boundingBox())!.y);
    await screen.getByRole("separator", "Resize OpenSpec board").press("ArrowDown");
    expect((await compact.boundingBox())!.height).toBeGreaterThan(before.height);
    const collapse = compact.getByRole("button", /^OpenSpec board /);
    await collapse.tap();
    await expect(inStage("explore")).toHaveCount(0);
    await expect(details).toBeVisible();
    await collapse.tap();
    await expect(inStage("explore")).toBeVisible();
    await screen.getByRole("button", /Issue state,/).tap();
    await screen.getByRole("menuitem", "QA").tap();
    const confirm = screen.getByRole("dialog", "Move PLAT-284 in Jira?");
    await expect(confirm.getByRole("button", "Move", { exact: true })).toBeEnabled();
    await browser.keyboard.press("Escape");
    await expect(confirm).toHaveCount(0);
    await expect(details).toBeVisible();
    expect(await browser.evaluate(() => sessionStorage.getItem("moved"))).toBe(null);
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
    await browser.keyboard.press("Escape");
    await expect(ticket).toBeVisible();
    await expect(picker).toBeVisible();
    await t3.open("/implementation");
    await jira.getByRole("button", "Open OpenSpec for PLAT-284").tap();
    await expect(proposal).toBeVisible();
    expect(await browser.evaluate(() => sessionStorage.getItem("runs"))).toBe("1");
    await proposal.tap();
    const reviewProposal = screen.getByRole("button", "Proposal", { exact: true });
    await expect(agent.getByText("Proposal ready", { exact: true })).toBeVisible();
    await expect(reviewProposal).toBeVisible();
    expect(await browser.evaluate(() => sessionStorage.getItem("agent"))).toBe(thread);
    expect(await browser.evaluate(() => sessionStorage.getItem("instructions"))).toContain(
      "$openspec-propose",
    );
    await reviewProposal.tap();
    const reader = screen.getByRole("region", "Proposal", { exact: true });
    const heading = reader.getByRole("heading", "Respect server delays");
    await expect(heading).toBeVisible();
    await expect(reader.getByText("Unrelated proposal")).toHaveCount(0);
    await expect(agent).toBeVisible();
    await app.screenshot("proposal");
    const approve = reader.getByRole("button", "Approve and apply");
    await reader.getByRole("button", "design.md").tap();
    await expect(reader.getByRole("heading", "Queue design")).toBeVisible();
    await expect(approve).toHaveCount(0);
    await reader.getByRole("button", "tasks.md").tap();
    await expect(reader.getByText(/Honor the delay/)).toBeVisible();
    const tree = reader.getByRole("navigation", "Files");
    const specs = tree.getByRole("button", "specs");
    await expect(tree).toBeVisible();
    await specs.tap();
    await expect(tree.getByRole("button", "delivery")).toHaveCount(0);
    await specs.tap();
    await tree.getByRole("button", "delivery").tap();
    await tree.getByRole("button", "spec.md").tap();
    await expect(reader.getByText("specs/delivery/spec.md")).toBeVisible();
    await expect(reader.getByRole("heading", "Delivery behavior")).toBeVisible();
    await tree.getByRole("button", "delivery").tap();
    await tree.getByRole("button", "worker").tap();
    await tree.getByRole("button", "spec.md").tap();
    await expect(reader.getByRole("heading", "Worker behavior")).toBeVisible();
    await tree.getByRole("button", "delivery").tap();
    await expect(tree.getByRole("button", "spec.md")).toHaveCount(2);
    await app.screenshot("nested-spec");
    await reader.getByRole("button", "Hide file tree").tap();
    await expect(tree).toHaveCount(0);
    await expect(reader.getByRole("heading", "Worker behavior")).toBeVisible();
    await reader.getByRole("button", "Show file tree").tap();
    await reader.getByRole("button", ".openspec.yaml").tap();
    await expect(reader.getByText("schema: spec-driven")).toBeVisible();
    await reader.getByRole("button", "notes.txt").tap();
    await expect(reader.getByText("Additional test notes")).toBeVisible();
    await compact.getByRole("button", "Move PLAT-284 to Apply and run").tap();
    await expect(heading).toBeVisible();
    await expect(approve).toBeEnabled();
    await expect(agent).toBeVisible();
    expect(await browser.evaluate(() => sessionStorage.getItem("runs"))).toBe("2");
    await screen.getByRole("button", "Ticket", { exact: true }).tap();
    await browser.setViewport({ width: 390, height: 900 });
    const openAgent = screen.getByRole("button", "OpenSpec", { exact: true });
    await openAgent.tap();
    await expect(details).toBeHidden();
    await reviewProposal.tap();
    await expect(heading).toBeVisible();
    await app.screenshot("narrow-proposal");
    await expect(tree).toHaveCount(0);
    await reader.getByRole("button", "Show file tree").tap();
    await expect(tree).toBeVisible();
    await tree.getByRole("button", "design.md").tap();
    await expect(reader.getByRole("heading", "Queue design")).toBeVisible();
    await expect(tree).toHaveCount(0);
    await browser.keyboard.press("Escape");
    await expect(details).toBeVisible();
    await openAgent.tap();
    await agent.getByRole("button", "Close agent panel").tap();
    await expect(details).toBeVisible();
    await browser.setViewport({ width: 1440, height: 940 });
    await screen.getByRole("button", "OpenSpec", { exact: true }).tap();
    await expect(reviewProposal).toBeVisible();
    await dropOn("apply", false, inStage("propose"));
    await expect(heading).toBeVisible();
    expect(await browser.evaluate(() => sessionStorage.getItem("runs"))).toBe("2");
    await approve.tap();
    await expect(compact.getByRole("button", "Move PLAT-284 to Review and run")).toBeEnabled();
    await expect(details).toBeVisible();
    await expect(inStage("apply")).toBeVisible();
    const applied = await browser.evaluate(() => sessionStorage.getItem("instructions"));
    expect(applied).toContain("I approve this ticket's proposal locally");
    expect(applied).toContain("openspec/changes/plat-284-retry/");
    expect(await browser.evaluate(() => sessionStorage.getItem("agent"))).toBe(thread);
    await back.tap();
    await expect(inStage("apply")).toBeVisible();
    const move = jira.getByRole("button", "Move PLAT-284 and run");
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
    expect(review).toContain("Never require a pull request, merge into main");
    expect(review).toContain("openspec/changes/plat-284-retry/");
    expect(await browser.evaluate(() => sessionStorage.getItem("agent"))).toBe(thread);
    expect(await browser.evaluate(() => sessionStorage.getItem("runs"))).toBe("4");
    await screen.getByRole("button", "List", { exact: true }).tap();
    await expect(backlog.getByText("Add delivery filters")).toBeVisible();
    await backlog.getByRole("button", /Backlog 2/).tap();
    await expect(screen.getByText("Retain webhook delivery logs")).toHaveCount(0);
    await expect(inReview.getByText("Document retry policy")).toBeVisible();
    await expect(
      screen.getByRole("region", "In progress").getByText("Honor retry delays"),
    ).toBeVisible();
    await app.screenshot("tickets-by-status");
    await t3.open("/implementation");
    await expect(browser.locator("[data-implementation-stage]")).toHaveCount(0);
    await screen.getByRole("button", "Board", { exact: true }).tap();
    await expect(inStage("review")).toBeVisible();
    await ticket.tap();
    await expect(compact.getByRole("button", "Move PLAT-284 to Apply and run")).toBeEnabled();
    await compact.getByRole("button", "Move PLAT-284 to Archive and run").tap();
    await screen
      .getByRole("dialog", "Archive PLAT-284 locally?")
      .getByRole("button", "Cancel")
      .tap();
    expect(await browser.evaluate(() => sessionStorage.getItem("runs"))).toBe("4");
    await back.tap();
    await move.tap();
    await screen.getByRole("menuitem", "Archive").tap();
    await screen
      .getByRole("dialog", "Archive PLAT-284 locally?")
      .getByRole("button", "Approve and archive")
      .tap();
    await expect(inStage("archive")).toBeVisible();
    await expect(move).toBeEnabled();
    expect(await browser.evaluate(() => sessionStorage.getItem("instructions"))).toContain(
      "$openspec-archive-change",
    );
    expect(await browser.evaluate(() => sessionStorage.getItem("instructions"))).not.toContain(
      checks,
    );
    expect(await browser.evaluate(() => sessionStorage.getItem("runs"))).toBe("5");
    await dropOn("Done", true);
    const submit = confirm.getByRole("button", "Move", { exact: true });
    await expect(confirm.getByRole("alert")).toBeVisible();
    await expect(submit).toBeDisabled();
    await confirm.getByRole("button", "Cancel").tap();
    await expect(confirm).toHaveCount(0);
    await dropOn("In Review", true);
    await expect(submit).toBeDisabled();
    await confirm.getByRole("combobox", "Status").tap();
    await screen.getByRole("option", "QA").tap();
    await expect(submit).toBeEnabled();
    await app.screenshot("jira-move");
    await confirm.getByRole("button", "Cancel").tap();
    await expect(confirm).toHaveCount(0);
    expect(await browser.evaluate(() => sessionStorage.getItem("moved"))).toBe(null);
    await dropOn("In Review", true);
    await confirm.getByRole("combobox", "Status").tap();
    await screen.getByRole("option", "QA").tap();
    await submit.tap();
    await expect(confirm).toHaveCount(0);
    await expect(inReview.getByRole("listitem")).toHaveCount(3);
    await expect(inReview.getByText("QA", { exact: true })).toBeVisible();
    await expect(inStage("archive")).toBeVisible();
    expect(await browser.evaluate(() => sessionStorage.getItem("moved"))).toBe("1");
    expect(await browser.evaluate(() => sessionStorage.getItem("runs"))).toBe("5");
    await jira.getByRole("button", /Retain webhook delivery logs/).tap();
    await screen.getByRole("combobox", "Project for OpenSpec").tap();
    await screen.getByRole("option", "webhooks").tap();
    await compact.getByRole("button", "Move PLAT-285 to Explore and run").tap();
    await expect(agent.getByText("Explored", { exact: true })).toBeVisible();
    await inStage("archive").tap();
    await expect(screen.getByRole("heading", /^PLAT-284/)).toBeVisible();
    await expect(agent.getByText("Archived", { exact: true })).toBeVisible();
    await reviewProposal.tap();
    await expect(reader.getByRole("heading", "Archived retry proposal")).toBeVisible();
    await expect(approve).toHaveCount(0);
    await compact.getByRole("button", /Retain webhook delivery logs/).tap();
    await expect(screen.getByRole("heading", /^PLAT-285/)).toBeVisible();
    await expect(agent.getByText("Explored", { exact: true })).toBeVisible();
    expect(await browser.evaluate(() => sessionStorage.getItem("runs"))).toBe("6");
    await back.tap();
    await expect(ticket).toBeVisible();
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
