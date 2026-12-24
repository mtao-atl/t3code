import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  allowedPullRequestUpdateMethods,
  canPerformPullRequestAction,
} from "@t3tools/client-runtime/pull-request-actions";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { PullRequestDetail } from "@t3tools/contracts/pullRequest";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  GitCompareArrowsIcon,
  MessageSquareWarningIcon,
  PlayIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { pullRequestEnvironment } from "~/state/pullRequests";
import { formatEnvironmentQueryError } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { ApprovalNote } from "../pullRequest/pullRequestPresentation";
import { pullRequestPanelReference } from "../pullRequest/usePullRequestDetail";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { ReviewActionButton } from "./ReviewActionButton";
import { reviewKey, reviewTarget, type ReviewEntry, type ReviewRun } from "./reviewRun";

const hostIcons = {
  approve: CheckIcon,
  "request-changes": MessageSquareWarningIcon,
  "update-branch": GitCompareArrowsIcon,
  close: PullRequestGlyph.closed,
};
type HostAction = keyof typeof hostIcons;
type Selection = { entry: ReviewEntry; run: ReviewRun | undefined };
type Confirmation = { action: HostAction; entries: ReviewEntry[] };
const pendingWrites = Atom.make<ReadonlyMap<Confirmation, number>>(new Map()).pipe(Atom.keepAlive);

function allowsAction(entry: ReviewEntry, pr: PullRequestDetail, action: HostAction) {
  if (
    pr.state !== "open" ||
    pr.provider !== entry.provider ||
    pr.projectId !== entry.projectId ||
    pr.repository !== entry.repository ||
    pr.number !== entry.number ||
    (entry.viewer && pr.viewer && entry.viewer !== pr.viewer) ||
    !reviewTarget(entry) ||
    !reviewTarget({ ...entry, url: pr.url })
  )
    return false;
  if (action === "close") return canPerformPullRequestAction(pr, action);
  if (action !== "update-branch")
    return (
      pr.capabilities.review.verdicts.includes(action) &&
      pr.viewerPermissions.verdicts.includes(action)
    );
  if (
    pr.baseBranch !== "main" ||
    entry.baseBranch !== pr.baseBranch ||
    pr.headBranch !== entry.headBranch ||
    pr.headBranch === "main" ||
    !allowedPullRequestUpdateMethods(pr).includes("rebase")
  )
    return false;
  // Bitbucket has no behind count. Git handles current branches without pushing.
  if (pr.provider === "bitbucket")
    return (
      pr.capabilities.actions.includes(action) &&
      pr.viewerPermissions.actions.includes(action) &&
      pr.mergeability !== "conflicting"
    );
  return canPerformPullRequestAction(pr, action);
}

