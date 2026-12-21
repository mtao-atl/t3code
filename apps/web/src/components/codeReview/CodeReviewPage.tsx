import { useAtom } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  rememberPullRequestHosts,
  resetPullRequestHosts,
  type MergedPullRequestList,
  type PullRequestHostRead,
} from "@t3tools/client-runtime/pull-request-list-merge";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, PullRequestListInput } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { groupBy } from "effect/Array";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { part, plural, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  BotIcon,
  CheckIcon,
  CircleAlertIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  HistoryIcon,
  ListChecksIcon,
  MessageSquareIcon,
  MinusIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  SquareIcon,
  Undo2Icon,
} from "lucide-react";
import { Activity, lazy, Suspense, useEffect, useState, type ReactNode } from "react";

import { isElectron } from "~/env";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { usePullRequestChecksRefresh } from "~/hooks/usePullRequestChecksRefresh";
import { observeIntersection } from "~/lib/observeIntersection";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { trackRequiredChunkLoad } from "~/lib/chunkReloadGuard";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { registerCommands } from "~/shortcuts/dispatcher";
import { getSourceControlPresentationForKind } from "~/sourceControlPresentation";
import { pullRequestEnvironment, usePullRequestHostList } from "~/state/pullRequests";
import { useAtomCommand } from "~/state/use-atom-command";
import { ComposerHandleContext } from "~/composerHandleContext";
import ChatView from "../ChatView";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { missionShortcutAllowed } from "../missionControlNavigation";
import { RelativeTime } from "../RelativeTime";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  loadPullRequestDetailPanel,
  preloadPullRequestDetailPanel,
} from "../chat/rightPanelSurfacePreload";
import { PullRequestChecksPopover } from "../pullRequest/PullRequestChecksPopover";
import { pullRequestChecksState } from "../pullRequest/pullRequestPresentation";
import { PullRequestDetailGhost } from "../pullRequest/PullRequestGhosts";
import {
  getPullRequestPageShortcutContext,
  pullRequestRefKey,
  pullRequestPanelReference,
} from "../pullRequest/usePullRequestDetail";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { usePullRequestScope } from "../pullRequest/usePullRequestListView";
import { Checkbox } from "../ui/checkbox";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon } from "../ui/input-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { ReviewActionButton } from "./ReviewActionButton";
import { ReviewAgentSettings, useReviewInstructions } from "./ReviewAgentSettings";
import { ReviewBatchActions } from "./ReviewBatchActions";
import { isReviewPosted, ReviewDrafts } from "./ReviewDrafts";
import { ReviewRepositoryFilter, ReviewRepositoryPin } from "./ReviewRepositoryFilter";
import { reviewKey, reviewTarget, type ReviewEntry, type ReviewRun } from "./reviewRun";
import { setReviewSettled, useReviewRuns, useReviewSessions } from "./useReviewRuns";

const PullRequestDetailPanel = lazy(() => trackRequiredChunkLoad(loadPullRequestDetailPanel));
const PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 500;
const search = { involvement: "reviewing", state: "open" } as const;
const reviewsOpenAtom = Atom.make(true).pipe(Atom.keepAlive);
const PinnedRepositories = Schema.Array(Schema.String);

