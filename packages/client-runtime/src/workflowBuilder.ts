import {
  WorkflowPlan,
  WorkflowRunStartInput,
  type WorkflowBlock,
  type WorkflowDefinitionFile,
  type WorkflowDefinitionFiles,
} from "@t3tools/contracts";
import { isWebUrl } from "@t3tools/shared/url";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg, type M } from "gt-i18n";

import { sourceControlClients } from "./sourceControlClients.ts";

export type BlockKind = WorkflowBlock["kind"];
export const workflowBlocks = {
  command: { kind: "command", script: "" },
  audit: { kind: "audit", manager: "npm" },
  findings: { kind: "findings" },
  condition: { kind: "condition", test: "contains", text: "" },
  readPr: { kind: "readPr" },
  rebase: { kind: "rebase" },
  approval: { kind: "approval", question: "" },
  agent: { kind: "agent", mode: "plan", prompt: "" },
} as const satisfies Record<BlockKind, WorkflowBlock>;

export const blockTitles = {
  command: msg("Run command"),
  audit: msg("Dependency audit"),
  findings: msg("Only with findings"),
  condition: msg("Filter output"),
  readPr: msg("Read pull request"),
  rebase: msg("Rebase pull request"),
  approval: msg("Ask for approval"),
  agent: msg("Run agent"),
} satisfies Record<BlockKind, string>;

const blockHelp = {
  command: msg(
    "Runs in the project folder. Read the input from T3_INPUT and the previous output from T3_PREVIOUS. A nonzero exit pauses the run.",
  ),
  audit: msg(
    "Check this project’s dependencies against the package registry. Requires a matching lockfile.",
  ),
  findings: msg(
    "Continue only when the preceding audit finds vulnerabilities. Otherwise finish with its report.",
  ),
  condition: msg(
    "Test the previous output or the initial input. If it doesn’t match, finish here.",
  ),
  readPr: msg(
    "Read the PR title, branches, head commit, checks and merge status from the URL supplied at run time.",
  ),
  rebase: msg(
    "Read the PR, ask for approval, then rebase onto its target branch. Stop if the branch or commit changes.",
  ),
  approval: msg(
    "Show the previous output and wait in Needs you. Continue passes the output to the next step.",
  ),
  agent: msg(
    "The agent receives the initial input and the previous output. Its reply goes to the next step.",
  ),
};

export function blockFields(block: WorkflowBlock, m: M) {
  const base = { title: m(blockTitles[block.kind]), help: m(blockHelp[block.kind]) };
  const values: { label: string; value: string; update: (text: string) => WorkflowBlock } | null =
    block.kind === "agent"
      ? {
          label: m(msg("Instructions")),
          value: block.prompt,
          update: (prompt) => ({ ...block, prompt }),
        }
      : block.kind === "command"
        ? {
            label: m(msg("Shell script")),
            value: block.script,
            update: (script) => ({ ...block, script }),
          }
        : block.kind === "approval"
          ? {
              label: m(msg("Question")),
              value: block.question,
              update: (question) => ({ ...block, question }),
            }
          : block.kind === "condition"
            ? {
                label: m(msg("Text to match")),
                value: block.text,
                update: (text) => ({ ...block, text }),
              }
            : null;
  const options: ReadonlyArray<{ label: string; selected: boolean; step: WorkflowBlock }> =
    block.kind === "agent"
      ? [
          {
            label: m(msg("Plan")),
            selected: block.mode === "plan",
            step: { ...block, mode: "plan" },
          },
          {
            label: m(msg("Act")),
            selected: block.mode === "default",
            step: { ...block, mode: "default" },
          },
        ]
      : block.kind === "audit"
        ? (["npm", "pnpm"] as const).map((manager) => ({
            label: manager,
            selected: block.manager === manager,
            step: { ...block, manager },
          }))
        : block.kind === "condition"
          ? [
              {
                label: m(msg("Contains")),
                selected: block.test === "contains",
                step: { ...block, test: "contains" },
              },
              {
                label: m(msg("Excludes")),
                selected: block.test === "excludes",
                step: { ...block, test: "excludes" },
              },
            ]
          : [];
  return { ...base, values, options };
}

export const needsPullRequest = (plan: WorkflowPlan) =>
  plan.steps.some(({ kind }) => kind === "readPr" || kind === "rebase");

const isStartInput = Schema.is(WorkflowRunStartInput);

export function prepareWorkflowStart(plan: WorkflowPlan, input: string, idempotencyKey: string) {
  const pr = needsPullRequest(plan);
  const value = pr ? input.trim() : input;
  if (pr && (!isWebUrl(value) || !sourceControlClients.parseChangeRequestUrl(value))) return null;
  const start = {
    workflow: plan.name,
    version: plan.version,
    payload: { input: value },
    idempotencyKey,
  };
  return isStartInput(start) ? start : null;
}

