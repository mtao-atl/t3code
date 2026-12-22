import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { jiraPullRequestLink } from "@t3tools/client-runtime/implementation";
import {
  issueCursorsForHost,
  issueMoreFailureForHost,
  issueSearchQuery,
} from "@t3tools/client-runtime/issue-list";
import { issueTrackerDetailText } from "@t3tools/client-runtime/state/issue-trackers";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type IssueListInput } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { groupBy } from "effect/Array";
import { useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  CompassIcon,
  CopyIcon,
  LayersIcon,
  PanelRightOpenIcon,
  PlayIcon,
} from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useEnvironments } from "~/state/environments";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentScope } from "~/state/session";
import { AgentWorkspace, WorkspaceAgentChat } from "../AgentWorkspace";
import { JiraIcon } from "../Icons";
import { RelativeTime } from "../RelativeTime";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { ReviewActionButton } from "../codeReview/ReviewActionButton";
import { IssueDetailPanel } from "../issue/IssueDetailPanel";
import { issuePanelReference } from "../issue/useIssueIntentPrefetch";
import { useIssuePages } from "../issue/useIssuePages";
import { PullRequestListGhost } from "../pullRequest/PullRequestGhosts";
import { PullRequestSearchInput } from "../pullRequest/PullRequestListFilters";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { OpenSpecPanel } from "./OpenSpecPanel";
import {
  implementationKey,
  useImplementationSessions,
  type ImplementationEntry,
  type ImplementationSession,
} from "./useImplementationSessions";

const JIRA_HOST = "atlassian.net";
const OPENSPEC = "OpenSpec";
type Ticket = {
  entry: ImplementationEntry;
  projects: readonly Pick<ImplementationEntry, "projectId" | "projectTitle">[];
};

function SessionStatus({ session }: { session: ImplementationSession }) {
  const { status } = session;
  return (
    <span
      role="status"
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 text-xs",
        status === "failed"
          ? "text-destructive-foreground"
          : status === "waiting"
            ? "text-warning-foreground"
            : status === "finished"
              ? "text-success-foreground"
              : status === "stopped"
                ? "text-muted-foreground"
                : "text-primary",
      )}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-current" />
      <span className="truncate">{session.label}</span>
    </span>
  );
}

function TicketRow({
  entry,
  session,
  open,
  explore,
}: {
  entry: ImplementationEntry;
  session: ImplementationSession | undefined;
  open: () => void;
  explore: () => void;
}) {
  const gt = useGT();
  const canStart = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  return (
    <li className="flex items-center gap-2 px-2 hover:bg-accent/60 [content-visibility:auto] [contain-intrinsic-block-size:64px]">
      <button
        type="button"
        className="min-w-0 flex-1 cursor-pointer py-2.5 text-start"
        onClick={open}
      >
        <span className="block truncate text-sm font-medium" dir="auto">
          {entry.title}
        </span>
        <span className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
          <span className="shrink-0 font-medium">{entry.displayKey}</span>
          {entry.priority && <span className="truncate">{entry.priority}</span>}
          <span className="truncate">{entry.state.name}</span>
          <span className="shrink-0 @max-md/implementation:hidden">
            <RelativeTime timestamp={entry.updatedAt} />
          </span>
        </span>
      </button>
      {session && <SessionStatus session={session} />}
      <ReviewActionButton
        label={
          session
            ? gt`Open OpenSpec for ${{ ticket: entry.displayKey }}`
            : gt`Start OpenSpec Explore for ${{ ticket: entry.displayKey }}`
        }
        disabled={!session && !canStart}
        onClick={explore}
      >
        {session ? <PanelRightOpenIcon /> : <PlayIcon className="text-primary" />}
      </ReviewActionButton>
    </li>
  );
}

