import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowDefinitionFiles, WorkflowPlan } from "@t3tools/contracts/workflow";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg, type M } from "gt-i18n";

import { atomCommandFailureMessage, runAtomCommand } from "./state/runtime.ts";
import type { createServerEnvironmentAtoms } from "./state/server.ts";
import {
  blockFields,
  blockTitles,
  moveWorkflowBlock,
  needsPullRequest,
  newWorkflowDraft,
  prepareWorkflowSave,
  prepareWorkflowStart,
  workflowBlocks,
  workflowDraftDirty,
  workflowDraftProblem,
  workflowLibrary,
  workflowStarters,
  type SavedWorkflow,
  type WorkflowDraft,
} from "./workflowBuilder.ts";

export interface MobileWorkflowEditor {
  readonly draft?: WorkflowDraft;
  readonly selected?: number;
  readonly picker?: "project" | "step" | "discard";
  readonly start?: {
    readonly workflow: SavedWorkflow;
    readonly input: string;
    readonly key: string;
  };
  readonly busy?: boolean;
  readonly error?: string;
}

interface Action {
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly tone?: "primary" | "secondary" | "danger" | "text";
}
type Row = { readonly key: string } & (
  | { readonly type: "note"; readonly text: string }
  | { readonly type: "actions"; readonly items: readonly Action[] }
  | {
      readonly type: "field";
      readonly label: string;
      readonly value: string;
      readonly multiline?: boolean;
      readonly change: (text: string) => void;
    }
);

