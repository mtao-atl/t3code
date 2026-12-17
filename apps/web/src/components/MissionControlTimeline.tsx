import { toServerClock } from "@t3tools/client-runtime/clock";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleHelpIcon,
  CircleMinusIcon,
  GitForkIcon,
  MessageSquareIcon,
} from "lucide-react";
import { useState } from "react";

import { useClientSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { formatElapsedDurationLabel, formatShortTimestamp } from "../timestampFormat";
import type { Thread } from "../types";
import {
  missionThreadKey,
  useMissionSummaries,
  type MissionControlItem,
  type MissionGroups,
} from "./missionControlData";
import {
  needsUser,
  placeSpan,
  runSpan,
  type Placement,
  type RunSpan,
} from "./MissionControlTimeline.logic";
import { ProjectFavicon } from "./ProjectFavicon";
import { resolveThreadStatusPill } from "./Sidebar.logic";
import { Button } from "./ui/button";
import { Toggle, ToggleGroup } from "./ui/toggle-group";

const MINUTE = 60_000;
const TICK_MINUTES = 5;
const tones = {
  failed: {
    icon: CircleAlertIcon,
    text: "text-destructive-foreground",
    bar: "border-destructive/50 bg-destructive/15",
    dot: "bg-destructive",
  },
  attention: {
    icon: CircleHelpIcon,
    text: "text-warning-foreground",
    bar: "border-warning/50 bg-warning/15",
    dot: "bg-warning",
  },
  live: {
    icon: CircleDashedIcon,
    text: "text-info-foreground",
    bar: "border-info/50 bg-info/15",
    dot: "bg-info",
  },
  complete: {
    icon: CircleCheckIcon,
    text: "text-success-foreground",
    bar: "border-success/50 bg-success/15",
    dot: "bg-success",
  },
  stopped: {
    icon: CircleMinusIcon,
    text: "text-muted-foreground",
    bar: "border-border bg-muted",
    dot: "bg-muted-foreground",
  },
};

function laneTone({ thread, status, completed }: MissionControlItem) {
  if (
    status === "failed" ||
    status === "limited" ||
    (status === "ready" && thread.latestRun?.status === "failed")
  )
    return tones.failed;
  if (needsUser(status)) return tones.attention;
  if (status !== "ready") return tones.live;
  return completed ? tones.complete : tones.stopped;
}

function statusLabel(
  item: MissionControlItem,
  gt: ReturnType<typeof useGT>,
  m: ReturnType<typeof useMessages>,
) {
  const tone = laneTone(item);
  if (tone === tones.failed)
    return item.status === "limited" ? gt`Usage limit reached` : gt`Failed`;
  const pill = resolveThreadStatusPill({ thread: item.thread });
  if (pill) return m(pill.label);
  if (tone === tones.attention) return gt`Needs input`;
  if (tone === tones.live) return gt`Working`;
  return tone === tones.complete ? gt`Completed` : gt`Stopped`;
}

const laneTitle = ({ child, item: { thread } }: Lane) =>
  child && !thread.lineage.sideChat ? formatSubagentDisplayTitle(thread.title) : thread.title;

interface Lane {
  readonly key: string;
  readonly item: MissionControlItem;
  readonly parent: Thread;
  readonly child: boolean;
  readonly span: RunSpan | null;
  readonly place: Placement | null;
}

function buildLanes(
  items: readonly MissionControlItem[],
  childrenByParent: ReadonlyMap<string, MissionGroups>,
  now: number,
  period: number,
) {
  const lane = (item: MissionControlItem, parent: Thread, child: boolean): Lane => {
    const span = runSpan(item);
    const end = toServerClock(item.thread.environmentId, now);
    const place = span && placeSpan(span, end - period * MINUTE, end);
    return { key: missionThreadKey(item.thread), item, parent, child, span, place };
  };
  const order = (lane: Lane) => (lane.place ? (lane.place.start ?? lane.place.end) : 101);
  const seen = new Set<string>();
  const families: Lane[][] = [];
  for (const item of items) {
    const head = lane(item, item.thread, false);
    if (seen.has(head.key)) continue;
    seen.add(head.key);
    const family = childrenByParent.get(head.key);
    const children: Lane[] = [];
    for (const child of family ? [...family.working, ...family.recent, ...family.older] : []) {
      const key = missionThreadKey(child.thread);
      if (seen.has(key)) continue;
      seen.add(key);
      const next = lane(child, item.thread, true);
      if (next.place) children.push(next);
    }
    if (!head.place && !children.length) continue;
    families.push([head, ...children.sort((a, b) => order(a) - order(b))]);
  }
  return families.sort((a, b) => Math.min(...a.map(order)) - Math.min(...b.map(order))).flat();
}

export function MissionControlTimeline({
  items,
  childrenByParent,
  now,
  onOpen,
}: {
  items: readonly MissionControlItem[];
  childrenByParent: ReadonlyMap<string, MissionGroups>;
  now: number;
  onOpen: (thread: Thread, child?: Thread) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [period, setPeriod] = useState(30);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const lanes = buildLanes(items, childrenByParent, now, period);
  const selected =
    lanes.find((lane) => lane.key === selectedKey) ?? lanes.find((lane) => lane.place);
  const withSummary = useMissionSummaries(selected ? [selected.item] : [], [], []);
  const clock = (ms: number) => formatShortTimestamp(new Date(ms).toISOString(), timestampFormat);
  const intervals = period / TICK_MINUTES;
  const ticks = Array.from({ length: intervals + 1 }, (_, i) => i);
  const open = (lane: Lane) =>
    lane.child ? onOpen(lane.parent, lane.item.thread) : onOpen(lane.item.thread);

  return (
    <div className="@container flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {period === 15
            ? gt`Latest run of each thread, last 15 minutes`
            : gt`Latest run of each thread, last 30 minutes`}
        </p>
        <ToggleGroup
          aria-label={gt`Time range`}
          value={[String(period)]}
          onValueChange={(next) => {
            if (next[0] === "15" || next[0] === "30") setPeriod(Number(next[0]));
          }}
        >
          <Toggle value="15">{gt`15 min`}</Toggle>
          <Toggle value="30">{gt`30 min`}</Toggle>
        </ToggleGroup>
      </div>

      <section
        aria-label={gt`Runs by time`}
        className="rounded-xl border bg-card p-3 @lg:p-4 [--name:6.5rem] @lg:[--name:11rem] @3xl:[--name:14rem]"
      >
        <div className="grid grid-cols-[var(--name)_minmax(0,1fr)] pb-2 text-2xs text-muted-foreground">
          <span>{gt`Thread`}</span>
          <div className="relative h-4" aria-hidden>
            {ticks.map((i) => (
              <time
                key={i}
                className={cn(
                  "absolute whitespace-nowrap tabular-nums",
                  i === 0 ? "" : i === intervals ? "-translate-x-full" : "-translate-x-1/2",
                  i % 2 === 1 && i !== intervals && "@max-md:hidden",
                )}
                style={{ left: `${(i / intervals) * 100}%` }}
              >
                {i === intervals ? gt`Now` : clock(now - (intervals - i) * TICK_MINUTES * MINUTE)}
              </time>
            ))}
          </div>
        </div>
        {lanes.length ? (
          <ul className="flex flex-col">
            {lanes.map((lane) => {
              const tone = laneTone(lane.item);
              const label = statusLabel(lane.item, gt, m);
              const { place } = lane;
              const thread = lane.item.thread;
              const sideChat = thread.lineage.sideChat;
              const barEnd = place && (place.waiting ?? place.end);
              return (
                <li key={lane.key}>
                  <button
                    type="button"
                    aria-pressed={selected?.key === lane.key}
                    aria-label={[
                      laneTitle(lane),
                      sideChat ? gt`Side chat` : null,
                      label,
                      place && place.start === null ? gt`Start time unknown` : null,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                    onClick={() => setSelectedKey(lane.key)}
                    onDoubleClick={() => open(lane)}
                    className="grid h-10 w-full cursor-pointer grid-cols-[var(--name)_minmax(0,1fr)] items-center rounded-md text-left hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none aria-pressed:bg-accent"
                  >
                    <span
                      className={cn(
                        "flex min-w-0 items-center gap-1.5 pe-2 text-xs",
                        lane.child ? "ps-4 text-muted-foreground" : "ps-1.5 font-medium",
                      )}
                    >
                      {sideChat ? (
                        <MessageSquareIcon className="size-3 shrink-0" aria-hidden />
                      ) : (
                        lane.child && <GitForkIcon className="size-3 shrink-0" aria-hidden />
                      )}
                      <span className="truncate" dir="auto">
                        {laneTitle(lane)}
                      </span>
                    </span>
                    <span className="relative h-full border-r border-muted-foreground/40">
                      {ticks.slice(1, -1).map((i) => (
                        <span
                          key={i}
                          className="absolute inset-y-0 w-px bg-border"
                          style={{ left: `${(i / intervals) * 100}%` }}
                        />
                      ))}
                      {place && place.start !== null && barEnd !== null && barEnd > place.start && (
                        <span
                          className={cn(
                            "absolute inset-y-2 flex items-center overflow-hidden rounded border px-1.5 text-2xs",
                            place.waiting === null ? tone.bar : tones.live.bar,
                            sideChat && "border-dashed",
                            place.clipped && "rounded-s-none border-s-0",
                            place.waiting !== null && "rounded-e-none",
                          )}
                          style={{ left: `${place.start}%`, width: `${barEnd - place.start}%` }}
                        >
                          <span className="truncate @max-lg:hidden" dir="auto">
                            {laneTitle(lane)}
                          </span>
                        </span>
                      )}
                      {place && place.waiting !== null && place.end > place.waiting && (
                        <span
                          className={cn(
                            "absolute inset-y-2 rounded-e border border-s-0",
                            tones.attention.bar,
                            sideChat && "border-dashed",
                          )}
                          style={{
                            left: `${place.waiting}%`,
                            width: `${place.end - place.waiting}%`,
                          }}
                        />
                      )}
                      {place && (
                        <span
                          className={cn(
                            "absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card",
                            tone.dot,
                          )}
                          style={{ left: `${place.end}%` }}
                        />
                      )}
                      {place && place.start === null && (
                        <span
                          className={cn(
                            "absolute inset-y-0 flex items-center text-2xs whitespace-nowrap text-muted-foreground @max-md:hidden",
                            place.end < 50 ? "ps-3" : "-translate-x-full pe-3",
                          )}
                          style={{ left: `${place.end}%` }}
                        >
                          {gt`Start unknown`}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {period === 15
              ? gt`No runs in the last 15 minutes.`
              : gt`No runs in the last 30 minutes.`}
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-3 text-2xs text-muted-foreground">
          {(
            [
              [tones.live, gt`Working`],
              [tones.attention, gt`Needs input`],
              [tones.complete, gt`Completed`],
              [tones.failed, gt`Failed`],
            ] as const
          ).map(([tone, name]) => (
            <span key={tone.dot} className="flex items-center gap-1.5">
              <span className={cn("h-2.5 w-4 rounded-sm border", tone.bar)} />
              {name}
            </span>
          ))}
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-4 rounded-sm border border-dashed border-muted-foreground" />
            {gt`Side chat`}
          </span>
        </div>
      </section>

      {selected && (
        <RunDetail
          lane={selected}
          summary={withSummary(selected.item).summary}
          label={statusLabel(selected.item, gt, m)}
          now={now}
          clock={clock}
          onOpen={() => open(selected)}
        />
      )}
    </div>
  );
}

function RunDetail({
  lane,
  summary,
  label,
  now,
  clock,
  onOpen,
}: {
  lane: Lane;
  summary: string | null;
  label: string;
  now: number;
  clock: (ms: number) => string;
  onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { item, span } = lane;
  const tone = laneTone(item);
  const Icon = tone.icon;
  const serverNow = toServerClock(item.thread.environmentId, now);
  const rows: [string, string][] = span
    ? [
        [gt`Started`, span.start === null ? gt`Unknown` : clock(span.start)],
        [gt`Ended`, span.end === null ? gt`Still open` : clock(span.end)],
        ...(span.start === null
          ? []
          : [
              [
                gt`Duration`,
                formatElapsedDurationLabel(
                  new Date(span.start).toISOString(),
                  span.end ?? serverNow,
                  m,
                ),
              ] as [string, string],
            ]),
        ...(span.waitingFrom === null
          ? []
          : [[gt`Needs you since`, clock(span.waitingFrom)] as [string, string]]),
      ]
    : [];
  return (
    <section aria-label={gt`Selected run`} className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-start gap-3 border-b p-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-medium wrap-anywhere" dir="auto">
            {item.thread.lineage.sideChat && (
              <MessageSquareIcon
                className="me-1.5 inline size-4 text-muted-foreground"
                aria-label={gt`Side chat`}
              />
            )}
            {laneTitle(lane)}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="flex min-w-0 items-center gap-1.5">
              <ProjectFavicon project={item.project} className="size-3.5 shrink-0" defer />
              <span className="truncate" dir="auto">
                {item.project.title}
              </span>
            </span>
            <span className={cn("flex items-center gap-1.5 font-medium", tone.text)}>
              <Icon className="size-3.5 shrink-0" />
              {label}
            </span>
            {lane.child && (
              <span className="min-w-0 truncate" dir="auto">
                {gt`Part of ${{ thread: lane.parent.title }}`}
              </span>
            )}
          </div>
        </div>
        <Button size="compact" variant="outline" onClick={onOpen}>
          {gt`Open thread`} <ArrowRightIcon />
        </Button>
      </div>
      <div className="grid gap-4 p-4 @2xl:grid-cols-[minmax(0,1fr)_16rem]">
        <p className={cn("text-sm wrap-anywhere", !summary && "text-muted-foreground")} dir="auto">
          {summary ?? gt`No summary reported for this run.`}
        </p>
        {rows.length ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            {rows.map(([term, value]) => (
              <div key={term} className="contents">
                <dt className="text-muted-foreground">{term}</dt>
                <dd className="tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-xs text-muted-foreground">
            <T>No run times reported.</T>
          </p>
        )}
      </div>
    </section>
  );
}