function TicketDetail({
  entry,
  projects,
  session,
  showAgent,
  explore,
  back,
}: {
  projects: Ticket["projects"];
  entry: ImplementationEntry;
  session: ImplementationSession | undefined;
  showAgent: boolean;
  explore: (target: ImplementationEntry) => void;
  back: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const openInApp = useClientSettings((settings) => settings.pullRequestLinksOpenInApp);
  const canStart = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  const [open, setOpen] = useState<boolean | "auto">(showAgent || "auto");
  const [projectId, setProjectId] = useState<string | null>(null);
  const choices = projects.map((p) => ({ value: p.projectId, label: p.projectTitle }));
  const chooseProject = !session && projects.length > 1;
  const project = chooseProject ? projects.find((p) => p.projectId === projectId) : entry;
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <>
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <Button
          variant="ghost"
          size="compact"
          className="[-webkit-app-region:no-drag]"
          onClick={back}
          aria-label={gt`Back to tickets`}
        >
          <ArrowLeftIcon />
          <span className="@max-sm/implementation:hidden">{gt`Tickets`}</span>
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
              if (!session && project) explore({ ...entry, ...project });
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
              const href = event.target instanceof Element ? event.target.closest("a")?.href : null;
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
            />
          </div>
        )}
      </AgentWorkspace>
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
  const [filter, setFilter] = useState<{ value: string; label: string } | null>(null);
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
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
  const { held, list, loadingMore, loadMore } = useIssuePages(
    capable.map(({ environmentId }) => ({ environmentId, input })),
  );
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
  const opened = linked ? { entry: linked, projects: [] } : selection;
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
  if (filter && !projectOptions.has(filter.value)) projectOptions.set(filter.value, filter.label);
  const options = [
    { value: "", label: gt`All projects` },
    ...[...projectOptions].map(([value, label]) => ({ value, label })),
  ];
  const matches = (ticket: Ticket) => !filter || projectKey(ticket) === filter.value;
  const tickets = entries.filter(matches);
  const groups = groupBy(tickets, projectKey);
  const otherSessions = saved.filter(matches);
  const configured = pages.some(([, page]) =>
    page.answer.trackers.some((t) => t.tracker === "jira" && t.configured),
  );
  const loading = !isReady || list.isPending;
  const failures = new Set(
    [
      list.error,
      ...pages.flatMap(([, page]) => [
        ...page.errors.map((error) => error.projectTitle + " · " + error.message),
        issueMoreFailureForHost(page, JIRA_HOST),
        ...page.answer.trackers
          .filter((t) => t.tracker === "jira" && !t.configured && t.detail)
          .map((t) => issueTrackerDetailText(t.detail!, m)),
      ]),
    ].filter(Boolean),
  );
  async function explore(entry: ImplementationEntry) {
    if (sessionFor(entry)) return;
    const result = await settlePromise(() => start(entry));
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not start OpenSpec`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
      });
    }
  }
  function group(id: string, title: string, rows: readonly Ticket[]) {
    const expanded = !collapsed[id];
    return (
      <section key={id} className="mb-4">
        <h2>
          <button
            type="button"
            className="flex w-full cursor-pointer items-center gap-2 py-2 text-start text-xs font-medium text-muted-foreground hover:text-foreground"
            aria-expanded={expanded}
            onClick={() => setCollapsed({ ...collapsed, [id]: expanded })}
          >
            <ChevronDownIcon className={cn("size-3 shrink-0", !expanded && "-rotate-90")} />
            <JiraIcon className="size-3.5 shrink-0 text-primary" />
            <span className="truncate">{title}</span>
            <span className="tabular-nums">{rows.length}</span>
          </button>
        </h2>
        {expanded && (
          <ul className="divide-y divide-border/60">
            {rows.map((ticket) => {
              const entry = targets.get(ticket) ?? ticket.entry;
              return (
                <TicketRow
                  key={implementationKey(ticket.entry)}
                  entry={entry}
                  session={sessionFor(entry)}
                  open={() => select({ ...ticket, showAgent: false })}
                  explore={() => {
                    select({ ...ticket, showAgent: true });
                    if (ticket.projects.length === 1) void explore(entry);
                  }}
                />
              );
            })}
          </ul>
        )}
      </section>
    );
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
          showAgent={!!linked || !!selection?.showAgent}
          explore={(entry) => void explore(entry)}
          back={() => {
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
            <div data-workspace-titlebar-controls className="ms-auto [-webkit-app-region:no-drag]">
              <ReviewActionButton
                label={gt`Refresh tickets`}
                disabled={loading}
                onClick={list.refresh}
              >
                <RefreshIcon size="sm" refreshing={loading} />
              </ReviewActionButton>
            </div>
          </WorkspacePageHeader>
          <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-6 @lg/implementation:px-8">
            <div className="mx-auto max-w-5xl">
              <h2 className="mb-4 text-lg font-semibold">
                {gt`My Jira tickets`}{" "}
                <span className="text-sm font-normal tabular-nums text-muted-foreground">
                  {tickets.length}
                </span>
              </h2>
              <div className="mb-3 flex items-center gap-3 border-b pb-3">
                <PullRequestSearchInput
                  value={search}
                  onChange={setSearch}
                  label={gt`Search tickets`}
                  placeholder={gt`Search tickets…`}
                  onSubmit={setSearch}
                />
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
              ) : !tickets.length && !failures.size ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {query || filter
                    ? gt`Nothing matches that.`
                    : gt`No open Jira tickets are assigned to you.`}
                </p>
              ) : null}
              {Object.entries(groups).map(([id, rows]) => group(id, projectOptions.get(id)!, rows))}
              {pages.map(
                ([environmentId, page]) =>
                  Object.keys(issueCursorsForHost(page.nextCursors, JIRA_HOST)).length > 0 && (
                    <Button
                      key={environmentId}
                      size="sm"
                      variant="ghost-muted"
                      disabled={!!loadingMore || !!page.rereading}
                      onClick={() => void loadMore(environmentId, JIRA_HOST)}
                    >
                      {loadingMore === environmentId + " " + JIRA_HOST
                        ? gt`Loading…`
                        : gt`Load more`}
                      {capable.length > 1 && environmentLabels.get(environmentId)}
                    </Button>
                  ),
              )}
              {otherSessions.length > 0 && group("saved", gt`Saved sessions`, otherSessions)}
            </div>
          </div>
        </>
      )}
    </SidebarInset>
  );
}
