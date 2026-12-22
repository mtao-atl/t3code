import { canMoveOpenSpecTicket, isOpenSpecChange } from "@t3tools/client-runtime/implementation";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useState } from "react";
import { useProject } from "~/state/entities";
import ChatMarkdown from "../ChatMarkdown";
import { useProjectEntriesQuery, useProjectFileQuery } from "../files/projectFilesQueryState";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import type { ImplementationEntry, ImplementationSession } from "./useImplementationSessions";

type Props = {
  entry: ImplementationEntry;
  session: ImplementationSession | undefined;
  approve: ((name: string) => void) | undefined;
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

function ProposalFile({ entry, session, approve, cwd }: Props & { cwd: string }) {
  const gt = useGT();
  const [chosen, choose] = useState<string | null>(null);
  const changes = useProjectEntriesQuery(
    entry.environmentId,
    cwd,
    "openspec/changes",
    session?.messageId,
  );
  const options = (changes.data?.entries ?? []).flatMap(({ kind, path }) => {
    const name = path.slice("openspec/changes/".length);
    return kind === "directory" && isOpenSpecChange(name) ? [{ value: name, label: name }] : [];
  });
  // Older changes may have no Jira key. Never guess from an unrelated directory.
  const key = entry.key.toLowerCase();
  const matches = options.filter(
    ({ value }) => value.toLowerCase().split("-").slice(0, 2).join("-") === key,
  );
  const preferred = chosen ?? session?.change ?? (matches.length === 1 ? matches[0]?.value : null);
  const name = options.find(({ value }) => value === preferred)?.value;
  const path = name ? "openspec/changes/" + name + "/proposal.md" : null;
  const proposal = useProjectFileQuery(entry.environmentId, cwd, path, !!path);
  const pending = changes.isPending || proposal.isPending;
  const error = changes.error ?? proposal.error;
  const ready =
    !pending &&
    !error &&
    !proposal.changedOnDisk &&
    !proposal.data?.truncated &&
    !!proposal.data?.contents.trim();
  return (
    <section
      aria-label={gt`Proposal`}
      className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col px-4 py-2"
    >
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <Select items={options} value={name ?? null} onValueChange={choose}>
          <SelectTrigger
            size="compact"
            aria-label={gt`OpenSpec change`}
            className="min-w-0 max-w-full flex-1"
          >
            <SelectValue placeholder={gt`Select an OpenSpec change`} />
          </SelectTrigger>
          <SelectPopup>
            {options.map(({ value }) => (
              <SelectItem key={value} value={value}>
                {value}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Refresh proposal`}
          disabled={pending}
          onClick={() => {
            changes.refresh();
            if (path) proposal.refresh();
          }}
        >
          <RefreshIcon refreshing={pending} />
        </Button>
        {approve && session?.stage !== "apply" && (
          <Button
            size="compact"
            onClick={() => name && approve(name)}
            disabled={
              !ready ||
              !canMoveOpenSpecTicket(session?.status) ||
              (!!session && session.sequence === undefined)
            }
          >
            <CheckIcon />
            {gt`Approve and apply`}
          </Button>
        )}
      </div>
      <div key={path} className="min-h-0 flex-1 overflow-auto overscroll-contain py-2 text-sm">
        {error ? (
          <p role="alert">{error}</p>
        ) : pending ? (
          <Spinner />
        ) : !proposal.data ? (
          <p className="text-muted-foreground">
            {options.length ? gt`Select an OpenSpec change` : gt`No local proposal found.`}
          </p>
        ) : (
          <>
            {!ready && (
              <p role="alert">{gt`The proposal is incomplete or changed. Refresh before approving.`}</p>
            )}
            <ChatMarkdown
              text={proposal.data.contents}
              cwd={cwd}
              environmentId={entry.environmentId}
              threadRef={session?.threadRef}
              lineBreaks={false}
            />
          </>
        )}
      </div>
    </section>
  );
}
