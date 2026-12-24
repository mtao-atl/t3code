import { RuntimeRequestId, RunId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";
import { makeThreadFixture } from "../test-fixtures";
import { missionControlAction } from "./missionControlActions";

it("only answers the current free-text question, never a stale request or a protected card", () => {
  const shell = makeThreadFixture();
  const requestId = RuntimeRequestId.make("current");
  const request = { id: requestId, kind: "user_input" as const, createdAt: shell.source.createdAt };
  const thread = {
    ...shell,
    hasPendingUserInput: true,
    source: { ...shell.source, pendingRuntimeRequest: request },
  };
  const input = {
    requestId,
    createdAt: shell.createdAt,
    questions: [
      { id: "tabs", header: "Session", question: "Which tabs?", options: [], multiSelect: false },
    ],
    responseCapability: "live" as const,
    dismissible: false,
  };
  const pending = { approvals: [], userInputs: [input] };
  expect(missionControlAction(thread, pending)).toMatchObject({
    action: "answer",
    question: "Which tabs?",
    requestId,
  });
  expect(
    missionControlAction(thread, {
      ...pending,
      userInputs: [{ ...input, requestId: RuntimeRequestId.make("previous") }],
    }).action,
  ).toBe("open");
  const protectedThread = {
    ...thread,
    source: { ...thread.source, pendingRuntimeRequest: { ...request, userOnly: true } },
  };
  expect(missionControlAction(protectedThread, pending).action).toBe("open");
});

it("queues behind an active run and leaves approvals to the full thread", () => {
  const thread = makeThreadFixture();
  const running = makeThreadFixture({
    runtime: {
      status: "running",
      activeRunId: RunId.make("running"),
      providerInstanceId: thread.providerInstanceId,
      providerName: null,
      lastError: null,
      updatedAt: thread.updatedAt,
    },
  });
  expect(missionControlAction(running, null).action).toBe("queue");
  expect(missionControlAction({ ...running, hasPendingApprovals: true }, null).action).toBe("open");
});
