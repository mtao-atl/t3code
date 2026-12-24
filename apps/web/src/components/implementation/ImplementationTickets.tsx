import { useAtomValue } from "@effect/atom-react";
import {
  canMoveOpenSpecTicket,
  implementationKey,
  jiraColumnContains,
  openSpecStages,
  type OpenSpecStage,
} from "@t3tools/client-runtime/implementation";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { JiraBoardColumn } from "@t3tools/contracts/issue";
import * as Arr from "effect/Array";
import { useGT } from "gt-react";
import {
  ArchiveIcon,
  CheckIcon,
  ChevronDownIcon,
  CodeXmlIcon,
  CompassIcon,
  EllipsisIcon,
  FilePenLineIcon,
  FileSearchIcon,
  GripVerticalIcon,
  MessageSquareTextIcon,
  PanelRightOpenIcon,
  PlayIcon,
} from "lucide-react";
import { useState, type DragEvent } from "react";
import { cn } from "~/lib/utils";
import { issueEnvironment } from "~/state/issues";
import { useEnvironmentScope } from "~/state/session";
import { textDirection } from "~/textDirection";
import { JiraIcon } from "../Icons";
import { RelativeTime } from "../RelativeTime";
import { ReviewActionButton } from "../codeReview/ReviewActionButton";
import { IssueRow } from "../issue/IssueRow";
import { IssueStateGlyph } from "../issue/issuePresentation";
import { PullRequestActorAvatar } from "../pullRequest/pullRequestPresentation";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPopup,
  DialogPanel,
  DialogTitle,
} from "../ui/dialog";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { IntegrationReviewSettings } from "./IntegrationReviewSettings";
import { JiraMoveDialog } from "./JiraMoveDialog";
import {
  useStageLabels,
  type ImplementationEntry,
  type ImplementationSession,
} from "./useImplementationSessions";

export type Ticket = {
  entry: ImplementationEntry;
  projects: readonly Pick<ImplementationEntry, "projectId" | "projectTitle">[];
};

export type Row = Ticket & { session: ImplementationSession | undefined };

const stageIcons = {
  explore: CompassIcon,
  propose: FilePenLineIcon,
  apply: CodeXmlIcon,
  review: FileSearchIcon,
  archive: ArchiveIcon,
};
const stageColors = {
  explore: "text-info-foreground",
  propose: "text-primary",
  apply: "text-warning-foreground",
  review: "text-guest-foreground",
  archive: "text-success-foreground",
};

export function SessionStatus({ session }: { session: ImplementationSession }) {
  const { status } = session;
  const busy = status === "running" || status === "starting";
  const report = session.stage === "review" && status === "finished";
  const success = (status === "finished" && !report) || status === "passed" || status === "fixed";
  return (
    <span
      role="status"
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground",
        (busy || report) && "text-primary",
        success && "text-success-foreground",
        status === "failed" && "text-error-foreground",
        (status === "blocked" || status === "waiting") && "text-warning-foreground",
        status === "changes" && stageColors.review,
      )}
    >
      {busy ? (
        <Spinner className="size-3" />
      ) : report ? (
        <MessageSquareTextIcon className="size-3.5 shrink-0" />
      ) : success ? (
        <CheckIcon className="size-3.5 shrink-0" />
      ) : status === "changes" ? (
        <FileSearchIcon className="size-3.5 shrink-0" />
      ) : (
        <span className="size-1.5 shrink-0 rounded-full bg-current" />
      )}
      <span className="truncate">{session.label}</span>
    </span>
  );
}

const ticketDrag = "application/x-t3-implementation-ticket";
type DraggedTicket = { row: Row; canRun: boolean; canTransition: boolean };

function stageReady(row: Row) {
  return (
    canMoveOpenSpecTicket(row.session?.status) &&
    (!row.session || row.session.sequence !== undefined)
  );
}