function useReviewQueue(host: string) {
  const [reads, setReads] = useState<ReadonlyMap<EnvironmentId, PullRequestHostRead>>(
    () => new Map(),
  );
  const {
    environmentQueries,
    preferredEnvironmentQueries,
    queryEnvironmentIds,
    projects,
    projectsKnown,
    assignmentKey,
    expectedHosts,
  } = usePullRequestScope(search, reads);
  const invalidate = useAtomCommand(pullRequestEnvironment.invalidate, { reportFailure: false });
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState<{
    scope: string;
    entries: readonly ReviewEntry[];
    cursors: MergedPullRequestList["nextCursors"];
    grow: readonly string[];
    limit: number;
  } | null>(null);
  const scope = JSON.stringify([host, assignmentKey]);
  const previous = page?.scope === scope ? page : null;
  const limit = previous?.limit ?? PAGE_SIZE;
  const targets = (projectsKnown ? environmentQueries : []).flatMap(
    ({ environmentId, projectIds }) => {
      const cursors = previous?.cursors[environmentId];
      if (previous && !cursors && !previous.grow.includes(environmentId)) return [];
      return [
        {
          environmentId,
          input: {
            ...search,
            host,
            limit,
            ...(projectIds ? { projectIds } : {}),
            ...(cursors ? { cursors } : {}),
          } satisfies PullRequestListInput,
        },
      ];
    },
  );
  const query = usePullRequestHostList(targets);
  const observations = rememberPullRequestHosts(reads, query.observations);
  if (observations !== reads) setReads(observations);
  const data = query.data;
  const provider = host === "bitbucket.org" ? "bitbucket" : "github";
  const hosts = [
    ...new Set([
      "bitbucket.org",
      "github.com",
      ...expectedHosts.filter((p) => p.kind === "github").map((p) => p.host),
    ]),
  ];
  const rows = new Map(previous?.entries.map((entry) => [reviewKey(entry), entry]));
  for (const entry of data?.entries ?? []) {
    if (
      entry.viewerReviewRequested &&
      entry.state === "open" &&
      entry.host === host &&
      entry.provider === provider
    ) {
      rows.set(reviewKey(entry), entry);
    }
  }
  const entries = [...rows.values()];
  const errors = [
    query.error?.message,
    ...(data?.errors.map((err) => err.projectTitle + " · " + err.message) ?? []),
    ...(data?.providers.filter((p) => p.host === host && !p.configured).map((p) => p.detail) ?? []),
  ].filter(Boolean);
  const cursors = data?.nextCursors ?? {};
  const grow =
    data?.truncatedEnvironments.filter((env) => !cursors[env] && limit < MAX_PAGE_SIZE) ?? [];
  return {
    entries,
    byKey: rows,
    projects,
    hosts,
    errors,
    pending: !projectsKnown || refreshing || query.isPending,
    async refresh() {
      setRefreshing(true);
      await Promise.all(
        queryEnvironmentIds.map((environmentId) => invalidate({ environmentId, input: {} })),
      );
      setPage(null);
      setReads(resetPullRequestHosts);
      query.refresh(
        preferredEnvironmentQueries.map(({ environmentId, projectIds }) => ({
          environmentId,
          input: { ...search, host, limit: PAGE_SIZE, ...(projectIds ? { projectIds } : {}) },
        })),
      );
      setRefreshing(false);
    },
    more:
      Object.keys(cursors).length || grow.length
        ? () =>
            setPage({
              scope,
              entries,
              cursors,
              grow,
              limit: grow.length ? Math.min(limit + PAGE_SIZE, MAX_PAGE_SIZE) : limit,
            })
        : null,
  };
}

function ViewerDecision({ entry }: { entry: ReviewEntry }) {
  const gt = useGT();
  if (entry.viewerReviewDecision === "approved")
    return <span className="truncate text-xs text-success-foreground">· {gt`You approved`}</span>;
  if (entry.viewerReviewDecision === "changes-requested")
    return (
      <span className="truncate text-xs text-warning-foreground">
        · {gt`You requested changes`}
      </span>
    );
  return null;
}

function ReviewMeta({ entry, status }: { entry: ReviewEntry; status?: string | null }) {
  const { Icon } = getSourceControlPresentationForKind(entry.provider);
  return (
    <span className="flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
      {status === undefined && (
        <>
          <Icon className="size-3.5 shrink-0" />
          <span className="truncate">{entry.repository}</span>
        </>
      )}
      <span>#{entry.number}</span>
      {status !== undefined && <ViewerDecision entry={entry} />}
      {status && <span className="shrink-0 text-foreground/80">· {status}</span>}
      {entry.author && (
        <span className="max-w-40 truncate @max-lg/review:hidden">
          · {entry.author.name || entry.author.login}
        </span>
      )}
      <time className="shrink-0" dateTime={entry.updatedAt}>
        · <RelativeTime timestamp={entry.updatedAt} />
      </time>
    </span>
  );
}

function DraftButton({ count, onClick }: { count: number; onClick: () => void }) {
  const gt = useGT();
  return (
    <ReviewActionButton
      onClick={onClick}
      label={
        count === 0
          ? gt`Review notes`
          : gt`${plural({ count }, { one: part`${{ count }} draft`, other: part`${{ count }} drafts` })}`
      }
    >
      <MessageSquareIcon />
    </ReviewActionButton>
  );
}

