/// <reference lib="dom" />
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { OrchestrationV2ThreadProjectionJson } from "@t3tools/contracts/orchestrationV2";
import {
  PullRequestActivity,
  PullRequestChecks,
  PullRequestDetail,
  PullRequestListInput,
  PullRequestListResult,
} from "@t3tools/contracts/pullRequest";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { T3_HOME } from "../e2e.config.ts";
import { environmentId, rpcClient, runPromise, test, WEB } from "./t3.ts";

const encodeProjection = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2ThreadProjectionJson),
);

test(
  "Code Review uses the saved instructions for a reviewer-only request",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("demo");
    const template = await t3.thread({ project, title: "Replay", messages: ["Start"] });
    const fixture = await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(T3_HOME, app.baseUrl);
        const projection = yield* client["orchestration.getThreadProjection"]({
          threadId: ThreadId.make(template.threadId),
        });
        return {
          projectId: projection.thread.projectId,
          workspaceRoot: project,
          projection: yield* encodeProjection(projection),
        };
      }).pipe(Effect.scoped),
    );

    await browser.addInitScript(({ projectId, workspaceRoot, projection }) => {
      const date = "2026-10-01T00:00:00.000Z";
      const headSha = "b".repeat(40);
      const fetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input, location.origin);
        if (url.pathname !== "/api/pull-requests/diff") return fetch(input, init);
        return Response.json({
          patch: [
            "diff --git a/session.ts b/session.ts",
            "--- a/session.ts",
            "+++ b/session.ts",
            "@@ -1,3 +1,3 @@",
            " function retry(session) {",
            "-  return load(refresh(session));",
            "+  return load(session);",
            " }",
            "",
          ].join("\n"),
          truncated: false,
          nextCursor: null,
        });
      };
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        const request: {
          _tag: string;
          id: string;
          tag: string;
          payload: PullRequestListInput & {
            type: string;
            number: number;
            action?: string;
            verdict: string;
            runId: string;
            threadId: string;
            text: string;
            messageId: string;
            url: string;
          };
        } | null = typeof data === "string" ? JSON.parse(data) : null;
        if (request?._tag !== "Request") return send.call(this, data);
        const { tag, payload } = request;
        const reply = (value: unknown, failure?: string) =>
          queueMicrotask(() =>
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  _tag: "Exit",
                  requestId: request.id,
                  exit: failure
                    ? {
                        _tag: "Failure",
                        cause: [
                          {
                            _tag: "Fail",
                            error: {
                              _tag: "PullRequestOperationError",
                              operation: tag.replace("pullRequests.", ""),
                              detail: failure,
                            },
                          },
                        ],
                      }
                    : { _tag: "Success", value },
                }),
              }),
            ),
          );
        if (tag === "pullRequests.submitReview" && payload.verdict === "comment") {
          sessionStorage.setItem("posted", JSON.stringify(payload));
          return reply(null);
        }
        if (tag === "pullRequests.submitReview" || tag === "pullRequests.runAction") {
          const writes = JSON.parse(sessionStorage.getItem("writes") ?? "[]");
          sessionStorage.setItem("writes", JSON.stringify([...writes, payload]));
          if (payload.verdict === "approve" && payload.number === 17) {
            window.addEventListener("release-approval", () => reply(null), { once: true });
            return;
          }
          if (payload.verdict === "approve" && payload.number === 18)
            return reply(null, "The head moved while approving.");
          if (payload.verdict)
            sessionStorage.setItem(payload.host + "#" + payload.number, payload.verdict);
          if (payload.action === "close")
            sessionStorage.setItem(payload.host + "#" + payload.number, "closed");
          return reply(null);
        }
        if (tag === "pullRequests.linkedThreads") return reply({ threads: [] });
        if (tag === "pullRequests.changeBreakdown") return reply(null);
        if (tag === "pullRequests.checks") {
          return reply({
            state: "open",
            checks: [
              {
                name: "Build and test",
                status:
                  payload.number === 17 ? "failure" : payload.number === 18 ? "pending" : "success",
                description: null,
                url: null,
              },
            ],
          } satisfies PullRequestChecks);
        }
        if (tag === "pullRequests.activity") {
          return reply({
            comments: [],
            commentCount: 0,
            commentsTruncated: false,
            reviewThreads: [],
            commits: [],
          } satisfies PullRequestActivity);
        }
        if (tag === "pullRequests.list" || tag === "pullRequests.detail") {
          const host = payload.host ?? "bitbucket.org";
          const bitbucket = host === "bitbucket.org";
          const provider = bitbucket ? "bitbucket" : "github";
          const decision = (number: number) => {
            const verdict = sessionStorage.getItem(host + "#" + number);
            if (verdict === "approve" || (bitbucket && number === 17)) return "approved";
            if (verdict === "request-changes" || number === 18) return "changes-requested";
            return undefined;
          };
          const entries = [
            "Handle stale sessions",
            "Keep search filters on reload",
            "Update the release tooling",
            "Unassigned change",
          ].map(
            (title, index) =>
              ({
                provider,
                host,
                projectId,
                projectTitle: "demo",
                repository: index === 2 ? "example/tools" : "example/demo",
                number: index + 17,
                title: bitbucket ? title : "GitHub " + title,
                url:
                  "https://" +
                  host +
                  (index === 2 ? "/example/tools/" : "/example/demo/") +
                  (bitbucket ? "pull-requests/" : "pull/") +
                  (index + 17),
                headBranch: "session-" + index,
                baseBranch: index === 2 ? "develop" : "main",
                state: "open",
                isDraft: false,
                author: { name: "Sky", login: "sky", avatarUrl: null },
                mergeability: "mergeable",
                additions: 26,
                deletions: 11,
                createdAt: date,
                updatedAt: date,
                viewer: "demo",
                viewerReviewRequested: index < 3,
                reviewDecision: "approved",
                viewerReviewDecision: decision(index + 17),
                labels: [],
              }) as const,
          );
          if (tag === "pullRequests.detail") {
            if (location.pathname === "/code-review")
              sessionStorage.setItem("detail", payload.url ?? String(payload.number));
            return reply({
              ...entries.find((entry) => entry.number === payload.number)!,
              workspaceRoot,
              body: bitbucket
                ? "Retry the request with the current session."
                : "Restore the saved filters when reopening search.",
              headSha:
                payload.number === 18
                  ? "c".repeat(40)
                  : (sessionStorage.getItem("head:" + payload.number) ?? headSha),
              ...(bitbucket ? {} : { baseComparison: "behind" as const }),
              changedFiles: 1,
              mergedAt: null,
              closedAt: null,
              reviewers: [],
              checks: [],
              mergeCapabilities: { merge: false, squash: false, rebase: false },
              capabilities: {
                diff: true,
                comment: true,
                search: true,
                actions: ["close", "update-branch"],
                updateMethods: ["rebase"],
                mergeMethods: [],
                review: {
                  inlineComment: true,
                  reply: false,
                  resolve: false,
                  verdicts: ["comment", "approve", "request-changes"],
                },
                reviewers: { request: false, listCandidates: false },
                edit: { changeRequest: false, comment: false },
              },
              viewerPermissions: {
                actions: ["close", "update-branch"],
                updateMethods: ["rebase"],
                comment: true,
                resolve: false,
                verdicts: ["comment", "approve", "request-changes"],
                requestReviewers: false,
              },
            } satisfies typeof PullRequestDetail.Encoded);
          }
          if (payload.involvement !== "reviewing") sessionStorage.setItem("unscoped", "yes");
          return reply({
            entries: entries.filter(
              (entry) => sessionStorage.getItem(host + "#" + entry.number) !== "closed",
            ),
            viewers: { [host]: "demo" },
            providers: [
              {
                host,
                kind: provider,
                searchesOnHost: true,
                projectCount: 1,
                configured: true,
                detail: null,
              },
            ],
            errors: [],
            truncated: false,
            nextCursors: {},
          } satisfies typeof PullRequestListResult.Encoded);
        }
        if (
          tag === "orchestration.dispatchCommand" &&
          payload.type === "thread.pull-request.link"
        ) {
          sessionStorage.setItem("linked", payload.url);
          return reply({ sequence: 0 });
        }
        if (tag === "orchestration.dispatchCommand" && payload.type === "message.dispatch") {
          if (sessionStorage.getItem("batch")) {
            sessionStorage.setItem("batch:" + payload.threadId, payload.messageId);
            return send.call(this, data);
          }
          sessionStorage.setItem("review", payload.threadId);
          sessionStorage.setItem("message", payload.messageId);
          sessionStorage.setItem("instructions", payload.text);
          // Use the scenario's isolated Replay provider. Only the structured result is synthetic.
          return send.call(this, data);
        }
        if (tag === "orchestration.dispatchCommand" && payload.type === "run.interrupt") {
          const stopped = JSON.parse(sessionStorage.getItem("stops") ?? "[]");
          sessionStorage.setItem(
            "stops",
            JSON.stringify([...stopped, { threadId: payload.threadId, runId: payload.runId }]),
          );
          return reply({ sequence: 0 });
        }
        if (
          tag === "orchestration.getThreadProjection" &&
          sessionStorage.getItem("batch:" + payload.threadId)
        ) {
          const sample = JSON.parse(projection);
          sample.thread.id = payload.threadId;
          Object.assign(sample.runs[0], {
            id: "run-" + payload.threadId,
            threadId: payload.threadId,
            userMessageId: sessionStorage.getItem("batch:" + payload.threadId),
            status: "running",
            completedAt: null,
            output: null,
          });
          return reply(sample);
        }
        if (
          tag === "orchestration.getThreadProjection" &&
          payload.threadId === sessionStorage.getItem("review")
        ) {
          const sample = JSON.parse(projection);
          sample.thread.id = payload.threadId;
          sample.runs[0].threadId = payload.threadId;
          sample.runs[0].userMessageId = sessionStorage.getItem("message");
          sample.runs[0].output = {
            submittedAt: date,
            value: {
              headSha,
              notes: [
                "## Session refresh",
                "",
                "Checked the session lifetime.",
                "",
                "```html",
                '<svg viewBox="0 0 600 92" role="img" aria-label="Retry with a fresh session">',
                '<g fill="none" stroke="currentColor" opacity=".45"><rect x="4" y="18" width="156" height="54" rx="8"/><rect x="440" y="18" width="156" height="54" rx="8"/><path d="M160 45h56l-6 -6m6 6-6 6M380 45h60l-6 -6m6 6-6 6"/></g>',
                '<rect x="220" y="18" width="160" height="54" fill="#397de0" fill-opacity=".18" rx="8"/>',
                '<g fill="currentColor" text-anchor="middle"><text x="82" y="50">401 response</text><text x="300" y="50">Refresh session</text><text x="518" y="50">Retry request</text></g></svg>',
                "```",
                "",
                "The retry currently uses the expired session.",
                "",
                "- **Impact** — the next request also returns `401`.",
                "- **Fix** — refresh the session before retrying.",
                "",
                "| Scenario | Result |",
                "| --- | --- |",
                "| Expired session | Reproduced |",
                "| Valid session | Passed |",
              ].join("\n"),
              findings: [
                {
                  path: "session.ts",
                  line: 2,
                  side: "right",
                  severity: "P1",
                  title: "Retry reuses an expired session",
                  body: "Refresh the session before retrying a request that failed because the session expired.",
                },
              ],
            },
          };
          return reply(sample);
        }
        return send.call(this, data);
      };
    }, fixture);

    const instructions = "Check whether user sessions can expire during retries.";
    await t3.open("/settings/diffs");
    await screen.getByRole("button", "Edit review agent").tap();
    const dialog = screen.getByRole("dialog", "Edit review agent");
    await dialog.getByRole("textbox").fill(instructions);
    await app.screenshot("review-agent-definition");
    await dialog.getByRole("button", "Save", { exact: true }).tap();
    await expect(dialog).toHaveCount(0);
    await t3.open("/pull-requests?involvement=all");
    await expect(screen.getByText("Handle stale sessions", { exact: true })).toBeVisible();
    await expect(screen.getByText("Unassigned change", { exact: true })).toHaveCount(0);
    await screen.getByRole("button", "Code Review", { exact: true }).tap();
    const queue = screen.getByRole("region", "My review requests");
    const reviews = screen.getByRole("region", "Reviews");
    const repositories = screen.getByRole("button", /^Repository: /);
    const selectPRs = screen.getByRole("button", "Select PRs");
    const checkboxes = queue.getByRole("checkbox");
    await expect(queue.getByRole("listitem")).toHaveCount(3);
    await expect(reviews).toHaveCount(0);
    await expect(checkboxes).toHaveCount(0);
    const demo = queue.getByRole("group", "example/demo");
    await expect(demo.getByRole("listitem")).toHaveCount(2);
    await expect(demo.getByRole("button", /Handle stale sessions.*You approved/)).toBeVisible();
    await expect(
      demo.getByRole("button", /Keep search filters.*You requested changes/),
    ).toBeVisible();
    await expect(
      queue.getByRole("button", /Update the release tooling.*Needs review/),
    ).toBeVisible();
    await expect(queue.getByText("· You approved")).toHaveCount(1);
    await expect(queue.getByRole("group", "example/tools").getByRole("listitem")).toHaveCount(1);
    await expect(queue.getByRole("button", /All checks have passed/)).toBeVisible();
    await expect(queue.getByRole("button", /Some checks haven't completed/)).toBeVisible();
    const failing = demo.getByRole("button", /Some checks were not successful/);
    await expect(failing).toBeVisible();
    await app.screenshot("review-queue");
    await failing.tap();
    await expect(screen.getByText("Build and test")).toBeVisible();
    await failing.tap();
    expect(await browser.evaluate(() => sessionStorage.getItem("detail"))).toBe(null);
    const markDemo = demo.getByRole("checkbox", "Select all in example/demo");
    await selectPRs.tap();
    await expect(checkboxes).toHaveCount(5);
    await markDemo.tap();
    await selectPRs.tap();
    await expect(checkboxes).toHaveCount(0);
    await selectPRs.tap();
    await expect(screen.getByText("2 selected")).toHaveCount(0);
    await queue.getByRole("checkbox", "Select example/demo#18").tap();
    await browser.keyboard.press("Escape");
    await expect(checkboxes).toHaveCount(0);
    await expect(screen.getByText("1 selected")).toHaveCount(0);
    await selectPRs.tap();
    await markDemo.tap();
    await expect(screen.getByText("2 selected")).toBeVisible();
    expect(
      await browser.evaluate(() =>
        [...document.querySelectorAll("button[aria-label]")]
          .filter((button) =>
            [
              "Run reviews (2)",
              "Approve",
              "Request changes",
              "Rebase onto main",
              "Decline",
            ].includes(button.getAttribute("aria-label") ?? ""),
          )
          .map((button) => button.textContent),
      ),
    ).toEqual(["", "", "", "", ""]);
    await app.screenshot("review-selected");
    await demo.getByRole("button", /^example\/demo/).tap();
    await expect(demo.getByRole("listitem")).toHaveCount(0);
    await expect(screen.getByText("2 selected")).toHaveCount(0);
    await markDemo.tap();
    await expect(demo.getByRole("listitem")).toHaveCount(2);
    await expect(screen.getByText("2 selected")).toBeVisible();
    const search = screen.getByRole("searchbox", "Search pull requests");
    await search.fill("#18");
    await expect(queue.getByRole("listitem")).toHaveCount(1);
    await expect(screen.getByText("1 selected")).toBeVisible();
    await search.fill("");
    const firstRepo = queue.getByRole("group").first();
    await expect(firstRepo).toHaveAttribute("aria-label", "example/demo");
    await queue.getByRole("button", "Pin example/tools").tap();
    await expect(firstRepo).toHaveAttribute("aria-label", "example/tools");
    await repositories.tap();
    const toolsOption = screen.getByRole("menuitemcheckbox", "example/tools");
    const demoOption = screen.getByRole("menuitemcheckbox", "example/demo");
    await toolsOption.tap();
    await expect(queue.getByRole("listitem")).toHaveCount(1);
    await expect(demo).toHaveCount(0);
    await expect(screen.getByText("1 selected")).toHaveCount(0);
    await demoOption.tap();
    await expect(queue.getByRole("listitem")).toHaveCount(3);
    await expect(repositories.getByText("+1", { exact: true })).toBeVisible();
    await expect(screen.getByText("1 selected")).toHaveCount(0);
    await app.screenshot("filter-repositories");
    await demoOption.tap();
    await browser.keyboard.press("Escape");
    const hosts = screen.getByRole("combobox", "Pull request host");
    await hosts.tap();
    await screen.getByRole("option", "GitHub").tap();
    await expect(firstRepo).toHaveAttribute("aria-label", "example/demo");
    await expect(queue.getByRole("button", "Pin example/tools")).toBeVisible();
    await expect(checkboxes).toHaveCount(0);
    await expect(screen.getByText("1 selected")).toHaveCount(0);
    await queue.getByRole("button", /GitHub Keep search filters/).tap();
    await expect(screen.getByText("GitHub Keep search filters on reload")).toBeVisible();
    await expect(screen.getByText("· You requested changes")).toBeVisible();
    await expect(
      screen.getByText("Restore the saved filters when reopening search."),
    ).toBeVisible();
    expect(await browser.evaluate(() => location.pathname)).toBe("/code-review");
    await screen.getByRole("button", "Code Review", { exact: true }).last().tap();
    const writes = () =>
      browser.evaluate(() => JSON.parse(sessionStorage.getItem("writes") ?? "[]"));
    await selectPRs.tap();
    await markDemo.tap();
    await screen.getByRole("button", "Decline", { exact: true }).tap();
    const decline = screen.getByRole("dialog", /Decline/);
    await expect(decline.getByText("GitHub Handle stale sessions")).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(decline).toHaveCount(0);
    await expect(screen.getByText("2 selected")).toBeVisible();
    expect(await writes()).toEqual([]);
    await screen.getByRole("button", "Approve", { exact: true }).tap();
    const approve = screen.getByRole("dialog", "Approve (2)", { exact: true });
    await approve.getByRole("button", "Approve", { exact: true }).tap();
    await expect(approve).toHaveCount(0);
    await expect(screen.getByText("Approve · 0/2")).toBeVisible();
    await expect(checkboxes).toHaveCount(0);
    await app.screenshot("batch-in-progress");
    await selectPRs.tap();
    await markDemo.tap();
    await expect(screen.getByRole("button", "Approve", { exact: true })).toBeDisabled();
    await screen.getByRole("button", "Control Plane").tap();
    await expect(queue).toHaveCount(0);
    expect(await writes()).toHaveLength(1);
    await browser.evaluate(() => window.dispatchEvent(new Event("release-approval")));
    await expect(
      screen.getByText(/example\/demo#18 · The head moved while approving/),
    ).toBeVisible();
    await expect(screen.getByText("Approve (2) · 1 failed")).toBeVisible();
    await app.screenshot("batch-partial-failure");
    await screen.getByRole("button", "Dismiss notification").tap();
    expect(await writes()).toMatchObject([
      {
        host: "github.com",
        repository: "example/demo",
        number: 17,
        verdict: "approve",
        expectedHeadSha: "b".repeat(40),
        comments: [],
      },
      {
        host: "github.com",
        repository: "example/demo",
        number: 18,
        verdict: "approve",
        expectedHeadSha: "c".repeat(40),
        comments: [],
      },
    ]);
    await screen.getByRole("button", "Toggle main sidebar").tap();
    await screen.getByRole("button", "Code Review", { exact: true }).tap();
    await expect(demo.getByRole("button", /Handle stale sessions/)).toBeVisible();
    await selectPRs.tap();
    await queue.getByRole("checkbox", "Select example/demo#18").tap();
    await queue.getByRole("checkbox", "Select example/tools#19").tap();
    await screen.getByRole("button", "Request changes", { exact: true }).tap();
    const changes = screen.getByRole("dialog", "Request changes (2)", { exact: true });
    const sendChanges = changes.getByRole("button", "Request changes", { exact: true });
    await expect(sendChanges).toBeDisabled();
    await changes.getByRole("textbox").fill("Please add a regression test.");
    await app.screenshot("batch-request-changes");
    await sendChanges.tap();
    await expect(changes).toHaveCount(0);
    await expect(queue.getByText("· You requested changes")).toHaveCount(2);
    expect((await writes()).slice(2)).toMatchObject([
      {
        host: "bitbucket.org",
        repository: "example/demo",
        number: 18,
        verdict: "request-changes",
        body: "Please add a regression test.",
        comments: [],
      },
      {
        host: "bitbucket.org",
        repository: "example/tools",
        number: 19,
        verdict: "request-changes",
        body: "Please add a regression test.",
        comments: [],
      },
    ]);
    const rebase = screen.getByRole("button", "Rebase onto main", { exact: true });
    const confirmRebase = screen.getByRole("dialog", /Rebase onto main \(\d+\)/);
    const submitRebase = confirmRebase.getByRole("button", "Rebase onto main", { exact: true });
    await expect(checkboxes).toHaveCount(0);
    await selectPRs.tap();
    await queue.getByRole("checkbox", "Select example/tools#19").tap();
    await rebase.tap();
    await expect(confirmRebase.getByRole("alert")).toBeVisible();
    await expect(submitRebase).toBeDisabled();
    await confirmRebase.getByRole("button", "Cancel").tap();
    await screen.getByRole("button", "Clear selection").tap();
    await expect(checkboxes).toHaveCount(0);
    await selectPRs.tap();
    await markDemo.tap();
    await rebase.tap();
    await expect(confirmRebase.getByText(/session-0 → main/)).toBeVisible();
    await app.screenshot("batch-rebase");
    await submitRebase.tap();
    await expect(confirmRebase).toHaveCount(0);
    await expect(screen.getByText("Branch updated with the base branch")).toBeVisible();
    expect((await writes()).slice(4)).toMatchObject([
      {
        host: "bitbucket.org",
        number: 17,
        action: "update-branch",
        updateMethod: "rebase",
        expectedHeadSha: "b".repeat(40),
      },
      {
        host: "bitbucket.org",
        number: 18,
        action: "update-branch",
        updateMethod: "rebase",
        expectedHeadSha: "c".repeat(40),
      },
    ]);
    await queue.getByRole("button", /Update the release tooling.*You requested changes/).tap();
    await screen.getByRole("button", "Approve", { exact: true }).tap();
    await screen.getByRole("button", "Confirm approve?", { exact: true }).tap();
    await expect(screen.getByText("· You approved")).toBeVisible();
    await screen.getByRole("button", "Code Review", { exact: true }).last().tap();
    await expect(
      queue.getByRole("button", /Update the release tooling.*You approved/),
    ).toBeVisible();
    const environment = await runPromise(environmentId(app.baseUrl));
    const fromTicket = (number: number) =>
      "/code-review?" +
      new URLSearchParams({
        prUrl: "https://bitbucket.org/example/demo/pull-requests/" + number,
        environmentId: environment,
        projectId: fixture.projectId,
      });
    await t3.open(fromTicket(20));
    await expect(screen.getByRole("heading", "Unassigned change", { exact: true })).toBeVisible();
    await expect(screen.getByRole("button", "Run review")).toHaveCount(0);
    await t3.open(fromTicket(17));
    await expect(screen.getByText("Retry the request with the current session.")).toBeVisible();
    await expect(screen.getByRole("button", "Run review")).toBeVisible();
    const tabs = screen.getByRole("navigation", "Pull request tabs");
    await expect(tabs.getByText("Timeline")).toBeVisible();
    expect(await browser.evaluate(() => sessionStorage.getItem("review"))).toBe(null);
    await app.screenshot("start-review");
    await tabs.getByText("Code", { exact: true }).tap();
    await screen.getByRole("button", "Expand diff", { exact: true }).tap();
    await expect(screen.getByRole("button", "Collapse diff", { exact: true })).toBeVisible();
    expect(await browser.evaluate(() => location.pathname)).toBe("/code-review");
    await app.screenshot("review-code");
    await screen.getByRole("button", "Run review").tap();
    await screen.getByRole("button", "Edit draft").tap();
    const comment = "Refresh the expired session before the retry to avoid a second 401.";
    await screen.getByRole("textbox", "Draft comment").fill(comment);
    const agent = browser.locator('aside[aria-label="Review agent"]');
    const previousPanelWidth = await agent.boundingBox();
    await agent.getByRole("button", { name: "Chat", exact: true }).tap();
    await expect(agent).toBeVisible();
    await expect(agent.getByText(/Check whether user sessions/)).toBeVisible();
    await expect(
      screen.getByRole("navigation", "Threads").getByText("Review example/demo#17"),
    ).toHaveCount(0);
    expect(await browser.evaluate(() => location.pathname)).toBe("/code-review");
    await app.screenshot("embedded-agent");
    await expect(screen.getByText("session.ts", { exact: true })).toBeVisible();
    expect((await agent.boundingBox())?.width).toBe(previousPanelWidth?.width);
    await agent.getByRole("button", { name: /Drafts/ }).tap();
    await tabs.getByText("Summary", { exact: true }).tap();
    await expect(screen.getByText("Retry the request with the current session.")).toBeVisible();
    await agent.getByRole("button", { name: "session.ts#R2" }).tap();
    await expect(
      browser.locator(
        '.diff-render-surface [data-line="2"][data-line-type="change-addition"][data-selected-line]',
      ),
    ).toBeVisible();
    await expect(screen.getByRole("textbox", "Draft comment")).toHaveValue(comment);
    await screen.getByRole("button", "Save draft").tap();
    await expect(screen.getByText(comment)).toBeVisible();
    await app.screenshot("inline-draft");
    await screen.getByRole("button", "Review notes").tap();
    await expect(screen.getByRole("heading", "Session refresh")).toBeVisible();
    await expect(screen.getByRole("cell", "Reproduced")).toBeVisible();
    await expect(screen.getByText("Checked the session lifetime.")).toBeVisible();
    await expect(screen.getByText("The retry currently uses the expired session.")).toBeVisible();
    await expect(browser.locator('iframe[title="Review notes"]')).toBeVisible();
    await app.screenshot("review-result");
    const closeAgent = screen.getByRole("button", "Close agent panel");
    const reopenAgent = screen.getByRole("button", "Review agent", { exact: true });
    await expect(screen.getByRole("link", "Open in browser")).toHaveAttribute(
      "href",
      "https://bitbucket.org/example/demo/pull-requests/17",
    );
    await closeAgent.tap();
    await expect(screen.getByText("session.ts", { exact: true })).toBeVisible();
    await reopenAgent.tap();
    await expect(screen.getByText("Checked the session lifetime.")).toBeVisible();
    await screen.getByRole("button", "Preview post (1)").tap();
    const postComments = screen.getByRole("button", "Post to Bitbucket");
    await expect(postComments).toBeVisible();
    await expect(screen.getByRole("heading", "Session refresh")).toHaveCount(0);
    await expect(screen.getByText(comment)).toBeVisible();
    await screen.getByRole("button", "Edit drafts").tap();
    await expect(screen.getByRole("button", "Edit draft")).toBeVisible();
    expect(await browser.evaluate(() => sessionStorage.getItem("posted"))).toBe(null);
    const sent = await browser.evaluate(() => ({
      unscoped: sessionStorage.getItem("unscoped"),
      instructions: sessionStorage.getItem("instructions"),
      linked: sessionStorage.getItem("linked"),
    }));
    expect(sent.unscoped).toBe(null);
    expect(sent.linked).toBe("https://bitbucket.org/example/demo/pull-requests/17");
    expect(sent.instructions).toContain("$review");
    expect(sent.instructions).toContain("Markdown");
    expect(sent.instructions).toContain("```html");
    expect(sent.instructions).toContain(instructions);
    await t3.open(fromTicket(17));
    await expect(agent.getByText(comment)).toBeVisible();
    await expect(tabs.getByText("Summary", { exact: true })).toBeVisible();
    await t3.open("/mission-control");
    await expect(screen.getByRole("region", "Working")).toBeVisible();
    await expect(reviews).toHaveCount(0);
    await expect(screen.getByText("Review example/demo#17", { exact: true })).toHaveCount(0);
    await t3.open("/code-review");
    await expect(firstRepo).toHaveAttribute("aria-label", "example/tools");
    await expect(reviews.getByText("Drafts ready")).toBeVisible();
    const toggleReviews = reviews.getByRole("button", /^Reviews/);
    await toggleReviews.tap();
    await expect(reviews.getByRole("link")).toHaveCount(0);
    await toggleReviews.tap();
    const settled = screen.getByRole("button", "Settled threads", { exact: true });
    await reviews.getByRole("button", "Settle thread").tap();
    await expect(reviews).toHaveCount(0);
    await expect(demo.getByText("· Drafts ready")).toBeVisible();
    await browser.evaluate(() => {
      sessionStorage.setItem("head:17", "d".repeat(40));
      return null;
    });
    await t3.open("/code-review");
    await expect(settled).toBeVisible();
    await expect(reviews).toHaveCount(0);
    await settled.tap();
    await expect(reviews.getByRole("link", /Handle stale sessions/)).toBeVisible();
    await reviews.getByRole("button", "Un-settle thread").tap();
    await expect(settled).toHaveCount(0);
    await expect(reviews.getByText("Drafts ready")).toBeVisible();
    await repositories.tap();
    await demoOption.tap();
    await browser.keyboard.press("Escape");
    await app.screenshot("review-activity");
    await reviews.getByRole("link", /Handle stale sessions/).tap();
    await expect(screen.getByText(comment)).toBeVisible();
    expect(await browser.evaluate(() => location.pathname)).toBe("/code-review");
    await expect(screen.getByText("Retry the request with the current session.")).toBeVisible();
    await closeAgent.tap();
    await reopenAgent.tap();
    await expect(screen.getByText(comment)).toBeVisible();
    await screen.getByRole("button", "Code Review", { exact: true }).last().tap();
    await expect(demo.getByText("· Drafts ready")).toBeVisible();
    await expect(queue.getByRole("listitem")).toHaveCount(2);
    await repositories.tap();
    await screen.getByRole("menuitemcheckbox", "All repositories").tap();
    await expect(demo.getByText("· You approved")).toBeVisible();
    await screen.getByRole("button", "1 draft").tap();
    await screen.getByRole("button", "Preview post (1)").tap();
    await expect(screen.getByText(comment)).toBeVisible();
    const checkComments = screen.getByRole("checkbox", /checked these comments/);
    await expect(screen.getByText("b".repeat(12))).toBeVisible();
    await expect(screen.getByText("d".repeat(12))).toBeVisible();
    await expect(postComments).toBeDisabled();
    await checkComments.tap();
    // A second push must invalidate the confirmation even while the preview stays open.
    await browser.evaluate(() => {
      sessionStorage.setItem("head:17", "e".repeat(40));
      return null;
    });
    await agent.getByRole("button", { name: "Refresh", exact: true }).tap();
    await expect(screen.getByText("e".repeat(12))).toBeVisible();
    await expect(postComments).toBeDisabled();
    await checkComments.tap();
    await app.screenshot("confirm-comments");
    expect(await browser.evaluate(() => sessionStorage.getItem("posted"))).toBe(null);
    await postComments.tap();
    await expect(screen.getByText("Comments posted to Bitbucket.")).toBeVisible();
    expect(
      await browser.evaluate(() => JSON.parse(sessionStorage.getItem("posted") ?? "null")),
    ).toMatchObject({
      host: "bitbucket.org",
      repository: "example/demo",
      number: 17,
      verdict: "comment",
      expectedHeadSha: "e".repeat(40),
      comments: [{ path: "session.ts", body: comment, position: { newLine: 2 } }],
    });
    await screen.getByRole("button", "Code Review", { exact: true }).last().tap();
    await browser.evaluate(() => {
      sessionStorage.setItem("batch", "true");
      return null;
    });
    await selectPRs.tap();
    await queue.getByRole("checkbox", "Select example/demo#18").tap();
    await queue.getByRole("checkbox", "Select example/tools#19").tap();
    await screen.getByRole("button", "Run reviews (2)").tap();
    await expect(screen.getByRole("status", "Review agent")).toHaveCount(0);
    await expect(queue.getByText("· Reviewing")).toHaveCount(2);
    await expect(reviews.getByText("Reviewing", { exact: true })).toHaveCount(2);
    await expect(reviews.getByText("Posted", { exact: true })).toBeVisible();
    await expect(reviews.getByRole("button", "Settle thread", { exact: true })).toHaveCount(1);
    await expect(reviews.getByRole("group").first()).toHaveAttribute("aria-label", "example/tools");
    await expect(demo.getByRole("listitem")).toHaveCount(2);
    await expect(demo.getByText("· Posted")).toBeVisible();
    const ids = await browser.evaluate(() =>
      Object.keys(sessionStorage)
        .filter((key) => key.startsWith("batch:"))
        .map((key) => key.slice("batch:".length)),
    );
    expect(ids).toHaveLength(2);
    await expect(checkboxes).toHaveCount(0);
    await selectPRs.tap();
    await queue.getByRole("checkbox", "Select example/demo#18").tap();
    await queue.getByRole("checkbox", "Select example/tools#19").tap();
    await app.screenshot("batch-stop");
    await screen.getByRole("button", "Stop reviews (2)").tap();
    await expect(screen.getByRole("status", "Review agent")).toHaveCount(0);
    await expect(screen.getByText("2 selected")).toHaveCount(0);
    const stops = await browser.evaluate(() => JSON.parse(sessionStorage.getItem("stops") ?? "[]"));
    expect(stops).toHaveLength(2);
    expect(
      stops
        .map(({ threadId, runId }: { threadId: string; runId: string }) => [threadId, runId])
        .sort(),
    ).toEqual(ids.map((threadId) => [threadId, "run-" + threadId]).sort());
    await selectPRs.tap();
    await queue.getByRole("checkbox", "Select example/demo#18").tap();
    await queue.getByRole("checkbox", "Select example/tools#19").tap();
    await screen.getByRole("button", "Decline", { exact: true }).tap();
    await decline.getByRole("button", "Decline", { exact: true }).tap();
    await expect(decline).toHaveCount(0);
    await expect(screen.getByText("Pull request closed")).toBeVisible();
    await t3.open("/code-review");
    await expect(queue.getByRole("listitem")).toHaveCount(1);
    await expect(reviews.getByRole("group", "example/demo").getByRole("link")).toHaveCount(2);
    await expect(reviews.getByRole("group", "example/tools").getByRole("link")).toHaveCount(1);
    await app.screenshot("reviews-by-repo");
    await repositories.tap();
    await toolsOption.tap();
    await browser.keyboard.press("Escape");
    await expect(queue.getByRole("listitem")).toHaveCount(0);
    await expect(reviews.getByRole("link")).toHaveCount(1);
    await reviews.getByRole("button", "Unpin example/tools").tap();
    await reviews.getByRole("link", /Update the release tooling/).tap();
    await expect(tabs.getByText("Summary", { exact: true })).toBeVisible();
    await expect(agent).toBeVisible();
    expect((await writes()).slice(6)).toMatchObject([
      {
        host: "bitbucket.org",
        repository: "example/tools",
        number: 19,
        verdict: "approve",
        expectedHeadSha: "b".repeat(40),
      },
      {
        host: "bitbucket.org",
        repository: "example/demo",
        number: 18,
        action: "close",
        expectedHeadSha: "c".repeat(40),
      },
      {
        host: "bitbucket.org",
        repository: "example/tools",
        number: 19,
        action: "close",
        expectedHeadSha: "b".repeat(40),
      },
    ]);
  },
);
