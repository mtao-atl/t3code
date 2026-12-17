import { expect, it } from "vite-plus/test";

import { missionTeamAgents } from "./MissionControlTeam";
import type { MissionControlItem, MissionGroups } from "./missionControlData";
import type { Thread } from "../types";

const thread = (
  id: string,
  parentThreadId: string | null,
  extra: Partial<Thread["lineage"]> = {},
  delegatedFrom: Thread["delegatedFrom"] = null,
  environmentId = "env",
) =>
  ({
    id,
    environmentId,
    delegatedFrom,
    lineage: {
      parentThreadId,
      relationshipToParent: parentThreadId ? "subagent" : null,
      rootThreadId: "root",
      ...extra,
    },
  }) as unknown as Thread;
const item = (t: Thread) => ({ thread: t }) as MissionControlItem;

it("keeps only true team members in parent-first order", () => {
  const root = thread("root", null);
  const a = thread("a", "root");
  const a1 = thread("a1", "a");
  const side = thread("side", "root", { sideChat: true, relationshipToParent: "fork" });
  const sideAgent = thread("sideAgent", "side");
  const fork = thread("fork", "root", { relationshipToParent: "fork" });
  const remote = thread(
    "remote",
    null,
    {},
    { environmentId: "env" as never, threadId: "root" as never, title: "x" },
    "env2",
  );
  const remoteChild = thread("rc", "remote", {}, null, "env2");
  const loopA = thread("loopA", "loopB");
  const loopB = thread("loopB", "loopA");
  const family = {
    working: [a1, side, remoteChild].map(item),
    recent: [sideAgent, fork, loopA].map(item),
    older: [a, remote, loopB].map(item),
    unreadSideChats: 0,
  } as MissionGroups;
  expect(missionTeamAgents(root, family).map(({ thread }) => thread.id)).toEqual([
    "a",
    "a1",
    "remote",
    "rc",
  ]);
  expect(missionTeamAgents(root, undefined)).toEqual([]);
});
