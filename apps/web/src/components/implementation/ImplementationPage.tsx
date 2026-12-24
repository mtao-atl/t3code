import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { jiraPullRequestLink, type OpenSpecStage } from "@t3tools/client-runtime/implementation";
import {
  issueCursorsForHost,
  issueMoreFailureForHost,
  issueSearchQuery,
} from "@t3tools/client-runtime/issue-list";
import { issueTrackerDetailText } from "@t3tools/client-runtime/state/issue-trackers";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { IssueListInput, JiraBoardColumn } from "@t3tools/contracts/issue";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  CheckIcon,
  Columns3Icon,
  CompassIcon,
  CopyIcon,
  FileTextIcon,
  LayersIcon,
  ListIcon,
  PlayIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { isElectron } from "~/env";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { registerCommands } from "~/shortcuts/dispatcher";
import { useEnvironments } from "~/state/environments";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentScope } from "~/state/session";
import { AgentWorkspace, WorkspaceAgentChat } from "../AgentWorkspace";
import { JiraIcon } from "../Icons";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { ReviewActionButton } from "../codeReview/ReviewActionButton";
import { IssueDetailPanel } from "../issue/IssueDetailPanel";
import { issuePanelReference } from "../issue/useIssueIntentPrefetch";
import { useIssuePages } from "../issue/useIssuePages";
import { missionShortcutAllowed } from "../missionControlNavigation";
import { PullRequestListGhost } from "../pullRequest/PullRequestGhosts";
import { PullRequestSearchInput } from "../pullRequest/PullRequestListFilters";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { RefreshIcon } from "../ui/refresh-icon";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import {
  ImplementationTickets,
  SessionStatus,
  type Row,
  type Ticket,
} from "./ImplementationTickets";
import { IntegrationReviewSettings } from "./IntegrationReviewSettings";
import { JiraMoveDialog } from "./JiraMoveDialog";
import { OpenSpecPanel } from "./OpenSpecPanel";
import { OpenSpecProposal } from "./OpenSpecProposal";
import { TicketBoard } from "./TicketBoard";
import {
  implementationKey,
  useImplementationSessions,
  type ImplementationEntry,
  type ImplementationSession,
} from "./useImplementationSessions";

const JIRA_HOST = "atlassian.net";
const OPENSPEC = "OpenSpec";
const BoardPreference = Schema.NullOr(Schema.String);
type ProposalView = { file: string | null } | null;