function TicketItem({
  row,
  board,
  jira,
  selected,
  projectLabel,
  open,
  run,
  drag,
}: {
  row: Row;
  board: boolean;
  jira: boolean;
  selected: boolean | undefined;
  projectLabel: string;
  open: (showAgent: boolean) => void;
  run: (stage: OpenSpecStage) => void;
  drag: (ticket: DraggedTicket | null) => void;
}) {
  const gt = useGT();
  const labels = useStageLabels();
  const { entry, session } = row;
  const canOperate = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  const canWrite = useAtomValue(issueEnvironment.setState.permissionAtom(entry.environmentId));
  const canTransition = jira && canWrite && !!entry.state.id;
  const canRun = canOperate && stageReady(row);
  const movable = board && (canRun || canTransition);
  const agentLabel = session
    ? gt`Open OpenSpec for ${{ ticket: entry.displayKey }}`
    : gt`Start OpenSpec Explore for ${{ ticket: entry.displayKey }}`;
  const moveLabel = gt`Move ${{ ticket: entry.displayKey }} and run`;
  const menu = (
    <Menu>
      <MenuTrigger
        render={<Button variant="ghost-muted" size="icon-xs" />}
        aria-label={moveLabel}
        disabled={!canRun}
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>{moveLabel}</MenuGroupLabel>
          {openSpecStages.map((stage) => {
            const Icon = stageIcons[stage];
            return (
              <MenuItem key={stage} disabled={session?.stage === stage} onClick={() => run(stage)}>
                <Icon className={stageColors[stage]} />
                {labels[stage]}
                {stage === session?.stage && <CheckIcon className="ms-auto" />}
              </MenuItem>
            );
          })}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
  return (
    <li
      draggable={movable}
      onDragStart={(event) => {
        if (!movable) {
          event.preventDefault();
          return;
        }
        const key = implementationKey(entry);
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(ticketDrag, key);
        drag({ row, canRun, canTransition });
      }}
      onDragEnd={() => drag(null)}
      className={cn(
        "min-w-0",
        selected !== undefined
          ? "relative"
          : board
            ? "relative flex flex-col rounded-xl border border-border/60 bg-muted/45 px-3 py-2.5 hover:bg-muted/75"
            : "flex items-center gap-1 hover:bg-accent/50",
      )}
    >
      {selected !== undefined ? (
        <button
          type="button"
          aria-pressed={selected}
          onClick={() => open(true)}
          className={cn(
            "flex h-20 w-full cursor-pointer flex-col gap-1.5 rounded-lg border border-border/60 bg-muted/45 p-2 text-start text-xs hover:bg-muted/75",
            movable && "cursor-grab active:cursor-grabbing",
            selected && "border-primary/60 bg-primary/10 hover:bg-primary/15",
          )}
        >
          <span
            className={cn(
              "flex w-full min-w-0 items-center justify-between gap-1 text-2xs text-muted-foreground",
              selected && "text-primary",
            )}
          >
            <span className="truncate">{entry.displayKey}</span>
            {session?.status === "running" || session?.status === "starting" ? (
              <Spinner size="xs" />
            ) : movable ? (
              <GripVerticalIcon className="size-3 shrink-0" />
            ) : null}
          </span>
          <span className="line-clamp-2 font-medium wrap-anywhere" dir={textDirection(entry.title)}>
            {entry.title}
          </span>
        </button>
      ) : board ? (
        <>
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <IssueStateGlyph state={entry.state} />
            <span className="shrink-0">{entry.displayKey}</span>
            {jira && <span className="truncate">{entry.state.name}</span>}
            <div className="relative z-1 ms-auto flex">
              {!session && (
                <ReviewActionButton
                  label={agentLabel}
                  size="icon-xs"
                  disabled={!canOperate}
                  onClick={() => open(true)}
                >
                  <PlayIcon className="text-primary" />
                </ReviewActionButton>
              )}
              {menu}
            </div>
          </div>
          <button
            type="button"
            onClick={() => open(false)}
            className="mt-1 flex flex-1 cursor-pointer flex-col gap-3 text-start after:absolute after:inset-0 after:rounded-xl active:cursor-grabbing"
          >
            <span
              className="line-clamp-3 min-h-10 text-sm font-medium wrap-anywhere"
              dir={textDirection(entry.title)}
            >
              {entry.title}
            </span>
            <span className="mt-auto flex w-full min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              {entry.author && <PullRequestActorAvatar actor={entry.author} />}
              <bdi dir="auto" className="truncate">
                {entry.projectTitle}
              </bdi>
              <span className="ms-auto shrink-0">
                <RelativeTime timestamp={entry.updatedAt} />
              </span>
            </span>
          </button>
          {session && (
            <button
              type="button"
              aria-label={agentLabel}
              className="relative mt-2.5 flex min-w-0 cursor-pointer items-center text-start"
              onClick={() => open(true)}
            >
              <SessionStatus session={session} />
            </button>
          )}
        </>
      ) : (
        <>
          <div className="min-w-0 flex-1">
            <IssueRow
              entry={entry}
              selected={false}
              showScope={false}
              showTracker
              environmentLabel={projectLabel}
              onSelect={() => open(false)}
            />
          </div>
          {session && (
            <div className="hidden min-w-0 @lg/implementation:flex">
              <SessionStatus session={session} />
            </div>
          )}
          <ReviewActionButton
            label={agentLabel}
            disabled={!session && !canOperate}
            onClick={() => open(true)}
          >
            {session ? <PanelRightOpenIcon /> : <PlayIcon className="text-primary" />}
          </ReviewActionButton>
          {menu}
        </>
      )}
    </li>
  );
}

type Overview = {
  board: boolean;
  jira: {
    value: string;
    options: readonly { value: string; label: string }[];
    select: (value: string) => void;
    rows: readonly Row[];
    columns: readonly JiraBoardColumn[] | undefined;
    loading: boolean;
  };
  rows: readonly Row[];
  saved: readonly Row[];
  projectName: (ticket: Ticket) => string;
  open: (row: Ticket, showAgent: boolean) => void;
  run: (entry: ImplementationEntry, stage: OpenSpecStage) => void;
};

export type TicketBoardProps = Pick<Overview, "rows" | "open" | "run"> & {
  current: Row;
  canStart: boolean;
};

export function ImplementationTickets(props: Overview | TicketBoardProps) {
  const gt = useGT();
  const labels = useStageLabels();
  const { rows, open, run } = props;
  const detail = "current" in props ? props : undefined;
  const board = "board" in props ? props.board : true;
  const saved = "saved" in props ? props.saved : [];
  const jira = "jira" in props ? props.jira : undefined;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [dragged, setDragged] = useState<DraggedTicket | null>(null);
  const [over, setOver] = useState<OpenSpecStage | JiraBoardColumn | null>(null);
  const [transition, setTransition] = useState<{
    entry: ImplementationEntry;
    column: JiraBoardColumn;
  } | null>(null);
  const [choice, setChoice] = useState<{ row: Row; stage: OpenSpecStage } | null>(null);
  const all = [...rows, ...saved];
  function drag(ticket: DraggedTicket | null) {
    setDragged(ticket);
    setOver(null);
  }
  function move(row: Row, stage: OpenSpecStage) {
    if (row.session?.stage === stage || !canMoveOpenSpecTicket(row.session?.status)) return;
    if (!row.session && row.projects.length > 1) setChoice({ row, stage });
    else run(row.entry, stage);
  }
  function item(row: Row, onJiraBoard = false) {
    return (
      <TicketItem
        key={implementationKey(row.entry)}
        row={row}
        board={board}
        jira={onJiraBoard}
        selected={
          detail && implementationKey(detail.current.entry) === implementationKey(row.entry)
        }
        projectLabel={"projectName" in props ? props.projectName(row) : row.entry.scope}
        drag={drag}
        open={(show) => open(row, show)}
        run={(stage) => move(row, stage)}
      />
    );
  }
  function dropTarget(destination: OpenSpecStage | JiraBoardColumn) {
    if (!dragged) return;
    const { row, canTransition, canRun } = dragged;
    if (
      typeof destination !== "string"
        ? !canTransition ||
          !destination.statuses.length ||
          jiraColumnContains(destination, row.entry.state)
        : !canRun || destination === row.session?.stage
    )
      return;
    function accept(event: DragEvent) {
      if (!event.dataTransfer.types.includes(ticketDrag)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setOver(destination);
    }
    return {
      onDragEnter: accept,
      onDragOver: accept,
      onDragLeave: (event: DragEvent) => {
        if (
          !event.currentTarget.contains(event.relatedTarget as Node | null) &&
          over === destination
        )
          setOver(null);
      },
      onDrop: (event: DragEvent) => {
        if (event.dataTransfer.getData(ticketDrag) !== implementationKey(row.entry)) return;
        event.preventDefault();
        drag(null);
        if (typeof destination === "string") move(row, destination);
        else setTransition({ entry: row.entry, column: destination });
      },
    };
  }

  function statusGroups(scope: "list" | "saved", items: readonly Row[]) {
    const groups = Arr.groupBy(items, ({ entry }) => entry.state.name.toLowerCase());
    return Object.entries(groups)
      .sort(([a], [b]) => Number(a === "backlog") - Number(b === "backlog"))
      .map(([status, tickets]) => {
        const id = scope + ":" + status;
        const name = tickets[0].entry.state.name;
        return (
          <section key={id} aria-label={name} className="mb-4">
            <h2>
              <button
                type="button"
                className="flex w-full cursor-pointer items-center gap-2 py-2 text-start text-xs font-medium text-muted-foreground hover:text-foreground"
                aria-expanded={!collapsed[id]}
                onClick={() => setCollapsed({ ...collapsed, [id]: !collapsed[id] })}
              >
                <ChevronDownIcon className={cn("size-3 shrink-0", collapsed[id] && "-rotate-90")} />
                <JiraIcon className="size-3.5 shrink-0" />
                <bdi className="truncate">{name}</bdi>
                <span className="tabular-nums">{tickets.length}</span>
              </button>
            </h2>
            {!collapsed[id] && (
              <ul className="divide-y divide-border/60">{tickets.map((row) => item(row))}</ul>
            )}
          </section>
        );
      });
  }
  const lanes = Arr.groupBy(all, (row) => row.session?.stage ?? "unstarted");
  const options = [...(jira?.options ?? []), { value: "", label: gt`By status` }];
  const jiraLanes =
    !board || !jira
      ? []
      : jira.columns
        ? jira.columns.map((column) => ({
            column,
            lane: jira.rows.filter((row) => jiraColumnContains(column, row.entry.state)),
          }))
        : Object.values(Arr.groupBy(rows, ({ entry }) => entry.state.name.toLowerCase())).map(
            (lane) => ({
              column: { name: lane[0].entry.state.name, statuses: [] },
              lane,
            }),
          );
  return (
    <>
      {board ? (
        <>
          <div
            className={cn(
              "grid items-stretch",
              detail
                ? "min-w-[550px] grid-cols-5 gap-2 p-1"
                : "mb-4 grid-cols-2 gap-3 @lg/implementation:grid-cols-3 @4xl/implementation:grid-cols-5",
            )}
          >
            {openSpecStages.map((stage) => {
              const Icon = stageIcons[stage];
              const lane = lanes[stage] ?? [];
              const canMove =
                detail &&
                detail.canStart &&
                stageReady(detail.current) &&
                stage !== detail.current.session?.stage;
              const heading = (
                <>
                  <Icon className={cn("size-4 shrink-0", stageColors[stage])} />
                  <span className="truncate">{labels[stage]}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{lane.length}</span>
                </>
              );
              const moveLabel =
                detail &&
                gt`Move ${{ ticket: detail.current.entry.displayKey }} to ${{ stage: labels[stage] }} and run`;
              return (
                <section
                  key={stage}
                  aria-label={labels[stage]}
                  data-implementation-stage={stage}
                  className={cn(
                    "relative min-h-28 min-w-0 rounded-xl",
                    over === stage && "bg-primary/5 ring-2 ring-primary",
                  )}
                  {...dropTarget(stage)}
                >
                  {detail ? (
                    <button
                      type="button"
                      className={cn(
                        "mb-1.5 flex h-6 w-full min-w-0 items-center gap-1.5 rounded-md text-xs font-medium enabled:cursor-pointer enabled:hover:bg-accent enabled:hover:text-primary",
                        !lane.length && "after:absolute after:inset-0",
                      )}
                      aria-label={moveLabel}
                      disabled={!canMove}
                      onClick={() => move(detail.current, stage)}
                    >
                      {heading}
                    </button>
                  ) : (
                    <div className="mb-2 flex h-6 items-center justify-between">
                      <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
                        {heading}
                      </h2>
                      {stage === "review" && <IntegrationReviewSettings />}
                    </div>
                  )}
                  {lane.length ? (
                    <ul className="space-y-2">{lane.map((row) => item(row))}</ul>
                  ) : detail ? (
                    <div className="grid h-20 place-items-center rounded-lg border border-dashed text-muted-foreground/60">
                      {canMove && <PlayIcon className="size-3.5" />}
                    </div>
                  ) : (
                    <div className="grid min-h-20 place-items-center rounded-lg border border-dashed p-2 text-center text-xs text-muted-foreground">{gt`Drop to run`}</div>
                  )}
                </section>
              );
            })}
          </div>
          {jira && (
            <section aria-label={gt`My Jira tickets`} className="mt-6 border-t pt-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h2 className="me-auto flex items-center gap-2 text-sm font-medium">
                  <JiraIcon className="size-4" />
                  {gt`My Jira tickets`}
                </h2>
                {jira.options.length ? (
                  <Select
                    items={options}
                    value={jira.value}
                    onValueChange={(value) => {
                      if (value !== null) jira.select(value);
                    }}
                  >
                    <SelectTrigger
                      size="compact"
                      aria-label={gt`Jira board`}
                      className="w-auto min-w-0 max-w-full"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup align="end">
                      {options.map(({ value, label }) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                ) : (
                  <span className="text-xs text-muted-foreground">{gt`By status`}</span>
                )}
              </div>
              {jira.loading ? (
                <div
                  role="status"
                  className="flex items-center gap-2 text-sm text-muted-foreground"
                >
                  <Spinner />
                  {gt`Loading tickets`}
                </div>
              ) : (
                <div
                  data-jira-lanes=""
                  className="grid auto-cols-[minmax(14rem,1fr)] grid-flow-col gap-3 overflow-x-auto overscroll-x-contain p-1 pb-4"
                >
                  {jiraLanes.map(({ column, lane }) => {
                    return (
                      <section
                        key={JSON.stringify(column)}
                        aria-label={column.name}
                        data-jira-column={column.name}
                        className={cn(
                          "min-h-32 min-w-0 rounded-xl",
                          over === column && "bg-primary/5 ring-2 ring-primary",
                        )}
                        {...dropTarget(column)}
                      >
                        <h3 className="mb-2 flex h-6 items-center gap-2 text-sm font-medium">
                          <bdi className="truncate">{column.name}</bdi>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {lane.length}
                          </span>
                        </h3>
                        {lane.length ? (
                          <ul className="space-y-2">{lane.map((row) => item(row, true))}</ul>
                        ) : (
                          <div className="min-h-24 rounded-lg border border-dashed" />
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </>
      ) : (
        <>
          {statusGroups("list", rows)}
          {saved.length > 0 && (
            <section className="border-t pt-3">
              <h2 className="text-sm font-medium">{gt`Saved sessions`}</h2>
              {statusGroups("saved", saved)}
            </section>
          )}
        </>
      )}
      {transition && <JiraMoveDialog {...transition} close={() => setTransition(null)} />}
      {choice && (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!value) setChoice(null);
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>{gt`Project for OpenSpec`}</DialogTitle>
              <DialogDescription>{gt`Select a project to start ${{ stage: labels[choice.stage] }} for ${{ ticket: choice.row.entry.displayKey }}.`}</DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col gap-1">
                {choice.row.projects.map((project) => (
                  <Button
                    key={project.projectId}
                    variant="ghost"
                    onClick={() => {
                      setChoice(null);
                      run({ ...choice.row.entry, ...project }, choice.stage);
                    }}
                  >
                    {project.projectTitle}
                  </Button>
                ))}
              </div>
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
}
