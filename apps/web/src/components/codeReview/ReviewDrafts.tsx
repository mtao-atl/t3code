import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { excerptRows, fileDiffRows } from "@t3tools/client-runtime/review-guide-tour";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthSourceControlWriteScope,
  type PullRequestReviewCommentDraft,
  type ThreadId,
} from "@t3tools/contracts";
import type { FileDiffMetadata } from "@pierre/diffs";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { CheckIcon, EyeIcon, PencilIcon, RefreshCwIcon, SendIcon } from "lucide-react";
import { useContext, useState } from "react";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { resolveDiffReviewPosition } from "~/reviewCommentContext";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useGuideDiffFiles } from "../pullRequest/guide/useGuideDiffFiles";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { pullRequestPanelReference } from "../pullRequest/usePullRequestDetail";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Textarea } from "../ui/textarea";
import { reviewKey, type ReviewEntry, type ReviewFinding, type ReviewResult } from "./reviewRun";

const Change = Schema.Struct({
  body: Schema.String,
  status: Schema.Literals(["include", "exclude", "verify", "posted"]),
});
const Session = Schema.Struct({
  headSha: Schema.String,
  posted: Schema.Boolean,
  changes: Schema.Record(Schema.String, Change),
});
type Session = typeof Session.Type;
const OptionalSession = Schema.NullOr(Session);
const postingAtom = Atom.family((_key: string) => Atom.make(false));

export function draftKey(entry: ReviewEntry, threadId: ThreadId) {
  return `t3code:code-review:drafts:v1:${reviewKey(entry)}:${threadId}`;
}

export function isReviewPosted(entry: ReviewEntry, threadId: ThreadId) {
  return readLocalStorageValue(draftKey(entry, threadId), null, OptionalSession)?.posted === true;
}

function Snippet({ file, finding }: { file: FileDiffMetadata; finding: ReviewFinding }) {
  const rows = excerptRows(fileDiffRows(file), {
    side: finding.side === "left" ? "old" : "new",
    start: finding.line,
    end: finding.line,
  });
  const visible = finding.side === "left" ? rows.slice(0, 4) : rows.slice(-4);
  return (
    <div className="overflow-x-auto rounded-md bg-muted/40 font-mono text-xs leading-5">
      {visible.map((row) => (
        <div
          key={`${row.oldAt}:${row.newAt}`}
          className={cn(
            "flex min-w-fit whitespace-pre pe-2",
            row.kind === "addition" && "bg-success/10 text-success-foreground",
            row.kind === "deletion" && "bg-destructive/10 text-destructive-foreground",
          )}
        >
          <span className="me-2 min-w-10 border-e border-border/50 pe-2 text-right opacity-75 select-none">
            {row.newLine ?? row.oldLine}
          </span>
          <span className="me-2 select-none">
            {row.kind === "addition" ? "+" : row.kind === "deletion" ? "−" : " "}
          </span>
          {row.text.replace(/\r?\n$/, "")}
        </div>
      ))}
    </div>
  );
}

interface ReviewDraftProps {
  readonly entry: ReviewEntry;
  readonly threadId: ThreadId;
  readonly review: ReviewResult;
  readonly onReviewAgain: () => void;
}

export function ReviewDrafts({ entry, threadId, review, onReviewAgain }: ReviewDraftProps) {
  const storageKey = draftKey(entry, threadId);
  return (
    <DraftEditor
      key={storageKey + review.headSha}
      entry={entry}
      review={review}
      onReviewAgain={onReviewAgain}
      storageKey={storageKey}
    />
  );
}

type Submission = { id: string; comment: PullRequestReviewCommentDraft };