function TicketDetail({
  entry,
  projects,
  session,
  showAgent,
  rows,
  board,
  reviewing,
  setReviewing,
  approve,
  switchTicket,
  run,
  back,
}: {
  projects: Ticket["projects"];
  entry: ImplementationEntry;
  session: ImplementationSession | undefined;
  showAgent: boolean;
  rows: readonly Row[];
  board: boolean;
  reviewing: ProposalView;
  setReviewing: (view: ProposalView) => void;
  approve: (entry: ImplementationEntry, name: string) => void;
  switchTicket: (ticket: Ticket) => void;
  run: (target: ImplementationEntry, stage?: OpenSpecStage) => void;
  back: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const openInApp = useClientSettings((settings) => settings.pullRequestLinksOpenInApp);
  const canStart = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  const [open, setOpen] = useState<boolean | "auto">((showAgent && !reviewing) || "auto");
  const [change, setChange] = useState<{
    entry: ImplementationEntry;
    column: JiraBoardColumn;
  } | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const choices = projects.map((p) => ({ value: p.projectId, label: p.projectTitle }));
  const chooseProject = !session && projects.length > 1;
  const project = chooseProject ? projects.find((p) => p.projectId === projectId) : entry;
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const current = {
    entry: project
      ? { ...entry, projectId: project.projectId, projectTitle: project.projectTitle }
      : entry,
    projects: [],
    session,
  };
  const selectedKey = implementationKey(current.entry);
  const returnToOverview = useStableCallback(() => (reviewing ? setReviewing(null) : back()));
  function reviewProposal() {
    setReviewing({ file: null });
    setOpen("auto");
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the open ticket owns Escape after dialogs, menus and editors handle it.
  useEffect(
    () =>
      registerCommands(
        {},
        {
          when: missionShortcutAllowed,
          onKeyDown(event) {
            if (
              event.key !== "Escape" ||
              event.defaultPrevented ||
              event.isComposing ||
              event.repeat ||
              event.metaKey ||
              event.altKey ||
              event.ctrlKey ||
              event.shiftKey
            )
              return false;
            event.preventDefault();
            event.stopPropagation();
            returnToOverview();
          },
        },
      ),
    [returnToOverview],
  );
  return (
    <>
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <Button
          variant="ghost"
          size="compact"
          className="[-webkit-app-region:no-drag]"
          onClick={back}
          aria-label={board ? gt`Back to boards` : gt`Back to tickets`}
        >
          <ArrowLeftIcon />
          <span className="@max-xl/implementation:hidden">
            {board ? gt`Back to boards` : gt`Tickets`}
          </span>
        </Button>
        <h1 className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
          <JiraIcon className="size-3.5 shrink-0 text-primary" />
          <span className="truncate">{entry.displayKey}</span>
          <ReviewActionButton
            size="icon-xs"
            label={gt`Copy issue key`}
            className="[-webkit-app-region:no-drag]"
            onClick={() => copyToClipboard(entry.displayKey)}
          >
            {isCopied ? <CheckIcon /> : <CopyIcon />}
          </ReviewActionButton>
        </h1>
        {(session || reviewing) && (
          <Button
            variant="ghost"
            size="compact"
            aria-label={reviewing ? gt`Ticket` : gt`Proposal`}
            className="[-webkit-app-region:no-drag]"
            onClick={() => (reviewing ? setReviewing(null) : reviewProposal())}
          >
            {reviewing ? <JiraIcon /> : <FileTextIcon />}
            <span className="@max-lg/implementation:hidden">
              {reviewing ? gt`Ticket` : gt`Proposal`}
            </span>
          </Button>
        )}
        {chooseProject && (
          <Select items={choices} value={projectId} onValueChange={setProjectId}>
            <SelectTrigger
              aria-label={gt`Project for OpenSpec`}
              size="compact"
              className="ms-auto w-auto min-w-0 max-w-2/5 [-webkit-app-region:no-drag]"
            >
              <SelectValue placeholder={gt`Select a project`} />
            </SelectTrigger>
            <SelectPopup align="end" className="max-w-[min(22rem,80vw)]">
              {choices.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        )}
        <div
          data-workspace-titlebar-controls
          className={cn(
            "[-webkit-app-region:no-drag]",
            !chooseProject && "ms-auto",
            session && open === true && "hidden",
            session && open === "auto" && "@min-[720px]/implementation:hidden",
          )}
        >
          <Button
            variant={session ? "ghost" : "default"}
            size="compact"
            disabled={!session && (!canStart || !project)}
            onClick={() => {
              setOpen(true);
              if (!session && project) run(current.entry);
            }}
          >
            {session ? <CompassIcon /> : <PlayIcon />}
            {session ? OPENSPEC : gt`Explore`}
          </Button>
        </div>
      </WorkspacePageHeader>
      <AgentWorkspace
        open={session ? open : false}
        onClose={() => setOpen(false)}
        title={OPENSPEC}
        toolbar={
          session && (
            <>
              <span className="truncate text-xs text-muted-foreground">{entry.projectTitle}</span>
              <SessionStatus session={session} />
              <IntegrationReviewSettings />
            </>
          )
        }
        renderPanel={() =>
          session && (
            <OpenSpecPanel entry={entry} session={session}>
              <WorkspaceAgentChat threadRef={session.threadRef} />
            </OpenSpecPanel>
          )
        }
      >
        {() => (
          <>
            <TicketBoard
              rows={rows}
              current={current}
              canStart={canStart && !!project}
              open={(row) => {
                setOpen(true);
                if (implementationKey(row.entry) !== selectedKey) switchTicket(row);
              }}
              run={(target, stage) => {
                setOpen(stage === "apply" ? "auto" : true);
                if (implementationKey(target) !== selectedKey)
                  switchTicket({ entry: target, projects: [] });
                run(target, stage);
              }}
            />
            {reviewing ? (
              <OpenSpecProposal
                entry={current.entry}
                session={session}
                selected={reviewing.file}
                selectFile={(file) => setReviewing({ file })}
                approve={
                  canStart && project
                    ? (name) => {
                        setOpen(true);
                        approve(current.entry, name);
                      }
                    : undefined
                }
              />
            ) : (
              <div
                className="mx-auto min-h-0 w-full max-w-4xl flex-1 py-3"
                onClickCapture={(event) => {
                  if (
                    !openInApp ||
                    event.button !== 0 ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey ||
                    event.defaultPrevented
                  )
                    return;
                  const href =
                    event.target instanceof Element ? event.target.closest("a")?.href : null;
                  const prUrl = href && jiraPullRequestLink(href)?.url;
                  if (!prUrl) return;
                  event.preventDefault();
                  event.stopPropagation();
                  void navigate({
                    to: "/code-review",
                    search: {
                      prUrl,
                      environmentId: entry.environmentId,
                      projectId: project?.projectId ?? entry.projectId,
                    },
                  });
                }}
              >
                <IssueDetailPanel
                  environmentId={entry.environmentId}
                  reference={issuePanelReference(entry)}
                  listEntry={entry}
                  tabbed
                  onRequestStateChange={(from, to) =>
                    setChange({
                      entry: { ...entry, state: from },
                      column: { name: to.name, statuses: [{ id: to.id }] },
                    })
                  }
                />
              </div>
            )}
          </>
        )}
      </AgentWorkspace>
      {change && <JiraMoveDialog {...change} close={() => setChange(null)} />}
    </>
  );
}

function projectKey({ entry }: Ticket) {
  return JSON.stringify([entry.environmentId, entry.projectId, entry.scope]);
}

export function ImplementationPage({
  implementationSession,
}: {
  implementationSession?: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { environments, isReady } = useEnvironments();
  const { sessionFor, savedEntries, start } = useImplementationSessions();
  const [selection, select] = useState<(Ticket & { showAgent: boolean }) | null>(null);
  const [reviewing, setReviewing] = useState<ProposalView>(null);
  const [archiving, setArchiving] = useState<ImplementationEntry | null>(null);
  const overviewScroll = useRef({ top: 0, left: 0 });
  const restoreOverview = useStableCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const jira = node.querySelector<HTMLElement>("[data-jira-lanes]");
    node.scrollTop = overviewScroll.current.top;
    if (jira) jira.scrollLeft = overviewScroll.current.left;
    return () => {
      overviewScroll.current = {
        top: node.scrollTop,
        left: node.querySelector<HTMLElement>("[data-jira-lanes]")?.scrollLeft ?? 0,
      };
    };
  });
  const [filter, setFilter] = useState<{ value: string; label: string } | null>(null);
  const [search, setSearch] = useState("");
  const [activity, setActivity] = useState<"running" | "waiting" | null>(null);
  const [board, setBoard] = useLocalStorage("t3code:implementation-board:v1", true, Schema.Boolean);
  const [preferredBoard, setPreferredBoard] = useLocalStorage(
    "t3code:implementation-jira-board:v1",
    null,
    BoardPreference,
  );
  const query = useDebouncedValue(issueSearchQuery(search), 300);
  const input: IssueListInput = {
    state: "open",
    involvement: "assigned",
    host: JIRA_HOST,
    limit: 50,
    ...(query ? { query } : {}),
  };
  const capable = environments.filter(
    (e) => e.serverConfig?.environment.capabilities.issues === true,
  );
  const assignedPages = useIssuePages(
    capable.map(({ environmentId }) => ({
      environmentId,
      input: board ? { ...input, includeJiraBoards: true } : input,
    })),
  );
  const { held, list } = assignedPages;
  const pages = [...held];
  const entries: Ticket[] = pages.flatMap(([environmentId, page]) =>
    page.entries
      .filter((entry) => entry.tracker === "jira" && entry.state.category === "open")
      .map((entry) => {
        const scope = page.answer.scopes?.find(
          (s) =>
            s.projectId === entry.projectId &&
            s.scope === entry.scope &&
            s.tracker === entry.tracker &&
            s.host === entry.host,
        );
        return {
          entry: { ...entry, environmentId },
          projects: [
            { projectId: entry.projectId, projectTitle: entry.projectTitle },
            ...(scope?.additionalProjects ?? []),
          ],
        };
      }),
  );
  // The tracker lists each Jira scope once. Keep its row stable when a different
  // linked project owns the agent, and reopen that project's session on return.
  function target({ entry, projects }: Ticket) {
    if (projects.length <= 1) return entry;
    for (const project of projects) {
      const candidate = { ...entry, ...project };
      if (sessionFor(candidate)) return candidate;
    }
    return entry;
  }
  const byKey = new Map(entries.map((ticket) => [implementationKey(ticket.entry), ticket]));
  const targets = new Map(entries.map((ticket) => [ticket, target(ticket)]));
  const assigned = new Set(Array.from(targets.values(), implementationKey));
  const linked = implementationSession
    ? savedEntries.find((e) => sessionFor(e)?.threadRef.threadId === implementationSession)
    : undefined;
  const opened = selection ?? (linked ? { entry: linked, projects: [] } : null);
  const selected = opened ? (byKey.get(implementationKey(opened.entry)) ?? opened) : null;
  const active = selected ? (targets.get(selected) ?? target(selected)) : null;
  const environmentLabels = new Map(capable.map((e) => [e.environmentId, e.label]));
  const saved = savedEntries
    .filter(
      (entry) =>
        !assigned.has(implementationKey(entry)) &&
        environmentLabels.has(entry.environmentId) &&
        (!query ||
          [entry.title, entry.displayKey].join(" ").toLowerCase().includes(query.toLowerCase())),
    )
    .map((entry) => ({ entry, projects: [] }));
  const projectOptions = new Map<string, string>();
  for (const ticket of [...entries, ...saved]) {
    const { entry, projects } = ticket;
    const label =
      projects.length > 1 || entry.scope === entry.projectTitle
        ? entry.scope
        : entry.scope + " · " + entry.projectTitle;
    projectOptions.set(
      projectKey(ticket),
      capable.length > 1 ? label + " · " + environmentLabels.get(entry.environmentId) : label,
    );
  }
  const boards = pages.flatMap(([environmentId, page]) =>
    (page.answer.scopes ?? []).flatMap(
      ({ tracker, scope, projectId, jiraBoards, additionalProjects }) => {
        if (!board || tracker !== "jira" || !jiraBoards?.length) return [];
        const project = JSON.stringify([environmentId, projectId, scope]);
        const label =
          capable.length > 1 ? scope + " · " + environmentLabels.get(environmentId) : scope;
        if (!projectOptions.has(project)) projectOptions.set(project, label);
        if (filter && filter.value !== project) return [];
        return jiraBoards.map(({ id, name }) => ({
          value: JSON.stringify([environmentId, projectId, scope, id]),
          label: label + " · " + name,
          environmentId,
          projectId,
          additionalProjects,
          scope,
          id,
        }));
      },
    ),
  );
  const selectedBoard =
    preferredBoard === ""
      ? undefined
      : (boards.find((b) => b.value === preferredBoard) ?? boards[0]);
  const boardPages = useIssuePages(
    selectedBoard
      ? [
          {
            environmentId: selectedBoard.environmentId,
            input: {
              ...input,
              state: "all",
              projectId: selectedBoard.projectId,
              jiraBoard: { id: selectedBoard.id, scope: selectedBoard.scope },
            },
          },
        ]
      : [],
  );
  const boardPage = selectedBoard && boardPages.held.get(selectedBoard.environmentId);
  const paging = selectedBoard ? boardPages : assignedPages;
  if (filter && !projectOptions.has(filter.value)) projectOptions.set(filter.value, filter.label);
  const options = [
    { value: "", label: gt`All projects` },
    ...[...projectOptions].map(([value, label]) => ({ value, label })),
  ];
  const matches = (ticket: Ticket) => !filter || projectKey(ticket) === filter.value;
  const tickets = entries.filter(matches);
  const otherSessions = saved.filter(matches);
  function row(ticket: Ticket) {
    const entry = targets.get(ticket) ?? target(ticket);
    return { entry, projects: ticket.projects, session: sessionFor(entry) };
  }
  const rows = tickets.map(row);
  const savedRows = otherSessions.map(row);
  const boardRows =
    selectedBoard && boardPage
      ? boardPage.entries.map((entry) =>
          row({
            entry: { ...entry, environmentId: selectedBoard.environmentId },
            projects: [
              { projectId: entry.projectId, projectTitle: entry.projectTitle },
              ...(selectedBoard.additionalProjects ?? []),
            ],
          }),
        )
      : [];
  const status = ({ session }: ReturnType<typeof row>) =>
    session?.status === "starting" ? "running" : session?.status;
  const visible = (item: ReturnType<typeof row>) => !activity || status(item) === activity;
  function activityButton(value: "running" | "waiting", label: string) {
    const count = [...rows, ...savedRows].filter((item) => status(item) === value).length;
    if (!count && activity !== value) return null;
    return (
      <Button
        size="compact"
        variant={activity === value ? "secondary" : "ghost-muted"}
        aria-pressed={activity === value}
        onClick={() => setActivity(activity === value ? null : value)}
      >
        <span
          className={cn(
            "size-1.5 rounded-full",
            value === "running" ? "bg-primary" : "bg-warning-foreground",
          )}
        />
        <span className="tabular-nums">{count}</span>
        {label}
      </Button>
    );
  }
  const configured = pages.some(([, page]) =>
    page.answer.trackers.some((t) => t.tracker === "jira" && t.configured),
  );
  const loading = !isReady || list.isPending || boardPages.list.isPending;
  const failures = new Set(
    [
      list.error,
      boardPages.list.error,
      ...[...pages, ...boardPages.held].flatMap(([, page]) => [
        ...page.errors.map((error) => error.projectTitle + " · " + error.message),
        issueMoreFailureForHost(page, JIRA_HOST),
        ...page.answer.trackers
          .filter((t) => t.tracker === "jira" && !t.configured && t.detail)
          .map((t) => issueTrackerDetailText(t.detail!, m)),
      ]),
    ].filter(Boolean),
  );
  function move(entry: ImplementationEntry, stage?: OpenSpecStage) {
    if (stage === "archive") {
      setArchiving(entry);
    } else if (stage === "apply") {
      if (!active || implementationKey(active) !== implementationKey(entry))
        select({ entry, projects: [], showAgent: true });
      setReviewing({ file: null });
    } else {
      void run(entry, stage);
    }
  }
  async function run(entry: ImplementationEntry, stage?: OpenSpecStage, change?: string) {
    if (!stage && sessionFor(entry)) return;
    const result = await settlePromise(() => start(entry, stage, change));
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not start OpenSpec`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
      });
    }
  }
  return (
    <SidebarInset
      {...workspaceAreaProps("implementation", 1)}
      className="@container/implementation h-dvh min-h-0 overflow-hidden"
    >
      {selected && active ? (
        <TicketDetail
          key={implementationKey(selected.entry)}
          entry={active}
          projects={selected.projects}
          session={sessionFor(active)}
          board={board}
          reviewing={reviewing}
          setReviewing={setReviewing}
          approve={(entry, name) => {
            setReviewing(null);
            void run(entry, "apply", name);
          }}
          rows={[...rows, ...savedRows].filter((row) => row.session && visible(row))}
          showAgent={!!linked || !!selection?.showAgent}
          switchTicket={(ticket) => {
            setReviewing(null);
            select({ ...ticket, showAgent: true });
            if (implementationSession) void navigate({ to: "/implementation", replace: true });
          }}
          run={move}
          back={() => {
            setReviewing(null);
            select(null);
            if (implementationSession) void navigate({ to: "/implementation", replace: true });
          }}
        />
      ) : (
        <>
          <WorkspacePageHeader electron={isElectron} className="border-b">
            <h1 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
              <LayersIcon className="size-4 shrink-0" />
              <span className="truncate">{gt`Implementation`}</span>
            </h1>
            <div
              data-workspace-titlebar-controls
              className="ms-auto flex items-center gap-2 [-webkit-app-region:no-drag]"
            >
              {!board && <IntegrationReviewSettings />}
              <ToggleGroup
                variant="segmented"
                aria-label={gt`Ticket view`}
                value={[board ? "board" : "list"]}
                onValueChange={(next) => {
                  if (next[0]) setBoard(next[0] === "board");
                }}
              >
                <Toggle value="board" aria-label={gt`Board`}>
                  <Columns3Icon />
                  <span className="@max-md/implementation:hidden">{gt`Board`}</span>
                </Toggle>
                <Toggle value="list" aria-label={gt`List`}>
                  <ListIcon />
                  <span className="@max-md/implementation:hidden">{gt`List`}</span>
                </Toggle>
              </ToggleGroup>
              <ReviewActionButton
                label={gt`Refresh tickets`}
                disabled={loading}
                onClick={() => {
                  list.refresh();
                  boardPages.list.refresh();
                }}
              >
                <RefreshIcon size="sm" refreshing={loading} />
              </ReviewActionButton>
            </div>
          </WorkspacePageHeader>
          <div
            ref={restoreOverview}
            className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 @lg/implementation:px-5"
          >
            <div className={cn("mx-auto", board ? "max-w-[1540px]" : "max-w-6xl")}>
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <div className="me-auto hidden items-center gap-2 text-xs text-muted-foreground @lg/implementation:flex">
                  {board ? <LayersIcon className="size-4" /> : <JiraIcon className="size-4" />}
                  <h2>{board ? OPENSPEC : gt`My Jira tickets`}</h2>
                  <span className="tabular-nums">
                    {board
                      ? rows.filter((r) => r.session).length + savedRows.length
                      : tickets.length + otherSessions.length}
                  </span>
                </div>
                {activityButton("running", gt`Working`)}
                {activityButton("waiting", gt`Needs input`)}
                <div className="min-w-32 flex-1 @lg/implementation:max-w-64">
                  <PullRequestSearchInput
                    value={search}
                    onChange={setSearch}
                    label={gt`Search tickets`}
                    placeholder={gt`Search tickets…`}
                    onSubmit={setSearch}
                  />
                </div>
                <Select
                  items={options}
                  value={filter?.value ?? ""}
                  onValueChange={(value) =>
                    setFilter(
                      value ? (options.find((option) => option.value === value) ?? null) : null,
                    )
                  }
                >
                  <SelectTrigger
                    size="compact"
                    aria-label={gt`Filter by project`}
                    className="w-auto min-w-0 max-w-2/5"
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
              </div>
              {[...failures].map((message) => (
                <p key={message} role="alert" className="mb-2 text-xs text-destructive-foreground">
                  {message}
                </p>
              ))}
              {loading && !held.size ? (
                <PullRequestListGhost ariaLabel={gt`Loading tickets`} />
              ) : !configured && !list.error ? (
                <div className="flex flex-col items-center gap-3 py-8 text-center text-sm text-muted-foreground">
                  {gt`Connect Jira and link a project to see your assigned tickets.`}
                  <Button
                    variant="outline"
                    size="sm"
                    render={<Link to="/settings/source-control" hash="issue-trackers" />}
                  >{gt`Issue trackers`}</Button>
                </div>
              ) : !tickets.length && !otherSessions.length && !boards.length && !failures.size ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {query || filter
                    ? gt`Nothing matches that.`
                    : gt`No open Jira tickets are assigned to you.`}
                </p>
              ) : null}
              {(tickets.length > 0 || otherSessions.length > 0 || boards.length > 0) && (
                <ImplementationTickets
                  board={board}
                  jira={{
                    options: boards,
                    value: selectedBoard?.value ?? "",
                    select: setPreferredBoard,
                    rows: boardRows.filter(visible),
                    columns: boardPage?.answer.jiraColumns,
                    loading: boardPages.list.isPending && !boardPage,
                  }}
                  rows={rows.filter(visible)}
                  saved={savedRows.filter(visible)}
                  projectName={(ticket) =>
                    projectOptions.get(projectKey(ticket)) ?? ticket.entry.scope
                  }
                  open={(ticket, showAgent) => {
                    select({ ...ticket, showAgent });
                    if (showAgent && ticket.projects.length === 1) void run(ticket.entry);
                  }}
                  run={move}
                />
              )}
              {[...paging.held].map(
                ([environmentId, page]) =>
                  Object.keys(issueCursorsForHost(page.nextCursors, JIRA_HOST)).length > 0 && (
                    <Button
                      key={environmentId}
                      size="sm"
                      variant="ghost-muted"
                      disabled={!!paging.loadingMore || !!page.rereading}
                      onClick={() => void paging.loadMore(environmentId, JIRA_HOST)}
                    >
                      {paging.loadingMore === environmentId + " " + JIRA_HOST
                        ? gt`Loading…`
                        : gt`Load more`}
                      {capable.length > 1 && environmentLabels.get(environmentId)}
                    </Button>
                  ),
              )}
            </div>
          </div>
        </>
      )}
      {archiving && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setArchiving(null);
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>{gt`Archive ${{ ticket: archiving.displayKey }} locally?`}</DialogTitle>
              <DialogDescription>{gt`Your approval allows archiving even if checks failed or were blocked. Jira will stay unchanged.`}</DialogDescription>
            </DialogHeader>
            <DialogFooter variant="bare">
              <Button variant="outline" onClick={() => setArchiving(null)}>{gt`Cancel`}</Button>
              <Button
                onClick={() => {
                  setArchiving(null);
                  void run(archiving, "archive");
                }}
              >{gt`Approve and archive`}</Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
    </SidebarInset>
  );
}
