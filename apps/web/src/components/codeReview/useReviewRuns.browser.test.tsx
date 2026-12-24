import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";

import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { orchestrationEnvironment } from "~/state/orchestration";
import { environmentProjects } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { environmentSession } from "~/state/session";
import { environmentThreadShells, threadEnvironment } from "~/state/threads";
import { render } from "../../../test/render";
import { reviewOutputSchema, type ReviewEntry } from "./reviewRun";
import { completedReviewProjection, runningReviewProjection, useReviewRuns } from "./useReviewRuns";

const environmentId = EnvironmentId.make("review-test");
const projectId = ProjectId.make("app");
const runId = RunId.make("review-run");
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "test-model" };
const entry = {
  environmentId,
  projectId,
  provider: SourceControlProviderKind.make("bitbucket"),
  host: "bitbucket.org",
  repository: "team/app",
  number: 42,
  url: "https://bitbucket.org/team/app/pull-requests/42",
  viewer: "me",
  viewerReviewRequested: true,
  projectTitle: "App",
  title: "Fix timeout",
  author: null,
  headBranch: "fix",
  baseBranch: "main",
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  additions: 0,
  deletions: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  labels: [],
} as ReviewEntry;

function ReviewControls({ viewing }: { viewing: boolean }) {
  const { start, stop, runFor } = useReviewRuns(viewing ? [entry] : []);
  const [message, setMessage] = useState("");
  const row = runFor(entry);
  function launch() {
    void Promise.all([start(entry, "Check coverage."), start(entry, "Check coverage.")])
      .then(() => setMessage("started"))
      .catch((cause) => setMessage(cause.message));
  }
  return (
    <>
      <button onClick={launch}>Start</button>
      <button onClick={() => row && void stop(row)}>Stop</button>
      <output>{message || row?.result?.notes || row?.status}</output>
    </>
  );
}

function session(
  ids?: { threadId: ThreadId; messageId: MessageId },
  completed = false,
  supervisedOnly = false,
) {
  const config = {
    ...(supervisedOnly
      ? { managedPolicy: { limits: { maxRuntimeMode: "approval-required" } } }
      : {}),
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      defaultModelSelection: modelSelection,
      defaultRuntimeMode: "full-access",
    },
    providers: [
      {
        ...modelSelection,
        driver: "codex",
        status: "ready",
        models: [],
        enabled: true,
        installed: true,
        supportedRuntimeModes: ["approval-required", "auto", "full-access"],
      },
    ],
  };
  const projection = completed ? completedReviewProjection : runningReviewProjection;
  const status = completed ? "completed" : "running";
  const run = {
    id: runId,
    userMessageId: ids?.messageId,
    status,
    output: completed
      ? {
          value: { headSha: "a".repeat(40), notes: "Read from T3", findings: [] },
        }
      : undefined,
  };
  const seeded = [
    [serverEnvironment.configValueAtom(environmentId), config, { skipInitialRun: true }],
    [
      environmentProjects.projectAtom(scopeProjectRef(environmentId, projectId)),
      { id: projectId },
      { skipInitialRun: true },
    ],
    ...(ids
      ? ([
          [
            environmentThreadShells.quietThreadShellAtom(
              scopeThreadRef(environmentId, ids.threadId),
            ),
            { latestRun: { runId, status }, runtime: { status } },
            { skipInitialRun: true },
          ],
          [
            projection({ environmentId, input: { threadId: ids.threadId, fields: ["runs"] } }),
            AsyncResult.success({ runs: [run] }),
            { skipInitialRun: true },
          ],
        ] as const)
      : []),
  ] as const;
  const registry = AtomRegistry.make({ initialValues: seeded });
  for (const [atom] of seeded) registry.mount<unknown>(atom);
  return {
    view: (
      <RegistryContext.Provider value={registry}>
        <ReviewControls viewing={!!ids} />
      </RegistryContext.Provider>
    ),
    [Symbol.dispose]: () => registry.dispose(),
  };
}

it.each(["auto", "approval-required"] as const)(
  "checks the grant, launches one review in %s under policy, stops only its run, and reloads the draft",
  async (mode) => {
    const ok = Effect.succeed({ sequence: 1 });
    using create = vi.spyOn(threadEnvironment.create, "run").mockReturnValue(ok);
    using link = vi.spyOn(threadEnvironment.linkPullRequest, "run").mockReturnValue(ok);
    using dispatch = vi
      .spyOn(orchestrationEnvironment.v2.dispatchCommand, "run")
      .mockReturnValue(ok);
    using interrupt = vi.spyOn(threadEnvironment.interruptTurn, "run").mockReturnValue(ok);
    using _config = vi.spyOn(serverEnvironment, "configValueAtom").mockReturnValue(Atom.make(null));
    using _project = vi.spyOn(environmentProjects, "projectAtom").mockReturnValue(Atom.make(null));
    using _shell = vi
      .spyOn(environmentThreadShells, "quietThreadShellAtom")
      .mockReturnValue(Atom.make(null));
    using initial = session(undefined, false, mode === "approval-required");
    using grant = vi
      .spyOn(environmentSession, "sessionStateAtom")
      .mockReturnValue(Atom.make(AsyncResult.initial()));
    try {
      await using screen = await render(initial.view);
      const start = screen.getByRole("button", { name: "Start" });
      await start.click();
      await expect
        .element(screen.getByText("This connection cannot change threads or projects."))
        .toBeVisible();
      expect(create).not.toHaveBeenCalled();
      grant.mockReturnValue(
        Atom.make(
          AsyncResult.success({
            authenticated: true,
            permissions: [AuthOrchestrationOperateScope],
            auth: {
              policy: "remote-reachable",
              bootstrapMethods: [],
              sessionMethods: [],
              sessionCookieName: "test",
            },
          } as const),
        ),
      );
      await screen.rerender(null);
      await screen.rerender(initial.view);
      await start.click();
      await expect.element(screen.getByText("started")).toBeVisible();
      const sent = dispatch.mock.calls[0]?.[1].input;
      if (sent?.type !== "message.dispatch") throw new Error("Missing review dispatch");
      const { threadId, messageId } = sent;
      expect(create).toHaveBeenCalledTimes(1);
      expect(create.mock.calls[0]?.[1].input).toMatchObject({
        projectId,
        threadId,
        modelSelection,
        runtimeMode: mode,
      });
      expect(link.mock.calls[0]?.[1].input).toMatchObject({ threadId, url: entry.url, number: 42 });
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(dispatch.mock.calls[0]?.[1].input).toMatchObject({
        threadId,
        messageId,
        outputSchema: reviewOutputSchema,
        type: "message.dispatch",
        text: expect.stringContaining("Check coverage."),
      });
      using active = session(sent);
      using reload = session(sent, true);
      await screen.rerender(null);
      await screen.rerender(active.view);
      await expect.element(screen.getByText("running")).toBeVisible();
      await screen.getByRole("button", { name: "Stop" }).click();
      expect(interrupt.mock.calls[0]?.[1]).toEqual({ environmentId, input: { threadId, runId } });
      await screen.rerender(null);
      await screen.rerender(reload.view);
      await expect.element(screen.getByText("Read from T3")).toBeVisible();
      expect(dispatch).toHaveBeenCalledTimes(1);
    } finally {
      localStorage.removeItem("t3code:review-runs:v1");
    }
  },
);
