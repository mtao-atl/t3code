import { RegistryContext } from "@effect/atom-react";
import {
  AuthSourceControlWriteScope,
  EnvironmentId,
  ProjectId,
  PullRequestOperationError,
  SourceControlProviderKind,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { environmentSession } from "~/state/session";
import { act, render } from "../../../test/render";
import { pullRequestPanelReference } from "../pullRequest/usePullRequestDetail";
import { draftKey, isReviewPosted, ReviewDrafts } from "./ReviewDrafts";
import type { ReviewResult } from "./reviewRun";

const headSha = "a".repeat(40);
const review: ReviewResult = {
  headSha,
  notes: "Reviewed the change.",
  findings: [
    {
      path: "main.ts",
      line: 1,
      side: "right",
      severity: "P1",
      title: "New call",
      body: "Check the caller.",
    },
    {
      path: "main.ts",
      line: 1,
      side: "left",
      severity: "P2",
      title: "Old call",
      body: "Preserve the fallback.",
    },
  ],
};

function session(provider: "github" | "bitbucket") {
  const host = provider === "github" ? "github.com" : "bitbucket.org";
  const entry = {
    environmentId: EnvironmentId.make("local"),
    projectId: ProjectId.make("app"),
    projectTitle: "App",
    repository: "org/app",
    number: 4,
    provider: SourceControlProviderKind.make(provider),
    host,
    viewer: "reviewer",
    viewerReviewRequested: true,
    state: "open",
    title: "Change a call",
    url: `https://${host}/org/app/pull/4`,
    isDraft: false,
    headBranch: "feature",
    baseBranch: "main",
    additions: 1,
    deletions: 1,
    mergeability: "unknown",
    author: null,
    createdAt: "2026-02-01T00:00:00Z",
    updatedAt: "2026-02-02T00:00:00Z",
    labels: [],
  } as const;
  const { environmentId } = entry;
  const reference = pullRequestPanelReference(entry);
  const initialValues = [
    [
      environmentSession.sessionStateAtom(environmentId),
      AsyncResult.success({ authenticated: true, permissions: [AuthSourceControlWriteScope] }),
      { skipInitialRun: true },
    ],
    [
      pullRequestEnvironment.detail({ environmentId, input: { ...reference, allowStale: false } }),
      AsyncResult.success({
        ...entry,
        headSha,
        viewerPermissions: { comment: true, verdicts: ["comment"] },
        capabilities: { review: { inlineComment: true, verdicts: ["comment"] } },
      }),
      { skipInitialRun: true },
    ],
    [
      pullRequestEnvironment.diff({
        environmentId,
        input: { ...reference, cacheHeadSha: headSha },
      }),
      AsyncResult.success({
        patch: [
          "diff --git a/main.ts b/main.ts",
          "index 1111111..2222222 100644",
          "--- a/main.ts",
          "+++ b/main.ts",
          "@@ -1,2 +1,2 @@",
          "-before()",
          "+after()",
          " context()",
          "",
        ].join("\n"),
        truncated: false,
        nextCursor: null,
      }),
      { skipInitialRun: true },
    ],
  ] as const;
  const registry = AtomRegistry.make({ initialValues });
  for (const [atom] of initialValues) registry.mount<unknown>(atom);
  const submit = vi.spyOn(pullRequestEnvironment.submitReview, "run").mockReturnValue(Effect.void);
  const threadId = ThreadId.make("draft-review-test");
  return {
    entry,
    threadId,
    submit,
    view: (result = review, viewer = "reviewer") => (
      <RegistryContext.Provider value={registry}>
        <ReviewDrafts
          entry={{ ...entry, viewer }}
          threadId={threadId}
          review={result}
          onReviewAgain={vi.fn()}
        />
      </RegistryContext.Provider>
    ),
    [Symbol.dispose]() {
      submit.mockRestore();
      registry.dispose();
      localStorage.removeItem(draftKey(entry, threadId));
    },
  };
}

it("keeps edits and exclusions through navigation and sends only the confirmed GitHub comments", async () => {
  using props = session("github");
  await using screen = await render(props.view());
  const button = (name: string) => screen.getByRole("button", { name });
  expect(screen.container.textContent).toContain("after()");
  await screen.getByRole("checkbox", { name: "Include Old call" }).click();
  await button("Edit draft").click();
  await screen.getByRole("textbox", { name: "Draft comment" }).fill("Handle null here.");
  await button("Save draft").click();
  await screen.rerender(null);
  await screen.rerender(props.view());
  await button("Preview post (1)").click();
  await expect.element(screen.getByText("Handle null here.")).toBeVisible();
  await expect.element(screen.getByText("Preserve the fallback.")).not.toBeInTheDocument();
  await button("Edit drafts").click();
  await button("Preview post (1)").click();
  expect(props.submit).not.toHaveBeenCalled();
  await button("Post to GitHub").click();
  expect(props.submit).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
    environmentId: props.entry.environmentId,
    input: {
      projectId: props.entry.projectId,
      host: "github.com",
      repository: "org/app",
      number: 4,
      expectedHeadSha: headSha,
      verdict: "comment",
      body: "",
      comments: [
        { path: "main.ts", position: { kind: "added", newLine: 1 }, body: "Handle null here." },
      ],
    },
  });
  expect(isReviewPosted(props.entry, props.threadId)).toBe(true);
  expect(isReviewPosted(props.entry, ThreadId.make("another-thread"))).toBe(false);
  await expect.element(screen.getByText("Comments posted to GitHub.")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /Preview post/ }))
    .not.toBeInTheDocument();
});