export function ReviewBatchActions({
  rows,
  start,
  stop,
  clear,
  onActed,
}: {
  rows: readonly Selection[];
  start: (entry: ReviewEntry) => Promise<void>;
  stop: (run: ReviewRun) => Promise<void>;
  clear: () => void;
  onActed: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useAtomValue(pendingWrites);
  const inFlight = new Set([...pending.keys()].flatMap(({ entries }) => entries.map(reviewKey)));
  const writing = rows.some(({ entry }) => inFlight.has(reviewKey(entry)));
  const runnable = rows.flatMap(({ entry, run }) =>
    !run || run.status === "failed" || run.status === "stopped"
      ? [{ entry, execute: () => start(entry) }]
      : [],
  );
  const running = rows.flatMap(({ entry, run }) =>
    run?.status === "running" && run.runId ? [{ entry, execute: () => stop(run) }] : [],
  );
  const labels = {
    approve: gt({ context: "review verdict" })`Approve`,
    "request-changes": gt`Request changes`,
    "update-branch": gt`Rebase onto main`,
    close: gt({ context: "decline and close a pull request" })`Decline`,
  };
  async function agents(targets: readonly { entry: ReviewEntry; execute: () => Promise<void> }[]) {
    if (busy) return;
    setBusy(true);
    // Consume only the selection that launched this batch. Later clicks belong to the next one.
    clear();
    const failures: string[] = [];
    for (const { entry, execute } of targets) {
      const result = await settlePromise(execute);
      if (result._tag === "Failure") {
        const error =
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`;
        failures.push(`${entry.repository}#${entry.number} · ${error}`);
      }
    }
    if (failures.length)
      toastManager.add({
        type: "error",
        title: gt`Review agent`,
        description: failures.join("\n"),
      });
    setBusy(false);
  }
  return (
    <>
      {[...pending].map(([batch, completed]) => (
        <div
          key={reviewKey(batch.entries[0]!)}
          role="status"
          className="flex items-center gap-2 py-2 text-xs text-muted-foreground tabular-nums"
        >
          <Spinner size="sm" />
          {labels[batch.action]} · {completed}/{batch.entries.length}
        </div>
      ))}
      {busy && !rows.length && (
        <div
          role="status"
          aria-label={gt`Review agent`}
          className="flex h-11 items-center justify-end border-b"
        >
          <Spinner size="sm" />
        </div>
      )}
      {rows.length > 0 && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-background py-2">
          <span
            role="status"
            className="text-xs font-medium tabular-nums"
          >{gt`${{ count: rows.length }} selected`}</span>
          <ReviewActionButton
            variant="ghost-muted"
            label={gt`Clear selection`}
            disabled={busy}
            onClick={clear}
          >
            <XIcon />
          </ReviewActionButton>
          <div className="ms-auto flex flex-wrap items-center gap-1">
            {busy && <Spinner size="sm" />}
            {runnable.length > 0 && (
              <ReviewActionButton
                label={`${gt`Run reviews`} (${runnable.length})`}
                disabled={busy}
                onClick={() => void agents(runnable)}
              >
                <PlayIcon className="text-primary" />
              </ReviewActionButton>
            )}
            {running.length > 0 && (
              <ReviewActionButton
                label={`${gt`Stop reviews`} (${running.length})`}
                disabled={busy}
                onClick={() => void agents(running)}
              >
                <SquareIcon />
              </ReviewActionButton>
            )}
            {(running.length > 0 || runnable.length > 0) && <span className="mx-1 h-4 border-s" />}
            {(["approve", "request-changes", "update-branch", "close"] as const).map((action) => {
              const Icon = hostIcons[action];
              return (
                <ReviewActionButton
                  key={action}
                  label={labels[action]}
                  disabled={busy || writing}
                  onClick={() => setConfirmation({ action, entries: rows.map((row) => row.entry) })}
                >
                  <Icon
                    className={action === "close" ? "text-destructive-foreground" : undefined}
                  />
                </ReviewActionButton>
              );
            })}
          </div>
        </div>
      )}
      {confirmation && (
        <ConfirmBatch
          {...confirmation}
          label={labels[confirmation.action]}
          close={() => setConfirmation(null)}
          onConfirm={() => {
            clear();
            setConfirmation(null);
          }}
          onActed={onActed}
        />
      )}
    </>
  );
}

