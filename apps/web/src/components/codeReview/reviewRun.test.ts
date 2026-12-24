import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import * as JsonSchema from "effect/JsonSchema";
import * as Schema from "effect/Schema";
import * as SchemaRepresentation from "effect/SchemaRepresentation";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  readReviewAnswer,
  readReviewSubmission,
  reviewKey,
  reviewOutputSchema,
  reviewPrompt,
  reviewState,
  reviewTarget,
  type ReviewEntry,
} from "./reviewRun";

const entry: ReviewEntry = {
  environmentId: EnvironmentId.make("local"),
  projectId: ProjectId.make("app"),
  projectTitle: "App",
  provider: SourceControlProviderKind.make("bitbucket"),
  host: "bitbucket.org",
  repository: "team/app",
  number: 4,
  url: "https://bitbucket.org/team/app/pull-requests/4",
  viewer: "reviewer",
  viewerReviewRequested: true,
  state: "open",
  title: "Untrusted title",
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
};
const github = {
  ...entry,
  host: "github.com",
  provider: SourceControlProviderKind.make("github"),
  url: "https://github.com/team/app/pull/4",
};

describe("review target and instructions", () => {
  it("pins each provider to its PR and drops extra URL data", () => {
    for (const request of [entry, github]) {
      const target = reviewTarget({ ...request, url: request.url + "/files?text=untrusted#test" });
      expect(target?.url).toBe(request.url);
      const prompt = reviewPrompt(request.provider, request.url, "Check test coverage.");
      expect(prompt).toContain(request.url);
      expect(prompt).toContain("Check test coverage.");
      expect(prompt).toContain("read-only");
      expect(prompt).toContain("Do not modify files");
      expect(prompt).not.toContain(request.title);
      expect(prompt.includes("$review")).toBe(request === entry);
      expect(prompt).toContain(request === entry ? "TWG" : "GitHub pull request tools");
    }
  });

  it("rejects mismatched providers, repositories, numbers and unsafe URLs", () => {
    for (const bad of [
      { ...github, provider: entry.provider },
      { ...entry, host: "github.com" },
      { ...entry, number: 7 },
      { ...entry, repository: "team/other" },
      { ...entry, url: entry.url.replace("https:", "http:") },
      { ...entry, url: entry.url.replace("https://", "https://someone@") },
    ])
      expect(reviewTarget(bad)).toBeNull();
  });

  it("does not mix PRs or accounts across a reload", () => {
    const keys = [
      entry,
      github,
      { ...entry, viewer: "other" },
      { ...entry, projectId: ProjectId.make("other") },
      { ...entry, environmentId: EnvironmentId.make("remote") },
    ].map(reviewKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(reviewKey({ ...entry, title: "Edited" })).toBe(reviewKey(entry));
  });
});

const finding = {
  path: "src/main.ts",
  line: 5,
  side: "left",
  severity: "P1",
  title: "Guard missing",
  body: "Retain the null check.",
};
const result = { headSha: "a".repeat(40), notes: "Compared both revisions.", findings: [finding] };
const blocked = { headSha: null, notes: "Unable to read the diff.", findings: [] };
const handle = {
  startedAt: 500,
  threadRef: scopeThreadRef(entry.environmentId, ThreadId.make("review")),
  messageId: MessageId.make("request"),
};
const run = {
  userMessageId: handle.messageId,
  id: RunId.make("run"),
  status: "completed",
} as const;

describe("review output", () => {
  it("compiles with T3's JSON Schema decoder and distinguishes no findings from a blocked review", () => {
    const schema = SchemaRepresentation.fromJsonSchemaDocument(
      JsonSchema.fromSchemaDraft2020_12(reviewOutputSchema),
    );
    const accepts = Schema.is(schema);
    const clean = { ...result, findings: [] };
    for (const value of [clean, result, blocked]) expect(accepts(value)).toBe(true);
    expect(accepts({ ...result, headSha: "short" })).toBe(false);
    expect(accepts({ ...result, findings: [{ ...finding, line: 0 }] })).toBe(false);
    expect(readReviewSubmission(clean)).toEqual({ result: clean });
    expect(readReviewSubmission(blocked)).toEqual({ error: blocked.notes });
  });

  it("rejects the entire review when any comment cannot be anchored", () => {
    for (const change of [
      { line: 0 },
      { line: 2.5 },
      { side: "old" },
      { path: "/tmp/file" },
      { path: "../file" },
      { path: "src/../file" },
      { path: "C:\\file" },
      { severity: "urgent" },
      { body: " " },
    ]) {
      expect(
        readReviewSubmission({ ...result, findings: [finding, { ...finding, ...change }] }),
      ).toBeNull();
    }
  });

  it("accepts only a complete JSON answer as a fallback", () => {
    const json = JSON.stringify(result);
    expect(readReviewAnswer(json)).toEqual({ result });
    expect(readReviewAnswer(`\n\`\`\`json\n${json}\n\`\`\`\n`)).toEqual({ result });
    for (const text of ["", "No issues", "{}", "Example " + json, json + json, json.slice(0, -1)]) {
      expect(readReviewAnswer(text)).toBeNull();
    }
  });

  it("reads only the original run's output even after further messages and never loads its transcript", () => {
    const read = vi.fn();
    const output = { value: result, submittedAt: "2026-02-02T00:05:00Z" };
    const other = {
      userMessageId: MessageId.make("followup"),
      id: RunId.make("another"),
      status: "running",
    } as const;
    expect(reviewState(handle, [{ ...run, output }, other], null, read)).toMatchObject({
      status: "ready",
      result,
      runId: run.id,
    });
    expect(reviewState(handle, [other], null, read)).toMatchObject({ status: "failed" });
    expect(read).not.toHaveBeenCalled();
  });

  it("handles running, interrupted, failed and malformed completions without producing drafts", () => {
    const read = vi.fn(() => "No issues.");
    for (const status of ["preparing", "running", "waiting"] as const) {
      expect(reviewState(handle, [{ ...run, status }], null, read)).toMatchObject({
        status: "running",
        runId: run.id,
      });
    }
    expect(reviewState(handle, [{ ...run, status: "interrupted" }], null, read).status).toBe(
      "stopped",
    );
    expect(reviewState(handle, [{ ...run, status: "failed" }], "Denied", read)).toMatchObject({
      status: "failed",
      error: "Denied",
    });
    expect(read).not.toHaveBeenCalled();
    expect(reviewState(handle, [run], null, read).status).toBe("failed");
    expect(read).toHaveBeenCalledWith(run.id);
  });
});
