import {
  canMoveOpenSpecTicket,
  implementationKey,
  openSpecStages,
  type OpenSpecStage,
} from "@t3tools/client-runtime/implementation";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { groupBy } from "effect/Array";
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
  InboxIcon,
  MessageSquareTextIcon,
  PanelRightOpenIcon,
  PlayIcon,
} from "lucide-react";
import { useState, type DragEvent } from "react";
import { cn } from "~/lib/utils";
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
import { Spinner } from "../ui/spinner";
import { IntegrationReviewSettings } from "./IntegrationReviewSettings";
import {
  useStageLabels,
  type ImplementationEntry,
  type ImplementationSession,
} from "./useImplementationSessions";

export type Ticket = {
  entry: ImplementationEntry;
  projects: readonly Pick<ImplementationEntry, "projectId" | "projectTitle">[];
};

type Row = Ticket & { session: ImplementationSession | undefined };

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

function TicketItem({
  row,
  board,
  open,
  run,
  drag,
}: {
  row: Row;
  board: boolean;
  open: (showAgent: boolean) => void;
  run: (stage: OpenSpecStage) => void;
  drag: (key: string | null) => void;
}) {
  const gt = useGT();
  const labels = useStageLabels();
  const { entry, session } = row;
  const canOperate = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  const movable =
    canOperate &&
    canMoveOpenSpecTicket(session?.status) &&
    (!session || session.sequence !== undefined);
  const card = board && !!session;
  const agentLabel = session
    ? gt`Open OpenSpec for ${{ ticket: entry.displayKey }}`
    : gt`Start OpenSpec Explore for ${{ ticket: entry.displayKey }}`;
  const moveLabel = gt`Move ${{ ticket: entry.displayKey }} and run`;
  const menu = (
    <Menu>
      <MenuTrigger
        render={<Button variant="ghost-muted" size="icon-xs" />}
        aria-label={moveLabel}
        disabled={!movable}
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
      draggable={board && movable}
      onDragStart={(event) => {
        if (!board || !movable) {
          event.preventDefault();
          return;
        }
        const key = implementationKey(entry);
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(ticketDrag, key);
        drag(key);
      }}
      onDragEnd={() => drag(null)}
      className={cn(
        "min-w-0",
        card
          ? "relative flex flex-col rounded-xl border border-border/60 bg-muted/45 px-3 py-2.5 hover:bg-muted/75"
          : "flex items-center gap-1 hover:bg-accent/50",
      )}
    >
      {card ? (
        <>
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <IssueStateGlyph state={entry.state} />
            <span className="truncate">{entry.displayKey}</span>
            <div className="relative z-1 ms-auto">{menu}</div>
          </div>
          <button
            type="button"
            onClick={() => open(false)}
            className="mt-1 mb-2.5 flex flex-1 cursor-pointer flex-col gap-3 text-start after:absolute after:inset-0 after:rounded-xl active:cursor-grabbing"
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
          <button
            type="button"
            aria-label={agentLabel}
            className="relative flex min-w-0 cursor-pointer items-center text-start"
            onClick={() => open(true)}
          >
            <SessionStatus session={session} />
          </button>
        </>
      ) : (
        <>
          <div className="min-w-0 flex-1">
            <IssueRow
              entry={entry}
              selected={false}
              showScope={false}
              showTracker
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

export function ImplementationTickets({
  board,
  rows,
  saved,
  projectName,
  open,
  run,
}: {
  board: boolean;
  rows: readonly Row[];
  saved: readonly Row[];
  projectName: (ticket: Ticket) => string;
  open: (row: Ticket, showAgent: boolean) => void;
  run: (entry: ImplementationEntry, stage: OpenSpecStage) => void;
}) {
  const gt = useGT();
  const labels = useStageLabels();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<OpenSpecStage | null>(null);
  const [choice, setChoice] = useState<{ row: Row; stage: OpenSpecStage } | null>(null);
  const all = [...rows, ...saved];
  const draggedRow = dragged ? all.find((r) => implementationKey(r.entry) === dragged) : undefined;
  function drag(key: string | null) {
    setDragged(key);
    setOver(null);
  }
  function move(row: Row, stage: OpenSpecStage) {
    if (row.session?.stage === stage || !canMoveOpenSpecTicket(row.session?.status)) return;
    if (!row.session && row.projects.length > 1) setChoice({ row, stage });
    else run(row.entry, stage);
  }
  function item(row: Row) {
    return (
      <TicketItem
        key={implementationKey(row.entry)}
        row={row}
        board={board}
        drag={drag}
        open={(show) => open(row, show)}
        run={(stage) => move(row, stage)}
      />
    );
  }
  function group(id: string, title: string, items: readonly Row[]) {
    if (!items.length) return null;
    return (
      <section key={id} className="mb-4">
        <h2>
          <button
            type="button"
            className="flex w-full cursor-pointer items-center gap-2 py-2 text-start text-xs font-medium text-muted-foreground hover:text-foreground"
            aria-expanded={!collapsed[id]}
            onClick={() => setCollapsed({ ...collapsed, [id]: !collapsed[id] })}
          >
            <ChevronDownIcon className={cn("size-3 shrink-0", collapsed[id] && "-rotate-90")} />
            {board ? <InboxIcon className="size-3.5" /> : <JiraIcon className="size-3.5" />}
            <span className="truncate">{title}</span>
            <span className="tabular-nums">{items.length}</span>
          </button>
        </h2>
        {!collapsed[id] && <ul className="divide-y divide-border/60">{items.map(item)}</ul>}
      </section>
    );
  }
  const lanes = groupBy(all, (row) => row.session?.stage ?? "unstarted");
  const list = board ? null : groupBy(rows, projectName);
  return (
    <>
      {board ? (
        <>
          <div className="mb-4 grid grid-cols-2 items-stretch gap-3 @lg/implementation:grid-cols-3 @4xl/implementation:grid-cols-5">
            {openSpecStages.map((stage) => {
              const Icon = stageIcons[stage];
              const lane = lanes[stage] ?? [];
              function accept(event: DragEvent) {
                if (
                  !draggedRow ||
                  stage === draggedRow.session?.stage ||
                  !event.dataTransfer.types.includes(ticketDrag)
                )
                  return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setOver(stage);
              }
              return (
                <section
                  key={stage}
                  aria-label={labels[stage]}
                  data-implementation-stage={stage}
                  className={cn(
                    "min-h-28 min-w-0 rounded-xl",
                    over === stage && "bg-primary/5 ring-2 ring-primary",
                  )}
                  onDragEnter={accept}
                  onDragOver={accept}
                  onDragLeave={(event) => {
                    if (
                      !event.currentTarget.contains(event.relatedTarget as Node | null) &&
                      over === stage
                    )
                      setOver(null);
                  }}
                  onDrop={(event) => {
                    if (!draggedRow || event.dataTransfer.getData(ticketDrag) !== dragged) return;
                    event.preventDefault();
                    drag(null);
                    move(draggedRow, stage);
                  }}
                >
                  <div className="mb-2 flex h-6 items-center justify-between">
                    <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
                      <Icon className={cn("size-4 shrink-0", stageColors[stage])} />
                      <span className="truncate">{labels[stage]}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {lane.length}
                      </span>
                    </h2>
                    {stage === "review" && <IntegrationReviewSettings />}
                  </div>
                  {lane.length ? (
                    <ul className="space-y-2">{lane.map(item)}</ul>
                  ) : (
                    <div className="grid min-h-20 place-items-center rounded-lg border border-dashed p-2 text-center text-xs text-muted-foreground">{gt`Drop to run`}</div>
                  )}
                </section>
              );
            })}
          </div>
          {group("unstarted", gt`Unstarted`, lanes.unstarted ?? [])}
        </>
      ) : (
        <>
          {Object.entries(list ?? {}).map(([title, items]) => group(title, title, items))}
          {group("saved", gt`Saved sessions`, saved)}
        </>
      )}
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
