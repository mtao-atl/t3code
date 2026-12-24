import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { excerptRows, fileDiffRows } from "@t3tools/client-runtime/review-guide-tour";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthSourceControlWriteScope } from "@t3tools/contracts/auth";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { PullRequestReviewCommentDraft } from "@t3tools/contracts/pullRequest";
import type { FileDiffMetadata } from "@pierre/diffs";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { msg, useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  EyeIcon,
  ExternalLinkIcon,
  PencilIcon,
  RefreshCwIcon,
  SendIcon,
} from "lucide-react";
import { Activity, lazy, Suspense, useContext, useState, type ReactNode } from "react";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { resolveDiffReviewPosition } from "~/reviewCommentContext";
import { useProject } from "~/state/entities";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { useGuideDiffFiles } from "../pullRequest/guide/useGuideDiffFiles";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { pullRequestPanelReference } from "../pullRequest/usePullRequestDetail";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Textarea } from "../ui/textarea";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  reviewKey,
  reviewTarget,
  type ReviewEntry,
  type ReviewFinding,
  type ReviewResult,
} from "./reviewRun";

const DocumentPages = lazy(() => import("../files/DocumentPages"));

function ReviewNotes({ entry, notes }: { entry: ReviewEntry; notes: string }) {
  const gt = useGT();
  const project = useProject(scopeProjectRef(entry.environmentId, entry.projectId));
  return (
    <ChatMarkdown
      text={notes}
      cwd={project?.workspaceRoot}
      environmentId={entry.environmentId}
      headingLevelOffset={2}
      parseRawHtml={false}
      renderHtmlFence={(html) => (
        <Suspense fallback={null}>
          <DocumentPages html={html} name={gt`Review notes`} output="diagram" />
        </Suspense>
      )}
    />
  );
}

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

type FindingLocation = Pick<ReviewFinding, "path" | "side" | "line">;

function ReviewLocation({
  entry,
  finding,
  onReveal,
}: {
  entry: ReviewEntry;
  finding: FindingLocation;
  onReveal: (url: string) => void;
}) {
  const { path, side, line } = finding;
  const suffix = (side === "left" ? "L" : "R") + line;
  return (
    <button
      type="button"
      className="flex max-w-full cursor-pointer items-center gap-1 text-start text-xs text-primary hover:underline"
      onClick={() => {
        // T3’s native diff viewer understands the same path anchor for both hosts.
        const digest = bytesToHex(sha256(utf8ToBytes(path)));
        onReveal(`${entry.url.split("#")[0]}#diff-${digest}${suffix}`);
      }}
    >
      <code className="min-w-0 wrap-anywhere">
        {path}#{suffix}
      </code>
      <ArrowUpRightIcon className="size-3 shrink-0" />
    </button>
  );
}

type ReviewTab = "chat" | "drafts" | "notes";

interface ReviewDraftProps {
  readonly entry: ReviewEntry;
  readonly threadId: ThreadId;
  readonly review: ReviewResult | undefined;
  readonly chat: ReactNode;
  readonly onReveal: (url: string) => void;
  readonly onReviewAgain: () => void;
}

export function ReviewDrafts({
  entry,
  threadId,
  review,
  chat,
  onReveal,
  onReviewAgain,
}: ReviewDraftProps) {
  const storageKey = draftKey(entry, threadId);
  const [tab, setTab] = useState<ReviewTab | null>(null);
  const selected = !review ? "chat" : (tab ?? (review.findings.length ? "drafts" : "notes"));
  const [visited, setVisited] = useState(selected === "chat");
  if (!visited && selected === "chat") setVisited(true);
  return (
    <>
      {review && (
        <DraftEditor
          key={storageKey + review.headSha}
          entry={entry}
          review={review}
          onReviewAgain={onReviewAgain}
          onReveal={onReveal}
          storageKey={storageKey}
          tab={selected}
          setTab={setTab}
        />
      )}
      {visited && <Activity mode={selected === "chat" ? "visible" : "hidden"}>{chat}</Activity>}
    </>
  );
}

