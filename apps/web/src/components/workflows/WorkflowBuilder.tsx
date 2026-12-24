import { useAtomValue } from "@effect/atom-react";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import {
  blockFields,
  needsPullRequest,
  newWorkflowDraft,
  prepareWorkflowSave,
  prepareWorkflowStart,
  workflowDraftDirty,
  workflowDraftProblem,
  workflowLibrary,
  workflowStarters,
  type SavedWorkflow,
  type WorkflowDraft,
} from "@t3tools/client-runtime/workflow-builder";
import { workflowRunState } from "@t3tools/client-runtime/workflows";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowPlan } from "@t3tools/contracts/workflow";
import { useBlocker } from "@tanstack/react-router";
import { getMessages, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  CodeIcon,
  CopyIcon,
  FolderIcon,
  PlayIcon,
  PlusIcon,
  WorkflowIcon,
} from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { cn, isMacPlatform, randomUUID } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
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
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { BlockIcon, WorkflowCanvas } from "./WorkflowCanvas";
import { isSaveChord } from "./WorkflowDefinitionEditor.logic";
import { WorkflowsEmpty } from "./WorkflowsEmpty";

function StartDialog({
  environmentId,
  plan,
  disabled,
  onClose,
  onOpenRun,
}: {
  environmentId: EnvironmentId;
  plan: WorkflowPlan;
  disabled: boolean;
  onClose: () => void;
  onOpenRun: (id: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [input, setInput] = useState("");
  const [key, setKey] = useState(randomUUID);
  function changeInput(text: string) {
    if (error) {
      setKey(randomUUID());
      setError(null);
    }
    setInput(text);
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = useAtomCommand(serverEnvironment.startWorkflowRun, { label: "workflow start" });
  const pr = needsPullRequest(plan);
  const request = prepareWorkflowStart(plan, input, key);
  async function run() {
    if (!request || busy || disabled) return;
    setBusy(true);
    setError(null);
    const result = await start({ environmentId, input: request });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result))
        setError(atomCommandFailureMessage(result, await getMessages()));
      return;
    }
    onClose();
    onOpenRun(result.value.runId);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{plan.title}</DialogTitle>
          <DialogDescription className="break-all">{plan.project}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ol className="mb-4 space-y-2">
            {plan.steps.map((step, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- the confirmation shows one immutable, ordered version
              <li key={index} className="flex items-start gap-2 text-sm">
                <BlockIcon kind={step.kind} />
                <div className="min-w-0 self-center">
                  {blockFields(step, m).title}
                  {step.kind === "command" && (
                    <pre className="whitespace-pre-wrap break-all text-xs text-muted-foreground">
                      {step.script}
                    </pre>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <label className="block space-y-1.5 text-sm">
            <span className="block">{pr ? gt`Pull request URL` : gt`Input (optional)`}</span>
            {pr ? (
              <Input
                type="url"
                value={input}
                maxLength={16_384}
                onChange={(event) => changeInput(event.target.value)}
                disabled={busy}
              />
            ) : (
              <Textarea
                size="sm"
                rows={3}
                value={input}
                maxLength={16_384}
                onChange={(event) => changeInput(event.target.value)}
                disabled={busy}
              />
            )}
          </label>
          {pr && input.trim() && !request && (
            <p role="alert" className="mt-1 text-xs text-destructive-foreground">
              {gt`Enter a supported pull request URL.`}
            </p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">{gt`Run history stores inputs and outputs. Keep secrets out of both.`}</p>
          {error && (
            <p role="alert" className="mt-2 text-sm text-destructive-foreground">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="ghost" disabled={busy} onClick={onClose}>{gt`Cancel`}</Button>
          <Button disabled={!request || busy || disabled} onClick={() => void run()}>
            <PlayIcon />
            {gt`Start run`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export default function WorkflowBuilder({
  environmentId,
  offline,
  onOpenRun,
  onOpenCode,
}: {
  environmentId: EnvironmentId;
  offline: boolean;
  onOpenRun: (id: string) => void;
  onOpenCode: (file: string | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && !project.archivedAt,
  );
  const query = useEnvironmentQuery(
    serverEnvironment.workflowDefinition({ environmentId, input: {} }),
  );
  const live = useEnvironmentQuery(serverEnvironment.workflowsLive({ environmentId, input: {} }));
  const canSave = useAtomValue(
    serverEnvironment.saveWorkflowDefinition.permissionAtom(environmentId),
  );
  const canStart = useAtomValue(serverEnvironment.startWorkflowRun.permissionAtom(environmentId));
  const save = useAtomCommand(serverEnvironment.saveWorkflowDefinition, {
    label: "workflow builder save",
  });
  const [draft, setDraft] = useState<WorkflowDraft | null>(null);
  const [selected, setSelected] = useState<SavedWorkflow | null>(null);
  const [saving, setSaving] = useState(false);
  const [edited, setEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const definitions = query.data;
  const dirty = draft !== null && workflowDraftDirty(draft);
  const problem = draft ? workflowDraftProblem(draft, m) : null;
  const leave = async () =>
    !saving &&
    (!dirty ||
      !edited ||
      (await requestConfirmDialog(
        gt`Leave without saving? Your changes to this workflow will be lost.`,
        { variant: "destructive" },
      )) === true);
  useBlocker({
    shouldBlockFn: async () => !(await leave()),
    enableBeforeUnload: () => dirty && edited,
  });

  function edit(plan: WorkflowPlan) {
    if (!draft) return;
    setEdited(true);
    setError(null);
    setDraft({ ...draft, plan });
  }
  async function saveNow() {
    if (!draft || !definitions || !dirty || problem || saving || !canSave || offline) return;
    const next = prepareWorkflowSave(draft, definitions);
    setError(null);
    setSaving(true);
    const result = await save({ environmentId, input: next.input });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result))
        setError(atomCommandFailureMessage(result, await getMessages()));
      return;
    }
    if (result.value.changed) {
      setDraft({ saved: next.saved, plan: next.saved.plan });
      setEdited(false);
    }
    if (result.value.problems.length)
      setError(result.value.problems.map((p) => p.message).join("\n"));
  }
  const defaultRoot = projects.length === 1 ? projects[0]!.workspaceRoot : "";
  const { library, current } = workflowLibrary(definitions, projects);
  const runnable = (flow: SavedWorkflow) => !offline && canStart && current(flow);
  const create = canSave && !offline && !definitions?.single;
  const projectName = (root: string) =>
    projects.find((p) => p.workspaceRoot === root)?.title ?? root;
  const templates = workflowStarters(m);
  const message = offline
    ? gt`Not connected`
    : !canSave
      ? gt`Read-only`
      : !projects.length
        ? gt`Add a project to get started.`
        : definitions?.single
          ? gt`This server uses a single workflow file.`
          : null;

  if (!draft && !definitions) {
    return query.error ? (
      <WorkflowsEmpty title={gt`Could not read the workflow files`} description={query.error} />
    ) : (
      <p
        className="p-6 text-sm text-muted-foreground"
        role="status"
      >{gt`Loading the workflow files…`}</p>
    );
  }
  return (
    <>
      {selected && (
        <StartDialog
          environmentId={environmentId}
          plan={selected.plan}
          disabled={!runnable(selected)}
          onClose={() => setSelected(null)}
          onOpenRun={onOpenRun}
        />
      )}
      {draft ? (
        <section
          className="flex min-h-0 flex-1 flex-col"
          onKeyDown={(event) => {
            if (
              !event.defaultPrevented &&
              !event.nativeEvent.isComposing &&
              isSaveChord(event, isMacPlatform(navigator.platform))
            ) {
              event.preventDefault();
              if (!event.repeat) void saveNow();
            }
          }}
        >
          <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label={gt`Back to workflows`}
              title={gt`Back to workflows`}
              onClick={async () => {
                if (await leave()) {
                  setDraft(null);
                  setEdited(false);
                  setError(null);
                }
              }}
            >
              <ArrowLeftIcon />
            </Button>
            <div className="min-w-36 flex-1">
              <Input
                size="sm"
                aria-label={gt`Workflow name`}
                placeholder={gt`Workflow name`}
                maxLength={120}
                disabled={saving || !canSave}
                value={draft.plan.title}
                onChange={(event) => edit({ ...draft.plan, title: event.target.value })}
              />
            </div>
            <Select
              value={draft.plan.project || null}
              disabled={!canSave || saving}
              onValueChange={(project) => {
                if (project) edit({ ...draft.plan, project });
              }}
            >
              <SelectTrigger
                variant="ghost"
                size="sm"
                className="max-w-48"
                aria-label={gt`Project`}
              >
                <FolderIcon />
                <SelectValue placeholder={gt`Choose a project`}>
                  {projectName(draft.plan.project) || gt`Choose a project`}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end">
                {projects.map((project) => (
                  <SelectItem key={project.id} value={project.workspaceRoot}>
                    <div className="max-w-72">
                      <div className="truncate">{project.title}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {project.workspaceRoot}
                      </div>
                    </div>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            {draft.saved && (
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Open code`}
                title={gt`Open code`}
                disabled={saving}
                onClick={() => onOpenCode(draft.saved!.file)}
              >
                <CodeIcon />
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={!!problem || !dirty || !canSave || offline || saving}
              onClick={() => void saveNow()}
            >
              {saving ? (
                gt`Saving…`
              ) : dirty ? (
                gt`Save`
              ) : (
                <>
                  <CheckIcon />
                  {gt`Saved`}
                </>
              )}
            </Button>
            <Button
              size="sm"
              disabled={dirty || !draft.saved || !runnable(draft.saved)}
              onClick={() => setSelected(draft.saved)}
            >
              <PlayIcon />
              {gt`Run`}
            </Button>
          </div>
          {(error || message || (draft.saved && !dirty && !current(draft.saved))) && (
            <p
              role="status"
              className={cn(
                "border-b px-5 py-2 text-xs text-muted-foreground",
                error && "text-destructive-foreground",
              )}
            >
              {error ?? message ?? gt`Reopen this workflow or check that the project is available.`}
            </p>
          )}
          <WorkflowCanvas
            steps={draft.plan.steps}
            validation={error || message ? null : problem}
            disabled={saving || !canSave}
            onChange={(steps) => edit({ ...draft.plan, steps })}
          />
        </section>
      ) : (
        <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-auto">
          <div className="@container mx-auto w-full max-w-5xl space-y-8 p-5 sm:p-8">
            <section>
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="text-base font-medium">{gt`My workflows`}</h2>
                <Button
                  size="sm"
                  disabled={!create}
                  onClick={() => setDraft(newWorkflowDraft(defaultRoot))}
                >
                  <PlusIcon />
                  {gt`New workflow`}
                </Button>
              </div>
              {message && (
                <p role="status" className="mb-3 text-sm text-muted-foreground">
                  {message}
                </p>
              )}
              {library.length === 0 ? (
                <p className="text-sm text-muted-foreground">{gt`Start with a template or build a workflow from scratch.`}</p>
              ) : (
                <ul className="divide-y border-y">
                  {library.map((item) => {
                    const { plan } = item;
                    const last = live.data?.runs.find((run) => run.workflow === plan.name);
                    const status =
                      last &&
                      workflowRunState(
                        {
                          run: last,
                          children: [],
                          questions:
                            live.data?.questions.filter((q) => q.runId === last.runId) ?? [],
                        },
                        m,
                      );
                    return (
                      <li key={item.file} className="flex items-center gap-2 py-2">
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                          onClick={() => setDraft({ saved: item, plan })}
                        >
                          <WorkflowIcon className="size-4 shrink-0 text-muted-foreground" />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium">{plan.title}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {projectName(plan.project)} ·{" "}
                              {plan.steps.map((b) => blockFields(b, m).title).join(" → ")}
                            </span>
                          </span>
                        </button>
                        {last && status && (
                          <Button
                            size="compact"
                            variant="ghost-muted"
                            onClick={() => onOpenRun(last.runId)}
                          >
                            <span
                              className={cn(
                                status.tone === "input" && "text-warning-foreground",
                                status.tone === "failed" && "text-destructive-foreground",
                                status.tone === "working" && "text-primary",
                              )}
                            >
                              {status.word}
                            </span>
                            <ArrowRightIcon />
                          </Button>
                        )}
                        {create && (
                          <Button
                            variant="ghost-muted"
                            size="icon-sm"
                            aria-label={gt`Duplicate workflow`}
                            title={gt`Duplicate workflow`}
                            onClick={() =>
                              setDraft(
                                newWorkflowDraft(plan.project, {
                                  steps: plan.steps,
                                  title: gt`Copy of ${{ name: plan.title }}`.slice(0, 120),
                                }),
                              )
                            }
                          >
                            <CopyIcon />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!runnable(item)}
                          onClick={() => setSelected(item)}
                        >
                          <PlayIcon />
                          {gt`Run`}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {definitions && definitions.files.length > library.length && (
                <div className="mt-3">
                  <Button size="sm" variant="link" onClick={() => onOpenCode(null)}>
                    <CodeIcon />
                    {gt`View code definitions`}
                  </Button>
                </div>
              )}
            </section>
            {create && (
              <section>
                <h2 className="mb-3 text-sm font-medium text-muted-foreground">{gt`Templates`}</h2>
                <div className="grid gap-3 @xl:grid-cols-2">
                  {templates.map((template) => (
                    <button
                      key={template.title}
                      type="button"
                      className="group flex flex-col gap-4 rounded-xl border p-4 text-left transition-colors hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring"
                      onClick={() => setDraft(newWorkflowDraft(defaultRoot, template))}
                    >
                      <span className="flex w-full items-center gap-2">
                        {template.steps.map((step, index) => (
                          <span key={step.kind} className="flex items-center gap-2">
                            {index > 0 && (
                              <ArrowRightIcon className="size-3 text-muted-foreground" />
                            )}
                            <BlockIcon kind={step.kind} />
                          </span>
                        ))}
                        <ArrowRightIcon className="ms-auto size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                      </span>
                      <span className="space-y-1">
                        <span className="block text-sm font-medium">{template.title}</span>
                        <span className="block text-xs leading-relaxed text-muted-foreground">
                          {template.steps[0]?.kind === "audit"
                            ? gt`Audit npm or pnpm dependencies. Ask an agent to triage only when there are findings.`
                            : gt`Read a PR and confirm the rebase against its current commit.`}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </>
  );
}