function ConfirmBatch({
  action,
  entries,
  label,
  close,
  onConfirm,
  onActed,
}: Confirmation & {
  label: string;
  close: () => void;
  onConfirm: () => void;
  onActed: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [body, setBody] = useState("");
  const setPending = useAtomSet(pendingWrites);
  const submit = useAtomCommand(pullRequestEnvironment.submitReview, { reportFailure: false });
  const runAction = useAtomCommand(pullRequestEnvironment.runAction, { reportFailure: false });
  // Load permissions and the commit to confirm only after a host action is chosen.
  const targets = useAtomValue(
    Atom.make((get) =>
      entries.map((entry) => {
        const { environmentId } = entry;
        const reference = pullRequestPanelReference(entry);
        const permission =
          action === "close" || action === "update-branch"
            ? pullRequestEnvironment.runAction
            : pullRequestEnvironment.submitReview;
        const canWrite = get(permission.permissionAtom(environmentId));
        const read = get(
          pullRequestEnvironment.detail({
            environmentId,
            input: { ...reference, allowStale: false },
          }),
        );
        const pr = read._tag === "Success" ? read.value : null;
        const allowed = canWrite && pr && allowsAction(entry, pr, action);
        return {
          entry,
          reference,
          sha: allowed ? pr.headSha : undefined,
          advisory: pr?.viewerPermissions.approvalAdvisory,
          loading: read.waiting || read._tag === "Initial",
          error: read._tag === "Failure" ? formatEnvironmentQueryError(read.cause, m) : null,
        };
      }),
    ),
  );
  const ready =
    targets.every((target) => target.sha && !target.loading) &&
    (action !== "request-changes" || !!body.trim());
  async function confirm() {
    if (!ready) return;
    const batch = { action, entries };
    setPending((current) => new Map(current).set(batch, 0));
    onConfirm();
    const title = `${label} (${entries.length})`;
    let completed = 0;
    const results = await Promise.all(
      targets.map(async ({ entry, reference, sha }) => {
        const input = { ...reference, expectedHeadSha: sha };
        const environmentId = entry.environmentId;
        const result =
          action === "close" || action === "update-branch"
            ? await runAction({
                environmentId,
                input: {
                  ...input,
                  action,
                  ...(action === "update-branch" ? { updateMethod: "rebase" as const } : {}),
                },
              })
            : await submit({
                environmentId,
                input: { ...input, verdict: action, body: body.trim(), comments: [] },
              });
        completed += 1;
        if (completed < entries.length)
          setPending((current) => new Map(current).set(batch, completed));
        if (result._tag === "Success") return null;
        const error = readableFailure(
          thrownErrorMessage(squashAtomCommandFailure(result), m),
          gt`An error occurred.`,
        );
        return `${entry.repository}#${entry.number} · ${error}`;
      }),
    );
    setPending((current) => {
      const next = new Map(current);
      next.delete(batch);
      return next;
    });
    onActed();
    const failures = results.filter(Boolean);
    if (failures.length) {
      toastManager.add({
        type: "error",
        title: `${title} · ${gt`${{ count: failures.length }} failed`}`,
        description: failures.join("\n"),
        timeout: 0,
      });
    } else {
      toastManager.add({
        type: "success",
        title:
          action === "close"
            ? gt`Pull request closed`
            : action === "update-branch"
              ? gt`Branch updated with the base branch`
              : gt`Review submitted`,
      });
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            {label} ({entries.length})
          </DialogTitle>
          <DialogDescription>
            {action === "close"
              ? gt`This closes the listed pull requests on ${{ host: entries[0]?.host }}.`
              : action === "update-branch"
                ? gt`Rebasing rewrites the listed source branches on ${{ host: entries[0]?.host }}. Each pull request stays open.`
                : gt`This submits a review on ${{ host: entries[0]?.host }} for each listed pull request. Draft comments stay private.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ul className="divide-y text-sm">
            {targets.map(({ entry, loading, sha, error, advisory }) => (
              <li key={reviewKey(entry)} className="space-y-1 py-2">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="min-w-0 truncate">
                    {entry.repository} #{entry.number}
                    {action === "update-branch" && ` · ${entry.headBranch} → ${entry.baseBranch}`}
                  </span>
                  {loading ? <Spinner size="sm" /> : <code>{sha?.slice(0, 12)}</code>}
                </div>
                <p className="wrap-anywhere">{entry.title}</p>
                {!sha && !loading ? (
                  <p role="alert" className="text-xs text-destructive-foreground">
                    {error ??
                      (action === "update-branch"
                        ? gt`Requires a branch targeting main, permission to rebase and no conflicts.`
                        : gt`This action is unavailable for this pull request.`)}
                  </p>
                ) : action === "approve" && advisory ? (
                  <p className="text-xs text-muted-foreground">
                    <ApprovalNote />
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          {action === "request-changes" && (
            <label className="mt-3 flex flex-col gap-2 text-sm font-medium">
              {gt`Reason for requesting changes on every selected pull request`}
              <Textarea
                value={body}
                required
                maxLength={65536}
                onChange={(event) => setBody(event.currentTarget.value)}
              />
            </label>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {gt`Cancel`}
          </Button>
          <Button
            variant={action === "close" ? "destructive" : "default"}
            disabled={!ready}
            onClick={() => void confirm()}
          >
            {label}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