type Submission = { id: string; comment: PullRequestReviewCommentDraft };
type PreviewComment = Pick<ReviewFinding, "path" | "side" | "line" | "body"> & { id: string };

function DraftEditor({
  entry,
  review,
  onReviewAgain,
  storageKey,
  onReveal,
  tab,
  setTab,
}: Pick<ReviewDraftProps, "entry" | "onReveal" | "onReviewAgain"> & {
  review: ReviewResult;
  storageKey: string;
  tab: ReviewTab;
  setTab: (tab: ReviewTab) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, provider, repository, number, host } = entry;
  const brand = provider === "bitbucket" ? "Bitbucket" : "GitHub";
  const reference = pullRequestPanelReference(entry);
  const initial: Session = { headSha: review.headSha, posted: false, changes: {} };
  const [saved] = useLocalStorage(storageKey, initial, Session);
  const drafts = saved.headSha === review.headSha ? saved : initial;
  const save = (next: Session) =>
    writeLocalStorageValue(storageKey, next, initial, Session, { keepRejected: true });
  const notes = tab === "notes";
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [preview, setPreview] = useState<{
    comments: PreviewComment[];
    confirmedHead: string | null;
  } | null>(null);
  const registry = useContext(RegistryContext);
  const pending = postingAtom(storageKey);
  const posting = useAtomValue(pending);
  const [error, setError] = useState<string | null>(null);
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const submit = useAtomCommand(pullRequestEnvironment.submitReview, { reportFailure: false });
  const needDiff = !drafts.posted && review.findings.length > 0 && tab !== "chat";
  const findings = review.findings.map((finding, index) => {
    const { path, side, line } = finding;
    const id = JSON.stringify([index, path, side, line]);
    const { status, body } = drafts.changes[id] ?? { status: "include", body: finding.body };
    return { id, finding, status, body };
  });
  const detail = useEnvironmentQuery(
    needDiff
      ? pullRequestEnvironment.detail({ environmentId, input: { ...reference, allowStale: false } })
      : null,
  );
  const pr = detail.data;
  const head = pr?.headSha?.toLowerCase();
  const reviewed = review.headSha.toLowerCase();
  // A Bitbucket PR can identify the reviewed commit by its 12-digit prefix.
  const sameHead =
    head === reviewed ||
    (provider === "bitbucket" && head?.length === 12 && reviewed.startsWith(head));
  const changed =
    provider === "bitbucket" &&
    pr?.state === "open" &&
    !sameHead &&
    !!head &&
    /^(?:[a-f0-9]{12}|[a-f0-9]{40}|[a-f0-9]{64})$/.test(head);
  const targetHead = pr?.state === "open" && (sameHead || changed) ? head : undefined;
  const diff = useGuideDiffFiles({
    environmentId,
    reference,
    headSha: targetHead ?? reviewed,
    wantedPaths:
      needDiff && targetHead && !notes
        ? findings.filter(({ status }) => status === "include").map(({ finding }) => finding.path)
        : [],
  });
  function postingBlock() {
    if (!needDiff) return null;
    if (detail.error || diff.error) return detail.error ?? diff.error;
    if (!pr || detail.isPending || diff.loading) return gt`Checking the reviewed changes…`;
    if (pr.state !== "open") return m(PULL_REQUEST_STATE_PRESENTATION[pr.state].label);
    if (!targetHead) {
      if (provider === "bitbucket") return m(msg("Commit is currently unavailable."));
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
  const rows = findings.map(({ id, finding, status, body }) => {
    const { path, side, line } = finding;
    const file = targetHead && !notes && status === "include" ? diff.files.get(path) : undefined;
    const position =
      file && resolveDiffReviewPosition(file, line, side === "left" ? "deletions" : "additions");
    return { id, finding, file, position, status, body: editing?.id === id ? editing.body : body };
  });
  const selected = rows.filter((row) => row.status === "include");
  const previewComments = () =>
    selected.map(({ id, finding: { path, side, line }, body }) => ({
      id,
      path,
      side,
      line,
      body,
    }));
  const submissions = selected.flatMap(({ id, finding, position, body }) =>
    position && body.trim() && body.length <= 65_536
      ? [{ id, comment: { path: finding.path, position, body } }]
      : [],
  );
  const update = (id: string, change: typeof Change.Type) =>
    save({ ...drafts, changes: { ...drafts.changes, [id]: change } });

  const ready = !blocked && selected.length > 0 && submissions.length === selected.length;
  const canPost = ready && (!changed || preview?.confirmedHead === targetHead);
  async function publish() {
    if (!preview || !targetHead || registry.get(pending) || !canPost || drafts.posted) return;
    // The preview is a snapshot. Another window may have changed or posted it since then.
    const latest = readLocalStorageValue(storageKey, initial, Session);
    if (
      JSON.stringify(latest) !== JSON.stringify(saved) ||
      JSON.stringify(preview.comments) !== JSON.stringify(previewComments())
    ) {
      setError(gt`The drafts changed. Preview them again before posting.`);
      setPreview(null);
      return;
    }
    // Navigation must not release this lock while the PR host is processing a submission.
    const release = registry.mount(pending);
    registry.set(pending, true);
    setEditing(null);
    await postComments(submissions, targetHead).finally(() => {
      registry.set(pending, false);
      release();
      setPreview(null);
    });
  }

  async function postComments(confirmed: Submission[], expectedHeadSha: string) {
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
          expectedHeadSha,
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

  const warning = (blocked || changed) && (
    <div
      role={detail.error || diff.error ? "alert" : "status"}
      className="my-2 flex items-center gap-2 text-xs text-muted-foreground"
    >
      {blocked ?? (
        <span className="text-warning-foreground">
          {gt`Reviewed commit`} <code>{reviewed.slice(0, 12)}</code> → {gt`Current`}{" "}
          <code>{head?.slice(0, 12)}</code>
        </span>
      )}
      {(detail.error || diff.error) && (
        <Button
          variant="outline"
          size="xs"
          onClick={detail.error ? detail.refresh : diff.retry}
        >{gt`Retry`}</Button>
      )}
      {!detail.error &&
        !diff.error &&
        !detail.isPending &&
        pr &&
        (!sameHead || pr.state !== "open") && (
          <Button variant="ghost" size="icon-xs" aria-label={gt`Refresh`} onClick={detail.refresh}>
            <RefreshCwIcon />
          </Button>
        )}
    </div>
  );

  if (posting && !preview) {
    return <p role="status" className="py-3 text-sm text-muted-foreground">{gt`Posting…`}</p>;
  }
  if (preview && !drafts.posted) {
    const byId = new Map(selected.map((row) => [row.id, row]));
    return (
      <section className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-4 text-sm">
        <h2 className="text-base font-semibold">{gt`Post selected comments to ${{ brand }}?`}</h2>
        <div className="text-xs wrap-anywhere text-muted-foreground">
          {host}/{repository} #{number}
          {!changed && (
            <>
              {" "}
              · <code>{review.headSha.slice(0, 12)}</code>
            </>
          )}
        </div>
        {warning}
        {preview.comments.map(({ id, path, side, line, body }) => {
          const row = byId.get(id);
          return (
            <div key={id} className="space-y-2 border-t pt-3">
              <ReviewLocation entry={entry} finding={{ path, side, line }} onReveal={onReveal} />
              {changed && row?.file && row.position && (
                <Snippet file={row.file} finding={row.finding} />
              )}
              <p className="whitespace-pre-wrap wrap-anywhere">{body}</p>
              {!body.trim() ? (
                <p role="alert" className="text-xs text-warning-foreground">{gt`Add a comment…`}</p>
              ) : body.length > 65_536 ? (
                <p role="alert" className="text-xs text-warning-foreground">
                  {m(msg`Use ${{ max: 65_536 }} characters or fewer.`)}
                </p>
              ) : !blocked && !row?.position ? (
                <p
                  role="alert"
                  className="text-xs text-warning-foreground"
                >{gt`This line isn’t in the available diff. Deselect this draft to post the others.`}</p>
              ) : null}
            </div>
          );
        })}
        <p className="border-t pt-3 text-xs text-muted-foreground">{gt`These inline comments will appear under your name. This won’t approve the pull request or request changes.`}</p>
        {changed && ready && (
          <label className="flex items-center gap-2">
            <Checkbox
              checked={preview.confirmedHead === head}
              disabled={posting}
              onCheckedChange={(checked) =>
                setPreview({ ...preview, confirmedHead: checked ? head : null })
              }
            />
            {gt`I checked these comments against the current commit.`}
          </label>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={posting}
            onClick={() => setPreview(null)}
          >{gt`Edit drafts`}</Button>
          <Button size="sm" disabled={posting || !canPost} onClick={() => void publish()}>
            <SendIcon />
            {posting ? gt`Posting…` : gt`Post to ${{ brand }}`}
          </Button>
        </div>
      </section>
    );
  }
  const count = selected.length;
  const tabs = (
    <nav
      className="flex min-w-0 shrink-0 items-center gap-4 border-b px-4"
      aria-label={gt`Review agent`}
    >
      {(["chat", "drafts", "notes"] as const).map((value) => (
        <button
          key={value}
          type="button"
          className="flex h-9 min-w-0 cursor-pointer items-center gap-1 border-b-2 border-transparent text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-primary"
          aria-pressed={tab === value}
          aria-label={value === "notes" ? gt`Review notes` : undefined}
          onClick={() => setTab(value)}
        >
          <span className="truncate">
            {value === "chat"
              ? gt`Chat`
              : value === "notes"
                ? gt`Notes`
                : drafts.posted
                  ? gt`Posted`
                  : gt`Drafts`}
          </span>
          {value === "drafts" && (
            <span className="text-muted-foreground tabular-nums">
              {drafts.posted ? rows.filter((r) => r.status === "posted").length : rows.length}
            </span>
          )}
        </button>
      ))}
    </nav>
  );
  if (tab === "chat") return tabs;
  const target = reviewTarget(entry);
  const editor = (
    <section key={tab} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
      {error && (
        <p role="alert" className="my-2 text-sm text-destructive-foreground">
          {error}
        </p>
      )}
      {notes ? (
        <div className="space-y-2 py-3">
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            {gt`Reviewed commit`} <code>{review.headSha.slice(0, 12)}</code>
            {target && (
              <SharedTooltipTrigger
                label={gt`Open in browser`}
                render={
                  <a
                    href={target.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={gt`Open in browser`}
                    className="ms-auto flex size-6 items-center justify-center text-muted-foreground hover:text-foreground"
                  >
                    <ExternalLinkIcon className="size-3.5" />
                  </a>
                }
              />
            )}
          </p>
          <ReviewNotes entry={entry} notes={review.notes} />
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
                    <ReviewLocation entry={entry} finding={finding} onReveal={onReveal} />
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
    </section>
  );
  return (
    <>
      {tabs}
      {editor}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t px-4 py-2 empty:hidden">
        {!editing && !posting && (notes || !needDiff || (pr && !sameHead)) && (
          <Button variant="ghost-muted" size="compact" onClick={onReviewAgain}>
            <RefreshCwIcon />
            {gt`Review again`}
          </Button>
        )}
        {needDiff && (
          <Button
            size="compact"
            className="ms-auto"
            disabled={count === 0}
            onClick={() => {
              setError(null);
              setTab("drafts");
              setPreview({ comments: previewComments(), confirmedHead: null });
            }}
          >
            <EyeIcon />
            {gt`Preview post (${{ count }})`}
          </Button>
        )}
      </div>
    </>
  );
}
