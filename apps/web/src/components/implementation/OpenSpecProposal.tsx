import { canMoveOpenSpecTicket, isOpenSpecChange } from "@t3tools/client-runtime/implementation";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { resolveWorkspaceFilePath } from "@t3tools/shared/path";
import { useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, PanelLeftIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useTheme } from "~/hooks/useTheme";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { useProject } from "~/state/entities";
import ChatMarkdown from "../ChatMarkdown";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { ReviewActionButton } from "../codeReview/ReviewActionButton";
import { fileMarkdownBaseDir } from "../files/FileMarkdownPreview";
import { fileBreadcrumbChildren, type FileBreadcrumbChild } from "../files/filePath";
import { isMarkdownPreviewFile } from "../files/filePreviewMode";
import { useProjectEntriesQuery, useProjectFileQuery } from "../files/projectFilesQueryState";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { RefreshIcon } from "../ui/refresh-icon";
import { Spinner } from "../ui/spinner";
import type { ImplementationEntry, ImplementationSession } from "./useImplementationSessions";

const AttachmentFilePreview = lazy(() =>
  import("../files/AttachmentFilePreview").then(({ AttachmentFilePreview }) => ({
    default: AttachmentFilePreview,
  })),
);
const documents = ["proposal.md", "design.md", "tasks.md", "specs"];
function fileRank(label: string) {
  const rank = documents.indexOf(label);
  return rank < 0 ? documents.length : rank;
}

type Props = {
  entry: ImplementationEntry;
  session: ImplementationSession | undefined;
  approve: ((name: string) => void) | undefined;
  selected: string | null;
  selectFile: (path: string | null) => void;
};

export function OpenSpecProposal(props: Props) {
  const gt = useGT();
  const project = useProject(props.entry);
  return project ? (
    <ProposalFile {...props} cwd={project.workspaceRoot} />
  ) : (
    <p className="p-4 text-sm text-muted-foreground">{gt`Project unavailable`}</p>
  );
}

