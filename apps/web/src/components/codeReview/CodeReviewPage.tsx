import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  rememberPullRequestHosts,
  resetPullRequestHosts,
  type MergedPullRequestList,
  type PullRequestHostRead,
} from "@t3tools/client-runtime/pull-request-list-merge";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, PullRequestListInput } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { part, plural, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  MessageSquareIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  SquareIcon,
} from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { getSourceControlPresentationForKind } from "~/sourceControlPresentation";
import { pullRequestEnvironment, usePullRequestHostList } from "~/state/pullRequests";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { usePullRequestScope } from "../pullRequest/usePullRequestListView";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon } from "../ui/input-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { ReviewAgentSettings, useReviewInstructions } from "./ReviewAgentSettings";
import { isReviewPosted, ReviewDrafts } from "./ReviewDrafts";
import { reviewKey, type ReviewEntry, type ReviewRun } from "./reviewRun";
import { useReviewRuns } from "./useReviewRuns";

const PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 500;
const search = { involvement: "reviewing", state: "open" } as const;

function useReviewQueue(host: string) {
  const [reads, setReads] = useState<ReadonlyMap<EnvironmentId, PullRequestHostRead>>(
    () => new Map(),
  );
  const {
    environmentQueries,
    preferredEnvironmentQueries,
    queryEnvironmentIds,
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

function reviewStage(
  entry: ReviewEntry,
  run: ReviewRun | undefined,
): "new" | "running" | "ready" | "completed" | "posted" {
  if (run?.status === "starting" || run?.status === "running") return "running";
  if (!run?.result) return "new";
  if (!run.result.findings.length) return "completed";
  return isReviewPosted(entry, run.threadRef.threadId) ? "posted" : "ready";
}

function ReviewMeta({ entry }: { entry: ReviewEntry }) {
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const { Icon } = getSourceControlPresentationForKind(entry.provider);
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{entry.repository}</span>
      <span>#{entry.number}</span>
      {entry.author && (
        <span className="max-w-40 truncate @max-lg/review:hidden">
          · {entry.author.name || entry.author.login}
        </span>
      )}
      <time className="shrink-0" dateTime={entry.updatedAt}>
        · {formatRelativeTimeLabel(entry.updatedAt, now, m)}
      </time>
    </span>
  );
}

function ReviewDetail({
  entry,
  run,
  start,
  stop,
}: {
  entry: ReviewEntry;
  run: ReviewRun | undefined;
  start: () => void;
  stop: (run: ReviewRun) => void;
}) {
  const gt = useGT();
  const running = run?.status === "starting" || run?.status === "running";
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <div className="flex flex-col gap-2 border-b pb-5">
        <ReviewMeta entry={entry} />
        <h2 className="text-xl font-semibold wrap-anywhere" dir="auto">
          {entry.title}
        </h2>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <code className="min-w-0 truncate text-muted-foreground">
            {entry.headBranch} → {entry.baseBranch}
          </code>
          <Link
            className="hover:underline"
            to="/pull-requests"
            search={{
              ...search,
              selectedUrl: entry.url,
              repository: entry.repository,
              number: entry.number,
              selectedHost: entry.host,
              selectedProjectId: entry.projectId,
              selectedEnvironmentId: entry.environmentId,
            }}
          >{gt`Open pull request`}</Link>
          {run && run.status !== "starting" && (
            <Link
              className="inline-flex items-center gap-1 text-info-foreground hover:underline"
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(run.threadRef)}
            >
              <BotIcon className="size-3.5" />
              {gt`Open agent thread`}
            </Link>
          )}
        </div>
      </div>
      {run?.result ? (
        <ReviewDrafts
          entry={entry}
          threadId={run.threadRef.threadId}
          review={run.result}
          onReviewAgain={start}
        />
      ) : running ? (
        <div className="flex items-center gap-4 rounded-xl border p-5">
          <Spinner className="size-5" />
          <div className="flex-1 text-sm" role="status">
            <h3 className="font-medium">
              {run.status === "starting" ? gt`Starting review…` : gt`Reviewing`}
            </h3>
            <p className="mt-1 text-muted-foreground">{gt`You can leave this page while the agent works.`}</p>
          </div>
          <Button size="compact" variant="outline" onClick={() => stop(run)} disabled={!run.runId}>
            <SquareIcon />
            {gt`Stop`}
          </Button>
        </div>
      ) : (
        <div className="rounded-xl border bg-card p-5 text-sm">
          <h3 className="flex items-center gap-2 font-medium">
            <BotIcon className="size-4" />
            {gt`Review agent`}
          </h3>
          <p className="my-3 max-w-prose text-muted-foreground">
            {entry.provider === "bitbucket"
              ? gt`The agent uses the review skill to check the Bitbucket diff and prepare editable comments.`
              : gt`The agent checks the GitHub diff and prepares editable comments.`}
          </p>
          {run?.error && (
            <p role="alert" className="mb-3 wrap-anywhere text-destructive-foreground">
              {run.error}
            </p>
          )}
          {run?.status === "stopped" && <p className="mb-3">{gt`Review stopped`}</p>}
          <Button size="compact" onClick={start}>
            <PlayIcon />
            {gt`Run review`}
          </Button>
        </div>
      )}
    </div>
  );
}