export const workflowStarters = (m: M) => [
  {
    title: m(msg("Check vulnerabilities")),
    steps: [
      workflowBlocks.audit,
      workflowBlocks.findings,
      {
        ...workflowBlocks.agent,
        prompt: m(
          msg(
            "Summarize the affected dependencies by severity and recommend the smallest safe upgrades. Do not edit files.",
          ),
        ),
      },
    ],
  },
  {
    title: m(blockTitles.rebase),
    steps: [workflowBlocks.rebase],
  },
];

export interface SavedWorkflow {
  readonly file: string;
  readonly source: string;
  readonly plan: WorkflowPlan;
}

export interface WorkflowDraft {
  readonly saved: SavedWorkflow | null;
  readonly plan: WorkflowPlan;
}

const prefix = "export default T3.flow(";
const suffix = ");";
const decodePlan = Schema.decodeUnknownOption(Schema.fromJsonString(WorkflowPlan), {
  onExcessProperty: "error",
});

// Never execute, rewrite or guess at hand-written TypeScript. Only open a single, active plan.
function readWorkflow(file: WorkflowDefinitionFile): SavedWorkflow[] {
  const source = file.source.trim();
  if (file.problems.length || !source.startsWith(prefix) || !source.endsWith(suffix)) return [];
  const plan = Option.getOrNull(decodePlan(source.slice(prefix.length, -suffix.length)));
  if (!plan || file.workflows.length !== 1 || file.workflows[0] !== `${plan.name}@${plan.version}`)
    return [];
  return [{ file: file.name, source: file.source, plan }];
}

export function workflowLibrary(
  definitions: WorkflowDefinitionFiles | null,
  projects: readonly { workspaceRoot: string }[],
) {
  const library = definitions?.files.flatMap(readWorkflow) ?? [];
  const sources = new Map(library.map(({ file, source }) => [file, source]));
  const roots = new Set(projects.map((p) => p.workspaceRoot));
  const current = (flow: SavedWorkflow) =>
    sources.get(flow.file) === flow.source && roots.has(flow.plan.project);
  return { library, current };
}

export function newWorkflowDraft(
  project: string,
  starter?: Pick<WorkflowPlan, "title" | "steps">,
): WorkflowDraft {
  return {
    saved: null,
    plan: {
      name: "",
      version: 1,
      project,
      title: starter?.title ?? "",
      steps: starter?.steps ?? [],
    },
  };
}

export function workflowDraftDirty({ saved, plan }: WorkflowDraft) {
  return saved === null || JSON.stringify(saved.plan) !== JSON.stringify(plan);
}

export function workflowDraftProblem({ plan }: WorkflowDraft, m: M): string | null {
  if (!plan.title.trim()) return m(msg("Name your workflow."));
  if (plan.title.trim().length > 120) return m(msg("Use at most 120 characters for the name."));
  if (!plan.project) return m(msg("Choose a project."));
  if (plan.steps.length === 0) return m(msg("Add at least one step."));
  for (const [index, block] of plan.steps.entries()) {
    if (block.kind === "findings" && plan.steps[index - 1]?.kind !== "audit") {
      return m(msg("Place the findings filter directly after a dependency audit."));
    }
    const value = blockFields(block, m).values?.value;
    if (value?.trim() === "" || (value && value.length > 16_384)) {
      return m(msg`Finish configuring step ${{ number: index + 1 }}.`);
    }
  }
  return null;
}

export function moveWorkflowBlock(steps: readonly WorkflowBlock[], from: number, to: number) {
  if (!steps[from] || !steps[to] || from === to) return steps;
  const moved = [...steps];
  moved.splice(from, 1);
  moved.splice(to, 0, steps[from]);
  return moved;
}

/** Keep the engine identity on rename. A copy gets its own file and starts at version one. */
export function prepareWorkflowSave(draft: WorkflowDraft, definitions: WorkflowDefinitionFiles) {
  const { saved } = draft;
  const title = draft.plan.title.trim();
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "")
    .slice(0, 60);
  const stem = /^[a-z]/u.test(base) ? base : base ? `flow-${base}` : "flow";
  let name = saved?.plan.name ?? stem;
  if (!saved) {
    const taken = new Set(
      definitions.files.flatMap((item) => [
        item.name,
        ...item.workflows.map((id) => id.split("@")[0]),
      ]),
    );
    for (let i = 2; taken.has(`${name}.ts`) || taken.has(name); i++) name = `${stem}-${i}`;
  }
  const plan = { ...draft.plan, title, name, version: (saved?.plan.version ?? 0) + 1 };
  const source = `${prefix}${JSON.stringify(plan, null, 2)}${suffix}\n`;
  const file = saved?.file ?? `${name}.ts`;
  return {
    saved: { file, source, plan },
    input: { name: file, source, expectedSource: saved?.source ?? null },
  };
}