// Delay the other pane's queries until its first visit, then keep its tab and unsaved edits.
function ReviewPane({ visible, children }: { visible: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(visible);
  if (!visited) {
    if (!visible) return null;
    setVisited(true);
  }
  return <Activity mode={visible ? "visible" : "hidden"}>{children}</Activity>;
}

function ReviewDetail({
  entry,
  run,
  showReview,
  back,
  start: launch,
  stop,
  refreshQueue,
}: {
  entry: ReviewEntry;
  run: ReviewRun | undefined;
  showReview: boolean;
  back: () => void;
  start: () => void;
  stop: (run: ReviewRun) => void;
  refreshQueue: () => void;
}) {
  const gt = useGT();
  const running = run?.status === "starting" || run?.status === "running";
  const [view, setView] = useState<"pr" | "review" | "agent">(showReview ? "review" : "pr");
  const viewingDrafts = view === "review" && !!run?.result;
  const viewingAgent = !!run && (view === "agent" || (view === "review" && !run.result));
  const viewingPr = !viewingDrafts && !viewingAgent;
  const target = reviewTarget(entry);
  function start() {
    setView("review");
    launch();
  }
  return (
    <>
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <Button
          size="compact"
          variant="ghost"
          className="[-webkit-app-region:no-drag]"
          onClick={back}
        >
          <ArrowLeftIcon />
          {gt`Code Review`}
        </Button>
        <ViewerDecision entry={entry} />
        <div
          data-workspace-titlebar-controls
          className="ms-auto flex min-w-0 items-center gap-2 [-webkit-app-region:no-drag]"
        >
          {run && (
            <>
              <span className="max-w-52 truncate text-xs text-muted-foreground @max-xl/review:hidden">
                {entry.repository} #{entry.number}
              </span>
              {!viewingDrafts && (
                <ReviewActionButton
                  label={gt`Open pull request`}
                  aria-pressed={viewingPr}
                  onClick={() => setView("pr")}
                >
                  <PullRequestGlyph.pullRequest />
                </ReviewActionButton>
              )}
              <ReviewActionButton
                label={gt`Open agent thread`}
                aria-pressed={viewingAgent}
                onClick={() => setView("agent")}
              >
                <BotIcon />
              </ReviewActionButton>
              {run.result && (
                <DraftButton count={run.result.findings.length} onClick={() => setView("review")} />
              )}
            </>
          )}
          <ReviewAgentSettings iconOnly />
          {run?.result ? null : running ? (
            <>
              <SharedTooltipTrigger
                label={gt`You can leave this page while the agent works.`}
                render={
                  <span
                    role="status"
                    className="flex items-center gap-1.5 text-xs text-muted-foreground"
                  />
                }
              >
                <Spinner size="sm" />
                <span className="@max-xl/review:sr-only">
                  {run.status === "starting" ? gt`Starting review…` : gt`Reviewing`}
                </span>
              </SharedTooltipTrigger>
              <ReviewActionButton label={gt`Stop`} onClick={() => stop(run)} disabled={!run.runId}>
                <SquareIcon />
              </ReviewActionButton>
            </>
          ) : (
            <ReviewActionButton
              label={gt`Run review`}
              onClick={start}
              tooltip={
                entry.provider === "bitbucket"
                  ? gt`The agent uses the review skill to check the Bitbucket diff and prepare editable comments.`
                  : gt`The agent checks the GitHub diff and prepares editable comments.`
              }
            >
              <PlayIcon className="text-primary" />
            </ReviewActionButton>
          )}
        </div>
      </WorkspacePageHeader>
      {run?.error && (
        <p
          role="alert"
          className="max-h-24 overflow-y-auto border-b px-4 py-2 text-sm wrap-anywhere text-destructive-foreground"
        >
          {run.error}
        </p>
      )}
      {run?.status === "stopped" && (
        <p
          role="status"
          className="border-b px-4 py-2 text-sm text-muted-foreground"
        >{gt`Review stopped`}</p>
      )}
      {viewingAgent && run && (
        <section
          data-side-chat-pane=""
          aria-label={gt`Review agent`}
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          {run.status === "starting" ? (
            <Spinner className="m-auto" />
          ) : (
            <BackgroundThreadContext value>
              <ComposerHandleContext value={null}>
                <ChatView
                  key={run.threadRef.threadId}
                  {...run.threadRef}
                  routeKind="server"
                  embedded="review"
                />
              </ComposerHandleContext>
            </BackgroundThreadContext>
          )}
        </section>
      )}
      <ReviewPane visible={viewingPr}>
        <div className="min-h-0 flex-1">
          <Suspense fallback={<PullRequestDetailGhost seed={entry} number={entry.number} />}>
            <PullRequestDetailPanel
              environmentId={entry.environmentId}
              reference={pullRequestPanelReference(entry)}
              listEntry={entry}
              getShortcutContext={getPullRequestPageShortcutContext}
              shortcutsEnabled={viewingPr}
              onActed={(_, phase = "done") => {
                if (phase === "done") refreshQueue();
              }}
            />
          </Suspense>
        </div>
      </ReviewPane>
      {run?.result && (
        <ReviewPane visible={viewingDrafts}>
          <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-6 @lg/review:px-8">
            <div className="mx-auto flex max-w-4xl flex-col gap-5">
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="compact"
                    variant="ghost"
                    onClick={() => setView("pr")}
                    onPointerEnter={preloadPullRequestDetailPanel}
                    onFocus={preloadPullRequestDetailPanel}
                  >
                    <ArrowLeftIcon />
                    {gt`Open pull request`}
                  </Button>
                  <ReviewMeta entry={entry} />
                  {target && (
                    <SharedTooltipTrigger
                      label={gt`Open in browser`}
                      render={
                        <a
                          href={target.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={gt`Open in browser`}
                          className="flex size-6 items-center justify-center text-muted-foreground hover:text-foreground"
                        >
                          <ExternalLinkIcon className="size-3.5" />
                        </a>
                      }
                    />
                  )}
                </div>
                <h2 className="text-xl font-semibold wrap-anywhere" dir="auto">
                  {entry.title}
                </h2>
              </div>
              <ReviewDrafts
                entry={entry}
                threadId={run.threadRef.threadId}
                review={run.result}
                onReviewAgain={start}
              />
            </div>
          </div>
        </ReviewPane>
      )}
    </>
  );
}

function ReviewBuilds({ entry }: { entry: ReviewEntry }) {
  const gt = useGT();
  const [visible, setVisible] = useState(false);
  const { environmentId } = entry;
  const reference = pullRequestPanelReference(entry);
  const supported =
    useServerConfigs().get(environmentId)?.environment.capabilities.pullRequestChecks === true;
  const query = useEnvironmentQuery(
    visible && supported
      ? pullRequestEnvironment.checks({ environmentId, input: reference })
      : null,
  );
  const checks = query.data?.checks;
  usePullRequestChecksRefresh({
    key: `workspace-pr-checks:${environmentId}:${pullRequestRefKey(reference)}`,
    refresh: () => {
      if (!query.isPending) query.refresh();
    },
    enabled: visible && supported && !(query.isSuccess && query.data === null),
    checks: checks ?? [],
  });
  const status = checks ? pullRequestChecksState(checks) : entry.checksState;
  return (
    <div
      className="flex min-h-6 items-center justify-center"
      ref={(node) => {
        if (!node) return;
        return observeIntersection(node, (change) => setVisible(change.isIntersecting));
      }}
    >
      {status ? (
        <PullRequestChecksPopover
          checksState={status}
          environmentId={environmentId}
          reference={reference}
          {...(checks ? { checks } : {})}
          stale={!!query.error}
          align="end"
        />
      ) : query.isPending ? (
        <Spinner size="sm" tone="muted" />
      ) : (
        <SharedTooltipTrigger
          label={query.error ?? gt`No checks reported`}
          render={
            <MinusIcon
              role="img"
              aria-label={query.error ?? gt`No checks reported`}
              className="size-3.5 text-muted-foreground"
            />
          }
        />
      )}
    </div>
  );
}

type ReviewRow = {
  entry: ReviewEntry;
  key: string;
  run: ReviewRun | undefined;
  status: string;
};

function byRepository<T extends { entry: ReviewEntry }>(
  rows: readonly T[],
  pinned: ReadonlySet<string>,
) {
  return Object.entries(groupBy(rows, ({ entry }) => entry.repository.toLowerCase())).sort(
    ([a], [b]) => Number(pinned.has(b)) - Number(pinned.has(a)),
  );
}

function ReviewActivity({
  sessions,
  expanded,
  toggle,
  pinned,
  togglePin,
  runFor,
  statusFor,
}: {
  sessions: ReturnType<typeof useReviewSessions>;
  expanded: boolean;
  toggle: () => void;
  pinned: ReadonlySet<string>;
  togglePin: (id: string) => void;
} & Pick<ReturnType<typeof useReviewRuns>, "runFor" | "statusFor">) {
  const gt = useGT();
  if (!sessions.length) return null;
  return (
    <section aria-label={gt`Reviews`} className="mb-4 border-b pb-2">
      <h2>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={expanded}
          className="flex w-full cursor-pointer items-center gap-2 py-2 text-sm font-medium"
        >
          <ChevronDownIcon className={cn("size-3", !expanded && "-rotate-90")} />
          {gt`Reviews`}
          <span className="text-xs text-muted-foreground tabular-nums">{sessions.length}</span>
        </button>
      </h2>
      {expanded && (
        <div className="max-h-[32dvh] overflow-y-auto">
          {byRepository(sessions, pinned).map(([id, group]) => {
            const { repository } = group[0].entry;
            return (
              <div role="group" aria-label={repository} key={id} className="pb-2">
                <div className="flex items-center gap-1 px-2 text-xs text-muted-foreground">
                  <h3 className="flex min-w-0 items-center gap-2">
                    <PullRequestGlyph.pullRequest className="size-3.5 shrink-0" />
                    <span className="truncate">{repository}</span>
                    <span className="tabular-nums">{group.length}</span>
                  </h3>
                  <ReviewRepositoryPin
                    name={repository}
                    pinned={pinned.has(id)}
                    onClick={() => togglePin(id)}
                  />
                </div>
                <ul className="divide-y divide-border/60">
                  {group.map(({ entry, threadId, settled }) => {
                    const run = runFor(entry);
                    const working = run?.status === "running" || run?.status === "starting";
                    return (
                      <li key={threadId} className="flex items-center gap-1">
                        <Link
                          to="/code-review"
                          search={{ reviewSession: threadId }}
                          className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 hover:bg-accent/50"
                        >
                          <span className="shrink-0 ps-5 text-xs tabular-nums text-muted-foreground">
                            #{entry.number}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-sm font-medium">
                            {entry.title}
                          </span>
                          <span
                            className={cn(
                              "shrink-0 text-xs text-muted-foreground",
                              working && "text-info-foreground",
                              run?.status === "failed" && "text-destructive-foreground",
                            )}
                          >
                            {settled
                              ? gt({ context: "thread status" })`Settled`
                              : statusFor(entry, run)}
                          </span>
                        </Link>
                        {run && !working && (
                          <ReviewActionButton
                            label={settled ? gt`Un-settle thread` : gt`Settle thread`}
                            variant="ghost-muted"
                            size="icon-xs"
                            onClick={() => setReviewSettled(entry, threadId, !settled)}
                          >
                            {settled ? <Undo2Icon /> : <CheckIcon />}
                          </ReviewActionButton>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ReviewRepository({
  rows,
  pinned,
  togglePin,
  expanded,
  toggle,
  checked,
  check,
  open,
  launch,
}: {
  rows: [ReviewRow, ...ReviewRow[]];
  pinned: boolean;
  togglePin: () => void;
  expanded: boolean;
  toggle: () => void;
  checked: ReadonlySet<string> | null;
  check: (rows: readonly ReviewRow[], value: boolean) => void;
  open: (entry: ReviewEntry, showReview: boolean) => void;
  launch: (entry: ReviewEntry) => void;
}) {
  const gt = useGT();
  const { repository, provider } = rows[0].entry;
  const { Icon } = getSourceControlPresentationForKind(provider);
  const count = checked ? rows.filter((row) => checked.has(row.key)).length : 0;
  return (
    <div
      role="group"
      aria-label={repository}
      className={cn(
        "mb-3 grid items-center gap-x-3",
        checked
          ? "grid-cols-[auto_minmax(0,1fr)_auto_3.5rem] @xl/review:grid-cols-[auto_minmax(0,1fr)_auto_auto_4rem]"
          : "grid-cols-[minmax(0,1fr)_auto_3.5rem] @xl/review:grid-cols-[minmax(0,1fr)_auto_auto_4rem]",
      )}
    >
      <div className="col-span-full grid grid-cols-subgrid items-center rounded-md bg-muted/60 px-2 py-2 text-xs text-muted-foreground">
        {checked && (
          <Checkbox
            aria-label={gt`Select all in ${{ repository }}`}
            checked={count === rows.length}
            indeterminate={count > 0 && count < rows.length}
            onCheckedChange={(value) => {
              if (!expanded && value) toggle();
              check(rows, value);
            }}
          />
        )}
        <div className="col-span-2 flex min-w-0 items-center gap-1">
          <h3 className="min-w-0">
            <button
              type="button"
              className="flex w-full cursor-pointer items-center gap-1.5 text-sm font-medium text-foreground"
              aria-expanded={expanded}
              onClick={toggle}
            >
              <ChevronDownIcon className={cn("size-3 shrink-0", !expanded && "-rotate-90")} />
              <Icon className="size-3.5 shrink-0" />
              <span className="truncate">{repository}</span>
              <span className="tabular-nums text-muted-foreground">{rows.length}</span>
            </button>
          </h3>
          <ReviewRepositoryPin name={repository} pinned={pinned} onClick={togglePin} />
        </div>
        <span className="col-end-[-1] text-center">{gt({
          context: "CI builds column",
        })`Builds`}</span>
      </div>
      {expanded && (
        <ul className="col-span-full grid grid-cols-subgrid divide-y divide-border/60">
          {rows.map((row) => {
            const { entry, key, run, status } = row;
            const running = run?.status === "running" || run?.status === "starting";
            return (
              <li
                key={key}
                className={cn(
                  "col-span-full grid grid-cols-subgrid items-center px-2 py-3 hover:bg-accent/40",
                  checked?.has(key) && "bg-accent/60",
                )}
              >
                {checked && (
                  <Checkbox
                    aria-label={gt`Select ${{ pullRequest: `${repository}#${entry.number}` }}`}
                    checked={checked.has(key)}
                    onCheckedChange={(value) => check([row], value)}
                  />
                )}
                <button
                  type="button"
                  data-link-hint-target
                  className="flex min-w-0 cursor-pointer flex-col gap-1 text-start"
                  onPointerEnter={preloadPullRequestDetailPanel}
                  onFocus={preloadPullRequestDetailPanel}
                  onClick={() => open(entry, false)}
                >
                  <span dir="auto" className="w-full truncate text-sm font-medium hover:underline">
                    {entry.title}
                  </span>
                  <ReviewMeta
                    entry={entry}
                    status={run || !entry.viewerReviewDecision ? status : null}
                  />
                </button>
                <span className="flex gap-1 text-xs tabular-nums @max-xl/review:hidden">
                  {(entry.additions > 0 || entry.deletions > 0) && (
                    <>
                      <span className="text-success-foreground">+{entry.additions}</span>
                      <span className="text-destructive-foreground">−{entry.deletions}</span>
                    </>
                  )}
                </span>
                <div className="flex justify-end">
                  {!run ? (
                    <ReviewActionButton label={gt`Run review`} onClick={() => launch(entry)}>
                      <PlayIcon className="text-primary" />
                    </ReviewActionButton>
                  ) : run.result?.findings.length &&
                    !isReviewPosted(entry, run.threadRef.threadId) ? (
                    <DraftButton
                      count={run.result.findings.length}
                      onClick={() => open(entry, true)}
                    />
                  ) : (
                    <ReviewActionButton
                      label={running ? gt`View run` : status}
                      onClick={() => open(entry, true)}
                    >
                      {running ? (
                        <Spinner />
                      ) : run.status === "failed" ? (
                        <CircleAlertIcon className="text-destructive-foreground" />
                      ) : run.status === "stopped" ? (
                        <SquareIcon />
                      ) : (
                        <CheckIcon />
                      )}
                    </ReviewActionButton>
                  )}
                </div>
                <ReviewBuilds entry={entry} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function CodeReviewPage({ reviewSession }: { reviewSession?: string | undefined }) {
  const navigate = useNavigate();
  const gt = useGT();
  const m = useMessages();
  const sessions = useReviewSessions();
  const linked = sessions.find((session) => session.threadId === reviewSession)?.entry;
  const [host, setHost] = useState(linked?.host ?? "bitbucket.org");
  const [opened, select] = useState<{ entry: ReviewEntry; showReview: boolean } | null>(null);
  const selection = linked ? { entry: linked, showReview: true } : opened;
  const queue = useReviewQueue(host);
  const selected = selection
    ? (queue.byKey.get(reviewKey(selection.entry)) ?? selection.entry)
    : undefined;
  const [expanded, setExpanded] = useAtom(reviewsOpenAtom);
  const [showSettled, setShowSettled] = useState(false);
  const [pins, setPins] = useLocalStorage("t3code:review-pins:v1:" + host, [], PinnedRepositories);
  const pinned = new Set(pins);
  function togglePin(id: string) {
    setPins((previous) =>
      previous.includes(id) ? previous.filter((pin) => pin !== id) : [...previous, id],
    );
  }
  const [repoFilter, setRepoFilter] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [checked, setChecked] = useState<ReadonlySet<string> | null>(null);
  const selecting = checked !== null && !selected;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the visible queue owns Escape during selection
  useEffect(() => {
    if (!selecting) return;
    return registerCommands(
      {},
      {
        when: missionShortcutAllowed,
        onKeyDown(event) {
          if (event.key !== "Escape" || event.repeat || event.isComposing) return false;
          event.preventDefault();
          event.stopPropagation();
          setChecked(null);
        },
      },
    );
  }, [selecting]);
  const [instructions] = useReviewInstructions();
  const filter = text.trim().toLocaleLowerCase();
  function matches(entry: ReviewEntry) {
    if (repoFilter.length && !repoFilter.includes(entry.repository.toLowerCase())) return false;
    return (
      !filter ||
      [entry.title, entry.repository, "#" + entry.number, entry.author?.name, entry.author?.login]
        .join(" ")
        .toLocaleLowerCase()
        .includes(filter)
    );
  }
  // Saved reviews can outlive a request or be outside the loaded pages.
  const activity = (selected ? [] : sessions)
    .filter(
      ({ entry }) =>
        entry.host === host &&
        queue.projects.some(
          (p) => p.id === entry.projectId && p.environmentId === entry.environmentId,
        ),
    )
    .map((session) => ({
      ...session,
      entry: queue.byKey.get(reviewKey(session.entry)) ?? session.entry,
    }));
  const repositories = new Map(repoFilter.map((id) => [id, id]));
  for (const { entry } of activity)
    repositories.set(entry.repository.toLowerCase(), entry.repository);
  for (const entry of queue.entries)
    repositories.set(entry.repository.toLowerCase(), entry.repository);
  const hasSettled = activity.some((session) => session.settled);
  if (showSettled && !hasSettled) setShowSettled(false);
  const visibleActivity = activity.filter(
    ({ entry, settled }) => (!settled || showSettled) && matches(entry),
  );
  const requests = selected ? [] : queue.entries.filter(matches);
  const { runFor, statusFor, start, stop } = useReviewRuns(
    selected
      ? [selected]
      : expanded
        ? [...requests, ...visibleActivity.map(({ entry }) => entry)]
        : requests,
  );
  const rows = requests.map((entry) => {
    const run = runFor(entry);
    return { key: reviewKey(entry), entry, run, status: statusFor(entry, run) };
  });
  const marked = rows.filter(
    (row) => checked?.has(row.key) && !collapsed[row.entry.repository.toLowerCase()],
  );
  if (!selected && checked && marked.length !== checked.size)
    setChecked(new Set(marked.map((row) => row.key)));
  function check(items: readonly ReviewRow[], value: boolean) {
    setChecked((previous) => {
      const next = new Set(previous);
      for (const { key } of items) {
        if (value) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }
  async function command(action: () => Promise<void>) {
    const result = await settlePromise(action);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Review agent`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
      });
    }
  }
  function launch(entry: ReviewEntry) {
    select({ entry, showReview: true });
    void command(() => start(entry, instructions));
  }
  const hosts = queue.hosts.map((value) => {
    const { Icon, providerName } = getSourceControlPresentationForKind(
      value === "bitbucket.org" ? "bitbucket" : "github",
    );
    return {
      value,
      label: (
        <span className="flex items-center gap-1.5">
          <Icon className="size-3.5" />
          {value === "bitbucket.org" || value === "github.com" ? providerName : value}
        </span>
      ),
    };
  });
  return (
    <SidebarInset
      {...workspaceAreaProps("code-review", 1)}
      className="@container/review h-dvh min-h-0 overflow-hidden"
    >
      {selected && selection ? (
        <ReviewDetail
          key={reviewKey(selected)}
          entry={selected}
          run={runFor(selected)}
          showReview={selection.showReview}
          back={() => {
            select(null);
            if (reviewSession) void navigate({ to: "/code-review", replace: true });
          }}
          start={() => launch(selected)}
          stop={(run) => void command(() => stop(run))}
          refreshQueue={() => void queue.refresh()}
        />
      ) : (
        <>
          <WorkspacePageHeader electron={isElectron} className="border-b">
            <h1 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
              <PullRequestGlyph.pullRequest className="size-4 shrink-0" />
              <span className="truncate">{gt`Code Review`}</span>
            </h1>
            <div
              data-workspace-titlebar-controls
              className="ms-auto flex items-center gap-2 [-webkit-app-region:no-drag]"
            >
              <ReviewAgentSettings iconOnly />
              <Select
                items={hosts}
                value={host}
                onValueChange={(value) => {
                  if (value) {
                    setHost(value);
                    setRepoFilter([]);
                    setText("");
                    setChecked(null);
                  }
                }}
              >
                <SelectTrigger
                  aria-label={gt`Pull request host`}
                  size="compact"
                  className="w-auto max-w-48"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup align="end">
                  {hosts.map(({ value, label }) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <ReviewActionButton
                variant="ghost-muted"
                label={gt`Refresh requests`}
                disabled={queue.pending}
                onClick={() => void queue.refresh()}
              >
                <RefreshCwIcon className={cn(queue.pending && "animate-spin")} />
              </ReviewActionButton>
            </div>
          </WorkspacePageHeader>
          <div
            key={host}
            className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-6 @lg/review:px-8"
          >
            <div className="mx-auto max-w-5xl">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <ReviewRepositoryFilter
                  repositories={repositories}
                  pinned={pinned}
                  selected={repoFilter}
                  onChange={setRepoFilter}
                />
                {hasSettled && (
                  <ReviewActionButton
                    label={gt`Settled threads`}
                    aria-pressed={showSettled}
                    variant="ghost-muted"
                    onClick={() => {
                      if (!showSettled) setExpanded(true);
                      setShowSettled(!showSettled);
                    }}
                  >
                    <HistoryIcon className={showSettled ? "text-primary" : undefined} />
                  </ReviewActionButton>
                )}
                <InputGroup className="ms-auto w-full @lg/review:w-60">
                  <InputGroupAddon>
                    <SearchIcon />
                  </InputGroupAddon>
                  <Input
                    type="search"
                    size="compact"
                    aria-label={gt`Search pull requests`}
                    placeholder={gt`Search PRs`}
                    value={text}
                    onValueChange={setText}
                    unstyled
                  />
                </InputGroup>
              </div>
              <ReviewActivity
                sessions={visibleActivity}
                expanded={expanded}
                toggle={() => setExpanded(!expanded)}
                pinned={pinned}
                togglePin={togglePin}
                runFor={runFor}
                statusFor={statusFor}
              />
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <h2 className="text-lg font-semibold">{gt`My review requests`}</h2>
                <span className="me-auto text-xs text-muted-foreground tabular-nums">{gt`${{ count: rows.length }} open`}</span>
                <ReviewActionButton
                  label={gt`Select PRs`}
                  aria-pressed={selecting}
                  onClick={() => setChecked(selecting ? null : new Set())}
                >
                  <ListChecksIcon className={selecting ? "text-primary" : undefined} />
                </ReviewActionButton>
              </div>
              <ReviewBatchActions
                rows={marked}
                start={(entry) => start(entry, instructions)}
                stop={stop}
                clear={() => setChecked(null)}
                onActed={() => void queue.refresh()}
              />
              {queue.errors.length > 0 && (
                <p role="alert" className="mb-3 text-sm wrap-anywhere text-destructive-foreground">
                  {[...new Set(queue.errors)].join(" · ")}
                </p>
              )}
              <section aria-label={gt`My review requests`}>
                {byRepository(rows, pinned).map(([id, group]) => (
                  <ReviewRepository
                    key={id}
                    rows={group}
                    pinned={pinned.has(id)}
                    togglePin={() => togglePin(id)}
                    expanded={!collapsed[id]}
                    toggle={() => setCollapsed({ ...collapsed, [id]: !collapsed[id] })}
                    checked={checked}
                    check={check}
                    open={(entry, showReview) => select({ entry, showReview })}
                    launch={launch}
                  />
                ))}
              </section>
              <div
                role="status"
                className="flex items-center justify-center gap-2 py-5 text-sm text-muted-foreground"
              >
                {queue.pending ? (
                  <Spinner />
                ) : (
                  rows.length === 0 &&
                  !queue.errors.length &&
                  (filter || repoFilter.length
                    ? gt`No matching pull requests.`
                    : gt`No open review requests.`)
                )}
                {queue.more && !queue.pending && (
                  <Button
                    size="compact"
                    variant="outline"
                    onClick={queue.more}
                  >{gt`Load more`}</Button>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </SidebarInset>
  );
}