export function CodeReviewPage() {
  const gt = useGT();
  const m = useMessages();
  const [host, setHost] = useState("bitbucket.org");
  const [selected, select] = useState<ReviewEntry | null>(null);
  const [text, setText] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [instructions] = useReviewInstructions();
  const queue = useReviewQueue(host);
  const { runFor, start, stop } = useReviewRuns(selected ? [selected] : queue.entries);
  const labels = {
    new: gt`Needs review`,
    running: gt`Reviewing`,
    ready: gt`Drafts ready`,
    completed: gt`Completed`,
    posted: gt`Posted`,
  };
  const filter = text.trim().toLocaleLowerCase();
  const rows = (selected ? [] : queue.entries)
    .filter(
      (entry) =>
        !filter ||
        [entry.title, entry.repository, "#" + entry.number, entry.author?.name, entry.author?.login]
          .join(" ")
          .toLocaleLowerCase()
          .includes(filter),
    )
    .map((entry) => {
      const run = runFor(entry);
      return { entry, run, stage: reviewStage(entry, run) };
    });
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
    select(entry);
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
      <WorkspacePageHeader electron={isElectron} className="border-b">
        {selected ? (
          <Button
            size="compact"
            variant="ghost"
            className="[-webkit-app-region:no-drag]"
            onClick={() => select(null)}
          >
            <ArrowLeftIcon />
            {gt`Code Review`}
          </Button>
        ) : (
          <h1 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
            <PullRequestGlyph.pullRequest className="size-4 shrink-0" />
            <span className="truncate">{gt`Code Review`}</span>
          </h1>
        )}
        <div
          data-workspace-titlebar-controls
          className="ms-auto flex items-center gap-2 [-webkit-app-region:no-drag]"
        >
          <ReviewAgentSettings />
          {!selected && (
            <>
              <Select
                items={hosts}
                value={host}
                onValueChange={(value) => {
                  if (value) {
                    setHost(value);
                    setText("");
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
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Refresh requests`}
                disabled={queue.pending}
                onClick={() => void queue.refresh()}
              >
                <RefreshCwIcon className={cn(queue.pending && "animate-spin")} />
              </Button>
            </>
          )}
        </div>
      </WorkspacePageHeader>
      <div
        key={selected ? reviewKey(selected) : host}
        className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-6 @lg/review:px-8"
      >
        {selected ? (
          <ReviewDetail
            entry={selected}
            run={runFor(selected)}
            start={() => launch(selected)}
            stop={(run) => void command(() => stop(run))}
          />
        ) : (
          <div className="mx-auto max-w-5xl">
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <h2 className="text-lg font-semibold">{gt`My review requests`}</h2>
              <span className="me-auto text-xs text-muted-foreground tabular-nums">{gt`${{ count: rows.length }} open`}</span>
              <InputGroup className="w-full @lg/review:w-60">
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
            {queue.errors.length > 0 && (
              <p role="alert" className="mb-3 text-sm wrap-anywhere text-destructive-foreground">
                {[...new Set(queue.errors)].join(" · ")}
              </p>
            )}
            {Object.entries(labels).map(([id, label]) => {
              const items = rows.filter(({ stage }) => stage === id);
              if (!items.length) return null;
              const expanded = !collapsed[id];
              return (
                <section key={id} aria-label={label} className="mb-4">
                  <h3>
                    <button
                      type="button"
                      className="flex w-full cursor-pointer items-center gap-2 py-2 text-sm font-medium"
                      aria-expanded={expanded}
                      onClick={() => setCollapsed({ ...collapsed, [id]: expanded })}
                    >
                      <ChevronDownIcon className={cn("size-3", !expanded && "-rotate-90")} />
                      {label}
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {items.length}
                      </span>
                    </button>
                  </h3>
                  {expanded && (
                    <ul className="divide-y divide-border/60 border-y border-border/60">
                      {items.map(({ entry, run, stage }) => {
                        const count = run?.result?.findings.length ?? 0;
                        return (
                          <li
                            key={reviewKey(entry)}
                            className="flex min-w-0 items-center gap-3 px-1 py-4 hover:bg-accent/40"
                          >
                            {stage === "running" ? (
                              <BotIcon className="size-4 shrink-0 text-info-foreground" />
                            ) : (
                              <PullRequestGlyph.pullRequest className="size-4 shrink-0 text-success-foreground" />
                            )}
                            <button
                              type="button"
                              data-link-hint-target
                              className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 text-start"
                              onClick={() => select(entry)}
                            >
                              <span
                                dir="auto"
                                className="w-full truncate text-sm font-medium hover:underline"
                              >
                                {entry.title}
                              </span>
                              <ReviewMeta entry={entry} />
                            </button>
                            {(entry.additions > 0 || entry.deletions > 0) && (
                              <span className="flex gap-1 text-xs tabular-nums @max-xl/review:hidden">
                                <span className="text-success-foreground">+{entry.additions}</span>
                                <span className="text-destructive-foreground">
                                  −{entry.deletions}
                                </span>
                              </span>
                            )}
                            {stage === "new" && !run ? (
                              <Button
                                variant="outline"
                                size="compact"
                                onClick={() => launch(entry)}
                              >
                                <PlayIcon />
                                {gt`Run review`}
                              </Button>
                            ) : (
                              <Button variant="ghost" size="compact" onClick={() => select(entry)}>
                                {stage === "running" ? (
                                  <>
                                    <Spinner />
                                    {gt`View run`}
                                  </>
                                ) : stage === "ready" ? (
                                  <>
                                    <MessageSquareIcon />
                                    {gt`${plural({ count }, { one: part`${{ count }} draft`, other: part`${{ count }} drafts` })}`}
                                  </>
                                ) : stage === "new" ? (
                                  run?.status === "stopped" ? (
                                    gt`Stopped`
                                  ) : (
                                    gt`Review failed`
                                  )
                                ) : (
                                  <>
                                    <CheckIcon />
                                    {labels[stage]}
                                  </>
                                )}
                              </Button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              );
            })}
            <div
              role="status"
              className="flex items-center justify-center gap-2 py-5 text-sm text-muted-foreground"
            >
              {queue.pending ? (
                <Spinner />
              ) : (
                rows.length === 0 &&
                !queue.errors.length &&
                (filter ? gt`No matching pull requests.` : gt`No open review requests.`)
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
        )}
      </div>
    </SidebarInset>
  );
}