// Both native clients use the same compact, single-column editor, with their own input controls.
export function mobileWorkflowRows(options: {
  state: MobileWorkflowEditor;
  update: (state: MobileWorkflowEditor) => void;
  openRun: (id: string, title: string) => void;
  id: () => string;
  environmentId: EnvironmentId;
  definitions: WorkflowDefinitionFiles;
  projects: readonly { workspaceRoot: string; title: string }[];
  canSave: boolean;
  canRun: boolean;
  registry: AtomRegistry.AtomRegistry;
  server: Pick<
    ReturnType<typeof createServerEnvironmentAtoms>,
    "saveWorkflowDefinition" | "startWorkflowRun"
  >;
  m: M;
}): Row[] {
  const {
    state,
    update,
    openRun,
    id,
    environmentId,
    definitions,
    projects,
    canSave,
    canRun,
    registry,
    server,
    m,
  } = options;
  const { draft, start } = state;
  const rows: Row[] = [];
  const note = (key: string, text: string) => rows.push({ key, type: "note", text });
  const actions = (key: string, ...items: Action[]) => rows.push({ key, type: "actions", items });
  const { library, current } = workflowLibrary(definitions, projects);
  const runnable = (workflow: SavedWorkflow) => canRun && current(workflow);
  const showRun = (workflow: SavedWorkflow): Action => ({
    label: m(msg("Run")),
    disabled: !runnable(workflow),
    tone: "primary",
    onPress: () => update({ ...state, start: { workflow, input: "", key: id() } }),
  });
  if (state.error) note("error", state.error);
  if (start) {
    const { plan } = start.workflow;
    const pr = needsPullRequest(plan);
    const request = prepareWorkflowStart(plan, start.input, start.key);
    note("title", `${plan.title} · ${plan.project}`);
    note(
      "steps",
      plan.steps
        .map((step) => (step.kind === "command" ? step.script : m(blockTitles[step.kind])))
        .join(" → "),
    );
    rows.push({
      key: "input",
      type: "field",
      label: pr ? m(msg("Pull request URL")) : m(msg("Input (optional)")),
      multiline: !pr,
      value: start.input,
      change: (input) =>
        update({
          ...(draft ? { draft } : {}),
          start: { ...start, input, key: state.error ? id() : start.key },
        }),
    });
    if (pr && start.input.trim() && !request)
      note("invalid", m(msg("Enter a supported pull request URL.")));
    note("history", m(msg("Run history stores inputs and outputs. Keep secrets out of both.")));
    actions(
      "run",
      { label: m(msg("Cancel")), onPress: () => update(draft ? { draft } : {}) },
      {
        label: m(msg("Start run")),
        tone: "primary",
        disabled: !runnable(start.workflow) || !request,
        onPress: async () => {
          if (!request || !runnable(start.workflow)) return;
          update({ ...state, busy: true });
          const result = await runAtomCommand(registry, server.startWorkflowRun, {
            environmentId,
            input: request,
          });
          if (result._tag === "Failure")
            return update({ ...state, error: atomCommandFailureMessage(result, m) });
          update({});
          openRun(result.value.runId, plan.title);
        },
      },
    );
    return rows;
  }
  if (!draft) {
    note("library", m(msg("My workflows")));
    for (const saved of library) {
      note(saved.file, `${saved.plan.title} · ${saved.plan.project}`);
      actions(
        `edit:${saved.file}`,
        { label: m(msg("Edit")), onPress: () => update({ draft: { saved, plan: saved.plan } }) },
        showRun(saved),
      );
    }
    if (!canSave || definitions.single || projects.length === 0) {
      note(
        "disabled",
        !canSave
          ? m(msg("Read-only"))
          : definitions.single
            ? m(msg("This server uses a single workflow file."))
            : m(msg("Add a project to get started.")),
      );
      return rows;
    }
    const root = projects.length === 1 ? projects[0]!.workspaceRoot : "";
    actions("new", {
      label: m(msg("New workflow")),
      tone: "primary",
      onPress: () => update({ draft: newWorkflowDraft(root) }),
    });
    note("templates", m(msg("Templates")));
    for (const starter of workflowStarters(m))
      actions(starter.title, {
        label: starter.title,
        onPress: () => update({ draft: newWorkflowDraft(root, starter) }),
      });
    return rows;
  }

  const { plan, saved } = draft;
  const selected = state.selected ?? 0;
  const block = plan.steps[selected];
  const dirty = workflowDraftDirty(draft);
  const problem = workflowDraftProblem(draft, m);
  const edit = (change: Partial<WorkflowPlan>, index = selected) =>
    update({ draft: { saved, plan: { ...plan, ...change } }, selected: index });
  actions("back", {
    label: m(msg("Back to workflows")),
    tone: "text",
    onPress: () => update(dirty ? { draft, picker: "discard" } : {}),
  });
  if (state.picker === "discard") {
    actions(
      "discard",
      { label: m(msg("Discard changes")), tone: "danger", onPress: () => update({}) },
      { label: m(msg("Cancel")), onPress: () => update({ draft, selected }) },
    );
    return rows;
  }
  rows.push({
    type: "field",
    key: "title",
    label: m(msg("Workflow name")),
    value: plan.title,
    change: (title) => edit({ title }),
  });
  actions("project", {
    label:
      projects.find((p) => p.workspaceRoot === plan.project)?.title ?? m(msg("Choose a project")),
    onPress: () => update({ draft, selected, picker: "project" }),
  });
  if (state.picker === "project") {
    for (const project of projects)
      actions(project.workspaceRoot, {
        label: project.workspaceRoot,
        onPress: () => edit({ project: project.workspaceRoot }),
      });
    actions("cancel", { label: m(msg("Cancel")), onPress: () => update({ draft, selected }) });
    return rows;
  }
  note("manual", m(msg("Manual start")));
  for (const [index, step] of plan.steps.entries()) {
    const label = `${index + 1}. ${m(blockTitles[step.kind])}`;
    actions(label, {
      label,
      tone: index === selected ? "primary" : "secondary",
      onPress: () => update({ draft, selected: index }),
    });
    if (index !== selected || !block) continue;
    const { help, values, options: choices } = blockFields(block, m);
    const setStep = (next: typeof block) =>
      edit({ steps: plan.steps.map((item, i) => (i === index ? next : item)) });
    if (choices.length)
      actions(
        "options",
        ...choices.map((choice): Action => ({
          label: choice.label,
          tone: choice.selected ? "primary" : "secondary",
          onPress: () => setStep(choice.step),
        })),
      );
    if (values)
      rows.push({
        key: `field:${label}`,
        type: "field",
        label: values.label,
        value: values.value,
        multiline: true,
        change: (text) => setStep(values.update(text)),
      });
    note("help", help);
    const move = (to: number) => edit({ steps: moveWorkflowBlock(plan.steps, index, to) }, to);
    actions(
      "move",
      { label: m(msg("Move step up")), disabled: index === 0, onPress: () => move(index - 1) },
      {
        label: m(msg("Move step down")),
        disabled: index === plan.steps.length - 1,
        onPress: () => move(index + 1),
      },
      {
        label: m(msg("Remove step")),
        tone: "danger",
        onPress: () =>
          edit({ steps: plan.steps.filter((_, i) => i !== index) }, Math.max(0, index - 1)),
      },
    );
  }
  if (state.picker === "step") {
    for (const next of Object.values(workflowBlocks)) {
      if (next.kind === "findings" && plan.steps.at(-1)?.kind !== "audit") continue;
      actions(`add:${next.kind}`, {
        label: m(blockTitles[next.kind]),
        onPress: () => edit({ steps: [...plan.steps, next] }, plan.steps.length),
      });
    }
    actions("cancel", { label: m(msg("Cancel")), onPress: () => update({ draft, selected }) });
    return rows;
  }
  actions("add", {
    label: m(msg("Add step")),
    disabled: plan.steps.length >= 64,
    onPress: () => update({ draft, selected, picker: "step" }),
  });
  if (problem) note("problem", problem);
  actions(
    "save",
    {
      label: m(msg("Save")),
      disabled: !dirty || !!problem || !canSave,
      tone: "primary",
      onPress: async () => {
        const next = prepareWorkflowSave(draft, definitions);
        update({ ...state, busy: true });
        const result = await runAtomCommand(registry, server.saveWorkflowDefinition, {
          environmentId,
          input: next.input,
        });
        if (result._tag === "Failure")
          return update({ ...state, error: atomCommandFailureMessage(result, m) });
        update({
          draft: result.value.changed ? { saved: next.saved, plan: next.saved.plan } : draft,
          selected,
          error: result.value.problems.map((p) => p.message).join("\n"),
        });
      },
    },
    ...(saved && !dirty ? [showRun(saved)] : []),
  );
  return rows;
}
