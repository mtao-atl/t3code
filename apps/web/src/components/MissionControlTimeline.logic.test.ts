import { describe, expect, it } from "vite-plus/test";

import { placeSpan, runSpan } from "./MissionControlTimeline.logic";

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 13, minute)).toISOString();
const ms = (minute: number) => Date.parse(at(minute));
const run = (startedAt: string | null, completedAt: string | null) => ({
  startedAt,
  requestedAt: null,
  completedAt,
});

describe("runSpan", () => {
  it("uses the latest run and the time the thread started waiting on the user", () => {
    expect(
      runSpan({
        thread: { latestRun: run(at(5), null), pendingUserInputAt: at(20) },
        status: "input",
        completed: false,
        timestamp: at(20),
      }),
    ).toEqual({ start: ms(5), end: null, waitingFrom: ms(20) });
  });

  it("keeps an unknown start unknown for a run-less child", () => {
    const child = { latestRun: null, pendingUserInputAt: null };
    expect(runSpan({ thread: child, status: "ready", completed: true, timestamp: at(9) })).toEqual({
      start: null,
      end: ms(9),
      waitingFrom: null,
    });
    expect(runSpan({ thread: child, status: "ready", completed: false, timestamp: at(9) })).toBe(
      null,
    );
  });
});

describe("placeSpan", () => {
  it("clips runs that started before the window and drops runs that ended before it", () => {
    const window = [ms(30), ms(60)] as const;
    expect(placeSpan({ start: ms(15), end: null, waitingFrom: ms(45) }, ...window)).toEqual({
      start: 0,
      clipped: true,
      end: 100,
      open: true,
      waiting: 50,
    });
    expect(placeSpan({ start: ms(0), end: ms(29), waitingFrom: null }, ...window)).toBe(null);
  });
});
