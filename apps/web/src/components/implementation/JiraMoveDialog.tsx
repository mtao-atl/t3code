import { useAtomValue } from "@effect/atom-react";
import { jiraColumnMoves } from "@t3tools/client-runtime/implementation";
import { issueWriteAccess } from "@t3tools/client-runtime/issue-presentation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { JiraBoardColumn } from "@t3tools/contracts/issue";
import { useGT, useMessages } from "gt-react";
import { ArrowRightIcon } from "lucide-react";
import { useState } from "react";
import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { issuePanelReference } from "../issue/useIssueIntentPrefetch";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import type { ImplementationEntry } from "./useImplementationSessions";

export function JiraMoveDialog({
  entry,
  column,
  close,
}: {
  entry: ImplementationEntry;
  column: JiraBoardColumn;
  close: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId } = entry;
  const reference = issuePanelReference(entry);
  const query = useEnvironmentQuery(issueEnvironment.detail({ environmentId, input: reference }));
  const canWrite = useAtomValue(issueEnvironment.setState.permissionAtom(environmentId));
  const setState = useAtomCommand(issueEnvironment.setState, { reportFailure: false });
  const [selected, select] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const detail = query.data;
  const access = detail && issueWriteAccess(detail, canWrite, messages);
  const moves = jiraColumnMoves(column, access?.states ?? []);
  const move = moves.length === 1 ? moves[0] : moves.find((m) => m.value === selected);
  const from = entry.state.id;
  const error =
    failure ??
    query.error ??
    access?.blocked ??
    (detail &&
      !query.isPending &&
      (!from || detail.state.id !== from
        ? gt`This ticket changed. Refresh the board and try again.`
        : !moves.length
          ? gt`Jira has no available move to ${{ column: column.name }} for this ticket.`
          : null));

  async function confirm() {
    if (!move || !from || error || saving || query.isPending) return;
    setSaving(true);
    const result = await setState({
      environmentId,
      input: {
        ...reference,
        state: move.state,
        jiraTransition: { from, to: move.to, id: move.value },
      },
    });
    setSaving(false);
    refreshIssueLists(environmentId);
    if (result._tag === "Failure") {
      setFailure(readableFailure(squashAtomCommandFailure(result), gt`The tracker refused it.`));
      query.refresh();
      return;
    }
    close();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Move ${{ ticket: entry.displayKey }} in Jira?`}</DialogTitle>
          <DialogDescription>{entry.title}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {error ? (
            <p role="alert" className="text-sm text-error-foreground">
              {error}
            </p>
          ) : query.isPending || !detail ? (
            <Spinner />
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <bdi>{entry.state.name}</bdi>
              <ArrowRightIcon className="size-4 text-muted-foreground" />
              {moves.length === 1 ? (
                <bdi className="font-medium">{move?.label}</bdi>
              ) : (
                <Select items={moves} value={selected} onValueChange={select} disabled={saving}>
                  <SelectTrigger aria-label={gt`Status`} className="w-auto max-w-full">
                    <SelectValue placeholder={column.name} />
                  </SelectTrigger>
                  <SelectPopup>
                    {moves.map(({ value, label }) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              )}
            </div>
          )}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" disabled={saving} onClick={close}>{gt`Cancel`}</Button>
          <Button
            disabled={!!error || query.isPending || !move || saving}
            onClick={() => void confirm()}
          >
            {saving && <Spinner />}
            {gt`Move`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