it("does not retry confirmed or uncertain Bitbucket comments automatically after a partial failure", async () => {
  using props = session("bitbucket");
  const first = Promise.withResolvers<void>();
  props.submit
    .mockReturnValueOnce(Effect.promise(() => first.promise))
    .mockReturnValueOnce(
      Effect.fail(new PullRequestOperationError({ operation: "submitReview", detail: "Offline" })),
    );
  await using screen = await render(props.view());
  const button = (name: string) => screen.getByRole("button", { name });
  await button("Preview post (2)").click();
  await button("Post to Bitbucket").click();
  await screen.rerender(null);
  await screen.rerender(props.view());
  expect(screen.container.textContent).toContain("Posting…");
  await act(() => first.resolve());
  await expect.element(screen.getByText(/Delivery wasn’t confirmed/)).toBeVisible();
  expect(props.submit).toHaveBeenCalledTimes(2);
  expect(isReviewPosted(props.entry, props.threadId)).toBe(false);
  await screen.rerender(null);
  await screen.rerender(props.view());
  await expect.element(button("Preview post (0)")).toBeDisabled();
  await expect.element(screen.getByText(/Delivery wasn’t confirmed/)).toBeVisible();
  await expect
    .element(screen.getByRole("checkbox", { name: "Include New call" }))
    .not.toBeInTheDocument();
  await screen.getByRole("checkbox", { name: "Include Old call" }).click();
  await button("Preview post (1)").click();
  await button("Post to Bitbucket").click();
  expect(props.submit).toHaveBeenCalledTimes(3);
  expect(props.submit.mock.calls[2]?.[1].input).toMatchObject({
    host: "bitbucket.org",
    verdict: "comment",
    comments: [{ position: { kind: "deleted", oldLine: 1 }, body: "Preserve the fallback." }],
  });
  expect(isReviewPosted(props.entry, props.threadId)).toBe(true);
});

it("blocks stale revisions, invalid diff locations and changed accounts", async () => {
  using props = session("github");
  await using screen = await render(props.view({ ...review, headSha: "b".repeat(40) }));
  const preview = screen.getByRole("button", { name: /Preview post/ });
  await expect.element(preview).toBeDisabled();
  await expect.element(screen.getByText(/changed or closed/)).toBeVisible();
  await screen.rerender(
    props.view({ ...review, findings: [{ ...review.findings[0]!, line: 500 }] }),
  );
  await expect.element(preview).toBeDisabled();
  await expect.element(screen.getByText(/available diff/)).toBeVisible();
  await screen.rerender(props.view(review, "someone-else"));
  await expect.element(preview).toBeDisabled();
  await expect.element(screen.getByText(/can’t post/)).toBeVisible();
  expect(props.submit).not.toHaveBeenCalled();
});