function ProposalFile({
  entry,
  session,
  approve,
  cwd,
  selected,
  selectFile,
}: Props & { cwd: string }) {
  const gt = useGT();
  const [chosen, choose] = useState<string | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const treeOpen = narrow ? drawer : !collapsed;
  const [revision, setRevision] = useState(0);
  const archived = session?.stage === "archive" && session.status === "finished";
  const base = archived ? "openspec/changes/archive" : "openspec/changes";
  const mutation = (session?.messageId ?? "") + ":" + revision;
  const changes = useProjectEntriesQuery(entry.environmentId, cwd, base, mutation);
  const options = fileBreadcrumbChildren(changes.data?.entries ?? [], base).flatMap(
    ({ kind, label }) => {
      return kind === "directory" && isOpenSpecChange(label) ? [{ value: label, label }] : [];
    },
  );
  // Older changes may have no Jira key. Never guess from an unrelated directory.
  const key = entry.key.toLowerCase();
  const matches = options.filter(({ value }) => {
    const slug = archived ? value.replace(/^\d{4}-\d{2}-\d{2}-/, "") : value;
    return session?.change
      ? slug === session.change
      : slug.toLowerCase() === key || slug.toLowerCase().startsWith(key + "-");
  });
  const preferred = chosen ?? (matches.length === 1 ? matches[0]?.value : null);
  const name = options.find(({ value }) => value === preferred)?.value;
  const root = name ? base + "/" + name : base;
  const files = useProjectEntriesQuery(entry.environmentId, cwd, root, mutation);
  const entries = fileBreadcrumbChildren(name ? (files.data?.entries ?? []) : [], root).toSorted(
    (a, b) => fileRank(a.label) - fileRank(b.label),
  );
  const path = selected?.startsWith(root + "/")
    ? selected
    : (entries.find((item) => item.kind === "file")?.path ?? null);
  const relative = path?.slice(root.length + 1);
  const isProposal = relative === "proposal.md";
  const markdown = !!path && isMarkdownPreviewFile(path);
  const preview =
    path && !markdown && !["text", "unsupported"].includes(filePreviewKind({ name: path }));
  const file = useProjectFileQuery(entry.environmentId, cwd, path, !!path && !preview);
  const pending = changes.isPending || files.isPending || file.isPending;
  const error = changes.error ?? files.error ?? file.error;
  const ready =
    !pending &&
    !error &&
    !file.changedOnDisk &&
    !file.data?.truncated &&
    !!file.data?.contents.trim();
  return (
    <section
      aria-label={gt`Proposal`}
      className="flex min-h-0 w-full flex-1 flex-col"
      ref={(node) => {
        if (!node) return;
        const measure = () => setNarrow(node.clientWidth < 500);
        measure();
        return observeResize(node, measure);
      }}
    >
      <div className="flex shrink-0 items-center gap-1 border-b px-3 pb-2">
        <ReviewActionButton
          label={treeOpen ? gt`Hide file tree` : gt`Show file tree`}
          aria-expanded={treeOpen}
          onClick={() => (narrow ? setDrawer(!drawer) : setCollapsed(!collapsed))}
        >
          <PanelLeftIcon />
        </ReviewActionButton>
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="ghost"
                size="compact"
                className="min-w-0"
                aria-label={gt`OpenSpec change`}
                disabled={!options.length}
              />
            }
          >
            <span className="truncate">{name ?? gt`Select an OpenSpec change`}</span>
            <ChevronDownIcon className="text-muted-foreground" />
          </MenuTrigger>
          <MenuPopup align="start" className="max-w-[min(28rem,85vw)]">
            <MenuRadioGroup
              value={name ?? ""}
              onValueChange={(value) => {
                choose(value);
                selectFile(null);
                setDrawer(false);
              }}
            >
              {options.map(({ value }) => (
                <MenuRadioItem key={value} value={value} closeOnClick>
                  <span className="truncate">{value}</span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
        <ReviewActionButton
          label={gt`Refresh proposal`}
          className="ms-auto"
          disabled={pending}
          onClick={() => {
            setRevision(revision + 1);
            if (path && !preview) file.refresh();
          }}
        >
          <RefreshIcon refreshing={pending} />
        </ReviewActionButton>
        {approve && isProposal && !archived && session?.stage !== "apply" && (
          <Button
            variant="ghost"
            size="compact"
            onClick={() => name && approve(name)}
            disabled={
              !ready ||
              !canMoveOpenSpecTicket(session?.status) ||
              (!!session && session.sequence === undefined)
            }
          >
            <CheckIcon className="text-success-foreground" />
            {gt`Approve and apply`}
          </Button>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1">
        {treeOpen && (
          <nav
            aria-label={gt`Files`}
            className={cn(
              "w-[clamp(10rem,26%,14rem)] shrink-0 overflow-auto overscroll-contain border-e bg-background p-2",
              narrow && "absolute inset-y-0 start-0 z-10 w-52 max-w-full shadow-lg",
            )}
          >
            <ChangeTree
              key={root}
              entries={entries}
              cwd={cwd}
              environmentId={entry.environmentId}
              path={path}
              mutation={mutation}
              open={(file) => {
                selectFile(file);
                setDrawer(false);
              }}
            />
          </nav>
        )}
        <div
          key={path}
          className="mx-auto min-w-0 max-w-4xl flex-1 overflow-auto overscroll-contain p-4 text-sm"
          onClick={() => {
            if (narrow) setDrawer(false);
          }}
        >
          {relative?.includes("/") && (
            <p className="mb-2 font-mono text-xs wrap-anywhere text-muted-foreground">{relative}</p>
          )}
          {error ? (
            <p role="alert">{error}</p>
          ) : pending ? (
            <Spinner />
          ) : !name ? (
            <p className="text-muted-foreground">
              {options.length ? gt`Select an OpenSpec change` : gt`No local proposal found.`}
            </p>
          ) : !path ? (
            <p className="text-muted-foreground">
              {entries.length ? gt`Select a file` : gt`This folder is empty.`}
            </p>
          ) : preview ? (
            <Suspense fallback={<Spinner />}>
              <AttachmentFilePreview
                key={revision}
                name={relative!}
                mimeType="application/octet-stream"
                sizeBytes={0}
                asset={{
                  environmentId: entry.environmentId,
                  resource: session
                    ? {
                        _tag: "media-file",
                        threadId: session.threadRef.threadId,
                        path: resolveWorkspaceFilePath(path, cwd),
                      }
                    : {
                        _tag: "draft-workspace-file",
                        cwd,
                        path: resolveWorkspaceFilePath(path, cwd),
                      },
                }}
                origin={name}
              />
            </Suspense>
          ) : (
            file.data && (
              <>
                {isProposal && !ready && (
                  <p role="alert">{gt`The proposal is incomplete or changed. Refresh before approving.`}</p>
                )}
                {markdown ? (
                  <ChatMarkdown
                    text={file.data.contents}
                    cwd={cwd}
                    imageBaseDir={fileMarkdownBaseDir(cwd, path)}
                    environmentId={entry.environmentId}
                    threadRef={session?.threadRef}
                    lineBreaks={false}
                  />
                ) : (
                  <pre className="font-mono text-xs whitespace-pre-wrap">{file.data.contents}</pre>
                )}
              </>
            )
          )}
        </div>
      </div>
    </section>
  );
}

type TreeProps = {
  environmentId: ImplementationEntry["environmentId"];
  cwd: string;
  mutation: string;
  path: string | null;
  open: (path: string) => void;
};

const rowStyle =
  "flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-start text-xs text-muted-foreground hover:bg-accent hover:text-foreground";

function ChangeTree({ entries, ...tree }: TreeProps & { entries: readonly FileBreadcrumbChild[] }) {
  const { resolvedTheme } = useTheme();
  return (
    <ul className="space-y-0.5">
      {entries.map((item) => (
        <li key={item.path}>
          {item.kind === "directory" ? (
            <ChangeFolder folder={item} {...tree} />
          ) : (
            <button
              type="button"
              aria-current={tree.path === item.path ? "page" : undefined}
              className={cn(
                rowStyle,
                tree.path === item.path && "bg-accent font-medium text-foreground",
              )}
              onClick={() => tree.open(item.path)}
            >
              <PierreEntryIcon
                pathValue={item.path}
                kind="file"
                theme={resolvedTheme}
                className="size-3.5"
              />
              <span className="truncate">{item.label}</span>
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function ChangeFolder({ folder, ...tree }: TreeProps & { folder: FileBreadcrumbChild }) {
  const [expanded, setExpanded] = useState(
    folder.label === "specs" || !!tree.path?.startsWith(folder.path + "/"),
  );
  return (
    <>
      <button
        type="button"
        aria-expanded={expanded}
        className={rowStyle}
        onClick={() => setExpanded(!expanded)}
      >
        <ChevronRightIcon className={cn("size-3.5 shrink-0", expanded && "rotate-90")} />
        <span className="truncate">{folder.label}</span>
      </button>
      {expanded && (
        <div className="ms-3 border-s ps-1">
          <ChangeFolderContents directory={folder.path} {...tree} />
        </div>
      )}
    </>
  );
}

function ChangeFolderContents({ directory, ...tree }: TreeProps & { directory: string }) {
  const gt = useGT();
  const query = useProjectEntriesQuery(tree.environmentId, tree.cwd, directory, tree.mutation);
  if (query.error)
    return (
      <p role="alert" className="text-xs wrap-anywhere text-error-foreground">
        {query.error}
      </p>
    );
  if (query.isPending && !query.data) return <Spinner size="sm" />;
  const entries = fileBreadcrumbChildren(query.data?.entries ?? [], directory);
  return entries.length ? (
    <ChangeTree entries={entries} {...tree} />
  ) : (
    <p className="p-1 text-xs text-muted-foreground">{gt`This folder is empty.`}</p>
  );
}