function DraftEditor({
  entry,
  review,
  onReviewAgain,
  storageKey,
}: Omit<ReviewDraftProps, "threadId"> & { storageKey: string }) {
  const gt = useGT();
  const { environmentId, provider, repository, number, host } = entry;
  const brand = provider === "bitbucket" ? "Bitbucket" : "GitHub";
  const reference = pullRequestPanelReference(entry);
  const initial: Session = { headSha: review.headSha, posted: false, changes: {} };
  const [saved] = useLocalStorage(storageKey, initial, Session);
  const drafts = saved.headSha === review.headSha ? saved : initial;
  const save = (next: Session) =>
    writeLocalStorageValue(storageKey, next, initial, Session, { keepRejected: true });
  const [notes, setNotes] = useState(review.findings.length === 0);
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [preview, setPreview] = useState<Submission[] | null>(null);
  const registry = useContext(RegistryContext);
  const pending = postingAtom(storageKey);
  const posting = useAtomValue(pending);
  const [error, setError] = useState<string | null>(null);
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const submit = useAtomCommand(pullRequestEnvironment.submitReview, { reportFailure: false });
  const needDiff = !drafts.posted && review.findings.length > 0;
  const detail = useEnvironmentQuery(
    needDiff
      ? pullRequestEnvironment.detail({ environmentId, input: { ...reference, allowStale: false } })
      : null,
  );
  const pr = detail.data;
  const sameHead = pr?.headSha?.toLowerCase() === review.headSha.toLowerCase();
  const diff = useGuideDiffFiles({
    environmentId,
    reference,
    headSha: review.headSha,
    wantedPaths: needDiff && sameHead ? review.findings.map((f) => f.path) : [],
  });
  function postingBlock() {
    if (!needDiff) return null;
    if (detail.error || diff.error) return detail.error ?? diff.error;
    if (!pr || detail.isPending || diff.loading) return gt`Checking the reviewed changes…`;
    if (!sameHead || pr.state !== "open") {
      return gt`This pull request changed or closed. Review the latest revision before posting.`;
    }
    if (
      !canWrite ||
      !entry.viewerReviewRequested ||
      (provider !== "bitbucket" && provider !== "github") ||
      pr.provider !== provider ||
      pr.repository !== repository ||
      pr.number !== number ||
      (entry.viewer && pr.viewer && entry.viewer !== pr.viewer) ||
      !pr.viewerPermissions.comment ||
      !pr.viewerPermissions.verdicts.includes("comment") ||
      !pr.capabilities.review.inlineComment ||
      !pr.capabilities.review.verdicts.includes("comment")
    ) {
      return gt`This account can’t post inline comments on this pull request.`;
    }
    return null;
  }

  const blocked = postingBlock();
  const rows = review.findings.map((finding, index) => {
    const { path, side, line } = finding;
    const id = JSON.stringify([index, path, side, line]);
    const { status, body } = drafts.changes[id] ?? { status: "include", body: finding.body };
    const file = sameHead ? diff.files.get(path) : undefined;
    const position =
      file && resolveDiffReviewPosition(file, line, side === "left" ? "deletions" : "additions");
    return { id, finding, file, position, status, body };
  });
  const selected = rows.filter((row) => row.status === "include");
  const submissions = selected.flatMap(({ id, finding, position, body }) =>
    position && body.trim() && body.length <= 65_536
      ? [{ id, comment: { path: finding.path, position, body } }]
      : [],
  );
  const update = (id: string, change: typeof Change.Type) =>
    save({ ...drafts, changes: { ...drafts.changes, [id]: change } });

  async function publish() {
    if (!preview || registry.get(pending) || blocked || drafts.posted) return;
    // The preview is a snapshot. Another window may have changed or posted it since then.
    const latest = readLocalStorageValue(storageKey, initial, Session);
    if (
      JSON.stringify(latest) !== JSON.stringify(saved) ||
      JSON.stringify(preview) !== JSON.stringify(submissions)
    ) {
      setError(gt`The drafts changed. Preview them again before posting.`);
      setPreview(null);
      return;
    }
    // Navigation must not release this lock while the PR host is processing a submission.
    const release = registry.mount(pending);
    registry.set(pending, true);
    await postComments(preview).finally(() => {
      registry.set(pending, false);
      release();
      setPreview(null);
    });
  }

  async function postComments(confirmed: Submission[]) {
    // Bitbucket sends each comment separately. Record each reply so a partial failure
    // cannot resend confirmed comments. GitHub accepts the whole review in one request.
    const batches = provider === "bitbucket" ? confirmed.map((item) => [item]) : [confirmed];
    const changes = { ...drafts.changes };
    for (const { id, comment } of confirmed) changes[id] = { body: comment.body, status: "verify" };
    save({ ...drafts, changes });
    for (const [index, batch] of batches.entries()) {
      const result = await submit({
        environmentId,
        input: {
          ...reference,
          expectedHeadSha: review.headSha,
          verdict: "comment",
          body: "",
          comments: batch.map((item) => item.comment),
        },
      });
      if (result._tag === "Failure") {
        setError(
          readableFailure(squashAtomCommandFailure(result), gt`The review could not be submitted.`),
        );
        // The failed request may have reached the host. Only the unsent items are safe to retry.
        for (const { id, comment } of batches.slice(index + 1).flat()) {
          changes[id] = { body: comment.body, status: "include" };
        }
        save({ ...drafts, changes });
        return;
      }
      for (const { id, comment } of batch) changes[id] = { body: comment.body, status: "posted" };
      save({ ...drafts, changes, posted: index === batches.length - 1 });
    }
  }

  const warning = blocked && (
    <div
      role={detail.error || diff.error ? "alert" : "status"}
      className="my-2 flex items-center gap-2 text-xs text-muted-foreground"
    >
      {blocked}
      {(detail.error || diff.error) && (
        <Button
          variant="outline"
          size="xs"
          onClick={detail.error ? detail.refresh : diff.retry}
        >{gt`Retry`}</Button>
      )}
    </div>
  );

  if (posting && !preview) {
    return <p role="status" className="py-3 text-sm text-muted-foreground">{gt`Posting…`}</p>;
  }
  if (preview && !drafts.posted) {
    return (
      <section className="space-y-3 text-sm">
        <h2 className="text-base font-semibold">{gt`Post selected comments to ${{ brand }}?`}</h2>
        <div className="text-xs wrap-anywhere text-muted-foreground">
          {host}/{repository} #{number} · <code>{review.headSha.slice(0, 12)}</code>
        </div>
        {preview.map(({ id, comment }) => {
          const pos = comment.position;
          const left = pos.kind === "deleted" || (pos.kind === "context" && pos.side === "left");
          return (
            <div key={id} className="space-y-2 border-t pt-3">
              <code className="block text-xs wrap-anywhere text-muted-foreground">
                {comment.path}#{left ? "L" : "R"}
                {left ? pos.oldLine : pos.newLine}
              </code>
              <p className="whitespace-pre-wrap wrap-anywhere">{comment.body}</p>
            </div>
          );
        })}
        <p className="border-t pt-3 text-xs text-muted-foreground">{gt`These inline comments will appear under your name. This won’t approve the pull request or request changes.`}</p>
        {warning}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={posting}
            onClick={() => setPreview(null)}
          >{gt`Edit drafts`}</Button>
          <Button size="sm" disabled={posting || !!blocked} onClick={() => void publish()}>
            <SendIcon />
            {posting ? gt`Posting…` : gt`Post to ${{ brand }}`}
          </Button>
        </div>
      </section>
    );
  }
  const count = selected.length;
  return (
    <section className="min-w-0">
      <div className="flex flex-wrap items-center gap-2 border-b pb-2">
        <Button
          variant={notes ? "ghost-muted" : "secondary"}
          size="sm"
          aria-pressed={!notes}
          onClick={() => setNotes(false)}
        >
          {drafts.posted ? gt`Posted` : gt`Drafts`}{" "}
          <span className="text-muted-foreground tabular-nums">
            {drafts.posted ? rows.filter((r) => r.status === "posted").length : rows.length}
          </span>
        </Button>
        <Button
          variant={notes ? "secondary" : "ghost-muted"}
          size="sm"
          aria-pressed={notes}
          onClick={() => setNotes(true)}
        >{gt`Review notes`}</Button>
        {needDiff && (
          <Button
            className="ms-auto"
            size="sm"
            disabled={!!blocked || editing !== null || count === 0 || count !== submissions.length}
            onClick={() => {
              setError(null);
              setPreview(submissions);
            }}
          >
            <EyeIcon />
            {gt`Preview post (${{ count }})`}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="my-2 text-sm text-destructive-foreground">
          {error}
        </p>
      )}
      {notes ? (
        <div className="space-y-2 py-3">
          <p className="text-xs text-muted-foreground">
            {gt`Reviewed commit`} <code>{review.headSha.slice(0, 12)}</code>
          </p>
          <p className="text-sm whitespace-pre-wrap wrap-anywhere">{review.notes}</p>
        </div>
      ) : (
        <>
          {warning}
          {drafts.posted && (
            <p
              role="status"
              className="py-3 text-sm text-success-foreground"
            >{gt`Comments posted to ${{ brand }}.`}</p>
          )}
          {!rows.length && (
            <p className="py-3 text-sm text-muted-foreground">{gt`No draft comments. See review notes for coverage.`}</p>
          )}
          {rows.map(({ id, finding, status, body, file, position }) => {
            const sent = status === "posted";
            if (drafts.posted && !sent) return null;
            const included = status === "include";
            const edit = editing?.id === id ? editing : null;
            return (
              <article key={id} className="space-y-2 border-b py-3">
                <div className="flex items-center gap-2">
                  {sent ? (
                    <CheckIcon
                      className="size-4 shrink-0 text-success-foreground"
                      aria-label={gt`Posted`}
                    />
                  ) : (
                    <Checkbox
                      checked={included}
                      disabled={!!editing}
                      aria-label={gt`Include ${{ title: finding.title }}`}
                      onCheckedChange={(checked) =>
                        update(id, { body, status: checked ? "include" : "exclude" })
                      }
                    />
                  )}
                  <span
                    className={cn(
                      "font-mono text-xs",
                      finding.severity === "P0" || finding.severity === "P1"
                        ? "text-destructive-foreground"
                        : "text-warning-foreground",
                    )}
                  >
                    {finding.severity}
                  </span>
                  <h3
                    className={cn(
                      "min-w-0 flex-1 text-sm font-medium wrap-anywhere",
                      !included && !sent && "text-muted-foreground",
                    )}
                  >
                    {finding.title}
                  </h3>
                  {included && !edit && (
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      disabled={!!editing}
                      onClick={() => setEditing({ id, body })}
                      aria-label={gt`Edit draft`}
                    >
                      <PencilIcon />
                    </Button>
                  )}
                </div>
                {status === "verify" && (
                  <p className="text-xs text-warning-foreground">{gt`Delivery wasn’t confirmed. Check ${{ brand }} before selecting this comment again.`}</p>
                )}
                {(included || sent || status === "verify") && (
                  <div className="min-w-0 space-y-2 sm:ps-6">
                    <code className="block text-xs wrap-anywhere text-muted-foreground">
                      {finding.path}#{finding.side === "left" ? "L" : "R"}
                      {finding.line}
                    </code>
                    {included && file && position ? (
                      <Snippet file={file} finding={finding} />
                    ) : (
                      included &&
                      !blocked && (
                        <p className="text-xs text-warning-foreground">{gt`This line isn’t in the available diff. Deselect this draft to post the others.`}</p>
                      )
                    )}
                    {edit ? (
                      <>
                        <Textarea
                          rows={3}
                          size="sm"
                          maxLength={65_536}
                          value={edit.body}
                          aria-label={gt`Draft comment`}
                          onChange={(event) => setEditing({ id, body: event.currentTarget.value })}
                        />
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => setEditing(null)}
                          >{gt`Cancel`}</Button>
                          <Button
                            size="xs"
                            disabled={!edit.body.trim() || edit.body.length > 65_536}
                            onClick={() => {
                              update(id, { body: edit.body, status: "include" });
                              setEditing(null);
                            }}
                          >{gt`Save draft`}</Button>
                        </div>
                      </>
                    ) : (
                      <p className="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
                        {body}
                      </p>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </>
      )}
      {!editing && !posting && (notes || !needDiff || (pr && !sameHead)) && (
        <div className="mt-4">
          <Button variant="outline" size="compact" onClick={onReviewAgain}>
            <RefreshCwIcon />
            {gt`Review again`}
          </Button>
        </div>
      )}
    </section>
  );
}
