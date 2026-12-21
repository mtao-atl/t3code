/// <reference lib="dom" />
import {
  OrchestrationV2ThreadProjectionJson,
  ThreadId,
  type PullRequestDetail,
  type PullRequestListInput,
  type PullRequestListResult,
} from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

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
          projection: yield* encodeProjection(projection),
        };
      }).pipe(Effect.scoped),
    );

    await browser.addInitScript(({ projectId, projection }) => {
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
            threadId: string;
            text: string;
            messageId: string;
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
        if (tag === "pullRequests.submitReview") {
          sessionStorage.setItem("posted", JSON.stringify(payload));
          return reply(null);
        }
        if (tag === "pullRequests.list" || tag === "pullRequests.detail") {
          const host = payload.host ?? "bitbucket.org";
          const bitbucket = host === "bitbucket.org";
          const provider = bitbucket ? "bitbucket" : "github";
          const entries = [
            "Handle stale sessions",
            "Keep search filters on reload",
            "Unassigned change",
          ].map(
            (title, index) =>
              ({
                provider,
                host,
                projectId,
                projectTitle: "demo",
                repository: "example/demo",
                number: index + 17,
                title: bitbucket ? title : "GitHub " + title,
                url:
                  "https://" +
                  host +
                  "/example/demo/" +
                  (bitbucket ? "pull-requests/" : "pull/") +
                  (index + 17),
                headBranch: "session-" + index,
                baseBranch: "main",
                state: "open",
                isDraft: false,
                author: { name: "Sky", login: "sky", avatarUrl: null },
                mergeability: "unknown",
                additions: 26,
                deletions: 11,
                createdAt: date,
                updatedAt: date,
                viewerReviewRequested: index < 2,
                labels: [],
              }) as const,
          );
          if (tag === "pullRequests.detail") {
            return reply({
              ...entries[0]!,
              workspaceRoot: "/demo",
              body: "",
              headSha,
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
                actions: [],
                mergeMethods: [],
                review: {
                  inlineComment: true,
                  reply: false,
                  resolve: false,
                  verdicts: ["comment"],
                },
                reviewers: { request: false, listCandidates: false },
                edit: { changeRequest: false, comment: false },
              },
              viewerPermissions: {
                actions: [],
                comment: true,
                resolve: false,
                verdicts: ["comment"],
                requestReviewers: false,
              },
            } satisfies typeof PullRequestDetail.Encoded);
          }
          if (payload.involvement !== "reviewing") sessionStorage.setItem("unscoped", "yes");
          return reply({
            entries,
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
          sessionStorage.setItem("review", payload.threadId);
          sessionStorage.setItem("message", payload.messageId);
          sessionStorage.setItem("instructions", payload.text);
          // Use the scenario's isolated Replay provider. Only the structured result is synthetic.
          return send.call(this, data);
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
              notes: "Checked the session lifetime.",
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
    const queue = screen.getByRole("region", "Needs review");
    await expect(queue.getByRole("listitem")).toHaveCount(2);
    await app.screenshot("review-queue");
    const search = screen.getByRole("searchbox", "Search pull requests");
    await search.fill("#18");
    await expect(queue.getByRole("listitem")).toHaveCount(1);
    await search.fill("");
    const hosts = screen.getByRole("combobox", "Pull request host");
    await hosts.tap();
    await screen.getByRole("option", "GitHub").tap();
    await expect(queue.getByText("GitHub Handle stale sessions")).toBeVisible();
    await hosts.tap();
    await screen.getByRole("option", "Bitbucket").tap();
    await queue.getByRole("button", /Handle stale sessions/).tap();
    await app.screenshot("start-review");
    await screen.getByRole("button", "Run review").tap();
    await screen.getByRole("button", "Edit draft").tap();
    const comment = "Refresh the expired session before the retry to avoid a second 401.";
    await screen.getByRole("textbox", "Draft comment").fill(comment);
    await screen.getByRole("button", "Save draft").tap();
    await expect(screen.getByText(comment)).toBeVisible();
    await app.screenshot("inline-draft");
    await screen.getByRole("button", "Review notes").tap();
    await expect(screen.getByText("Checked the session lifetime.")).toBeVisible();
    await app.screenshot("review-result");
    const sent = await browser.evaluate(() => ({
      unscoped: sessionStorage.getItem("unscoped"),
      instructions: sessionStorage.getItem("instructions"),
      linked: sessionStorage.getItem("linked"),
    }));
    expect(sent.unscoped).toBe(null);
    expect(sent.linked).toBe("https://bitbucket.org/example/demo/pull-requests/17");
    expect(sent.instructions).toContain("$review");
    expect(sent.instructions).toContain(instructions);
    await t3.open("/code-review");
    await expect(
      screen.getByRole("region", "Drafts ready").getByText("Handle stale sessions"),
    ).toBeVisible();
    await screen.getByRole("button", "1 draft").tap();
    await screen.getByRole("button", "Preview post (1)").tap();
    await expect(screen.getByText(comment)).toBeVisible();
    await app.screenshot("confirm-comments");
    expect(await browser.evaluate(() => sessionStorage.getItem("posted"))).toBe(null);
    await screen.getByRole("button", "Post to Bitbucket").tap();
    await expect(screen.getByText("Comments posted to Bitbucket.")).toBeVisible();
    expect(
      await browser.evaluate(() => JSON.parse(sessionStorage.getItem("posted") ?? "null")),
    ).toMatchObject({
      host: "bitbucket.org",
      repository: "example/demo",
      number: 17,
      verdict: "comment",
      expectedHeadSha: "b".repeat(40),
      comments: [{ path: "session.ts", body: comment, position: { newLine: 2 } }],
    });
  },
);
