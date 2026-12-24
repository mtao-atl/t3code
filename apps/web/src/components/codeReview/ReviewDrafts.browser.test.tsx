import { RegistryContext } from "@effect/atom-react";
import { AuthSourceControlWriteScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { PullRequestOperationError } from "@t3tools/contracts/pullRequest";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import {
  parsePullRequestAnchor,
  pullRequestDiffPathMatches,
} from "@t3tools/shared/pullRequestAnchor";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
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

function session(
  provider: "github" | "bitbucket",
  currentHead = headSha,
  state: "open" | "closed" | "merged" = "open",
) {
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
    url: `https://${host}/org/app/${provider === "bitbucket" ? "pull-requests" : "pull"}/4`,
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
        state,
        headSha: currentHead,
        viewerPermissions: { comment: true, verdicts: ["comment"] },
        capabilities: { review: { inlineComment: true, verdicts: ["comment"] } },
      }),
      { skipInitialRun: true },
    ],
    [
      pullRequestEnvironment.diff({
        environmentId,
        input: { ...reference, cacheHeadSha: currentHead },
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
  const reveal = vi.fn<(url: string) => void>();
  return {
    entry,
    threadId,
    submit,
    reveal,
    view: (result = review, viewer = "reviewer") => (
      <RegistryContext.Provider value={registry}>
        <ReviewDrafts
          entry={{ ...entry, viewer }}
          threadId={threadId}
          review={result}
          chat={<input aria-label="Follow up" />}
          onReveal={reveal}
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

it("renders one Markdown document around sandboxed diagrams and keeps active content out", async () => {
  using props = session("github");
  await using screen = await render(
    props.view({
      ...review,
      findings: [],
      notes: [
        "## Request flow",
        "",
        "- **Retry** the `401` response.",
        "- Read the [policy][retry-policy].",
        "",
        "```html",
        '<div style="display:flex"><svg viewBox="0 0 180 40" onload="alert(1)"><text x="5" y="20">Retry</text></svg></div>',
        '<script>alert(1)</script><img src="https://example.com/pixel"><iframe src="/"></iframe>',
        '<meta http-equiv="refresh" content="0; url=/"><a href="/navigate">Do not navigate</a>',
        "```",
        "",
        "| Attempt | Session |",
        "| --- | --- |",
        "| Second | Fresh |",
        "",
        "> A retry needs a new token.",
        "",
        "Keep <script> as text here.",
        "",
        "````text",
        "```html",
        "<div>Example only</div>",
        "```",
        "````",
        "",
        "[retry-policy]: #policy",
      ].join("\n"),
    }),
  );
  await expect.element(screen.getByRole("heading", { name: "Request flow" })).toBeVisible();
  expect(screen.container.querySelector("li strong")?.textContent).toBe("Retry");
  expect(screen.container.querySelector("li code")?.textContent).toBe("401");
  expect(screen.container.querySelector('a[href="#policy"]')?.textContent).toBe("policy");
  await expect.element(screen.getByRole("cell", { name: "Fresh" })).toBeVisible();
  expect(screen.container.querySelector("blockquote")?.textContent).toContain(
    "A retry needs a new token.",
  );
  await vi.waitFor(() =>
    expect(screen.container.querySelector("pre")?.textContent).toContain("<div>Example only</div>"),
  );
  await expect.element(screen.getByText("Keep <script> as text here.")).toBeVisible();
  const frame = screen.getByTitle("Review notes");
  await expect.element(frame).toBeVisible();
  const iframe = frame.element() as HTMLIFrameElement;
  expect(screen.container.querySelectorAll("iframe")).toHaveLength(1);
  expect(iframe.sandbox.contains("allow-scripts")).toBe(false);
  await vi.waitFor(() =>
    expect(iframe.contentDocument?.querySelector("svg text")?.textContent).toBe("Retry"),
  );
  const doc = iframe.contentDocument!;
  expect(doc.querySelector("svg")?.getAttribute("viewBox")).toBe("0 0 180 40");
  expect(doc.querySelector("div")?.style.display).toBe("flex");
  expect(
    doc.querySelector('script, [onload], img, iframe, [href], meta[http-equiv="refresh"]'),
  ).toBeNull();
  expect(
    doc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content"),
  ).toContain("default-src 'none'");
  await expect
    .element(screen.getByRole("button", { name: /Preview post/ }))
    .not.toBeInTheDocument();
  expect(props.submit).not.toHaveBeenCalled();
});

it("keeps edits and exclusions through navigation and sends only the confirmed GitHub comments", async () => {
  using props = session("github");
  await using screen = await render(props.view());
  const button = (name: string) => screen.getByRole("button", { name });
  expect(screen.container.textContent).toContain("after()");
  await screen.getByRole("checkbox", { name: "Include Old call" }).click();
  await button("Edit draft").click();
  await screen.getByRole("textbox", { name: "Draft comment" }).fill("Handle null here.");
  await button("Chat").click();
  await screen.getByRole("textbox", { name: "Follow up" }).fill("What about null?");
  await button("Review notes").click();
  await button("Chat").click();
  await expect
    .element(screen.getByRole("textbox", { name: "Follow up" }))
    .toHaveValue("What about null?");
  await button("Review notes").click();
  await button("Preview post (1)").click();
  await expect.element(screen.getByText("Handle null here.")).toBeVisible();
  await button("Edit drafts").click();
  await expect
    .element(screen.getByRole("textbox", { name: "Draft comment" }))
    .toHaveValue("Handle null here.");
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

it("posts a reviewed Bitbucket commit when the host reports its 12-character ID", async () => {
  const short = headSha.slice(0, 12);
  using props = session("bitbucket", short);
  await using screen = await render(props.view());
  await screen.getByRole("button", { name: "Preview post (2)" }).click();
  const post = screen.getByRole("button", { name: "Post to Bitbucket" });
  await expect.element(post).toBeEnabled();
  await post.click();
  expect(props.submit.mock.calls.map(([, { input }]) => input.expectedHeadSha)).toEqual([
    short,
    short,
  ]);
});

it("requires checking the current Bitbucket lines before posting drafts from an older commit", async () => {
  const latest = "b".repeat(40);
  using props = session("bitbucket", latest);
  await using screen = await render(props.view());
  await screen.getByRole("button", { name: "main.ts#R1" }).click();
  const preview = screen.getByRole("button", { name: "Preview post (2)" });
  const post = screen.getByRole("button", { name: "Post to Bitbucket" });
  const confirm = screen.getByRole("checkbox", { name: /checked these comments/ });
  await preview.click();
  await screen.getByRole("button", { name: "main.ts#L1" }).click();
  expect(props.reveal).toHaveBeenCalledTimes(2);
  for (const [index, [url]] of props.reveal.mock.calls.entries()) {
    const anchor = parsePullRequestAnchor(url);
    if (anchor?.kind !== "diff") throw new Error("Finding did not select the native diff");
    expect(pullRequestDiffPathMatches(anchor.digest, "main.ts")).toBe(true);
    expect(anchor.range).toMatchObject({ start: 1, end: 1, side: index ? "left" : "right" });
  }
  await expect.element(post).toBeDisabled();
  await expect.element(screen.getByText(headSha.slice(0, 12))).toBeVisible();
  await expect.element(screen.getByText(latest.slice(0, 12))).toBeVisible();
  expect(screen.container.textContent).toContain("after()");
  await confirm.click();
  await expect.element(post).toBeEnabled();
  await screen.getByRole("button", { name: "Edit drafts" }).click();
  await preview.click();
  await expect.element(post).toBeDisabled();
  await confirm.click();
  expect(props.submit).not.toHaveBeenCalled();
  await post.click();
  expect(props.submit.mock.calls.map(([, { input }]) => input)).toMatchObject([
    {
      expectedHeadSha: latest,
      verdict: "comment",
      comments: [{ position: { kind: "added", newLine: 1 } }],
    },
    {
      expectedHeadSha: latest,
      verdict: "comment",
      comments: [{ position: { kind: "deleted", oldLine: 1 } }],
    },
  ]);
});

it.each(["closed", "merged"] as const)("never posts drafts to a %s Bitbucket PR", async (state) => {
  using props = session("bitbucket", headSha, state);
  await using screen = await render(props.view());
  await screen.getByRole("button", { name: "Preview post (2)" }).click();
  await expect.element(screen.getByRole("button", { name: "Post to Bitbucket" })).toBeDisabled();
  await expect.element(screen.getByText(new RegExp("^" + state + "$", "i"))).toBeVisible();
  await expect.element(screen.getByRole("checkbox")).not.toBeInTheDocument();
  expect(props.submit).not.toHaveBeenCalled();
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

it("previews the entire selection from notes but blocks unsafe posts", async () => {
  using props = session("github");
  await using screen = await render(props.view({ ...review, headSha: "b".repeat(40) }));
  const preview = screen.getByRole("button", { name: /Preview post/ });
  const post = screen.getByRole("button", { name: "Post to GitHub" });
  const edit = screen.getByRole("button", { name: "Edit drafts" });
  await screen.getByRole("button", { name: "Review notes" }).click();
  await expect.element(preview).toBeEnabled();
  await preview.click();
  await expect.element(screen.getByText("Check the caller.")).toBeVisible();
  await expect.element(screen.getByText(/changed or closed/)).toBeVisible();
  await expect.element(post).toBeDisabled();
  await edit.click();
  await expect.element(screen.getByRole("checkbox", { name: "Include Old call" })).toBeVisible();
  await screen.rerender(
    props.view({
      ...review,
      findings: [{ ...review.findings[0]!, line: 500 }, review.findings[1]!],
    }),
  );
  await preview.click();
  await expect.element(screen.getByText("main.ts#R500")).toBeVisible();
  await expect.element(screen.getByText("main.ts#L1")).toBeVisible();
  await expect.element(screen.getByText(/available diff/)).toBeVisible();
  await expect.element(post).toBeDisabled();
  await edit.click();
  await screen.getByRole("checkbox", { name: "Include New call" }).click();
  await preview.click();
  await expect.element(post).toBeEnabled();
  await edit.click();
  await screen.rerender(props.view(review, "someone-else"));
  await preview.click();
  await expect.element(post).toBeDisabled();
  await expect.element(screen.getByText(/can’t post/)).toBeVisible();
  expect(props.submit).not.toHaveBeenCalled();
});
