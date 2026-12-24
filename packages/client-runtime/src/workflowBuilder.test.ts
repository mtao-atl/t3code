import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WorkflowDefinitionFiles } from "@t3tools/contracts/workflow";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { mobileWorkflowRows, type MobileWorkflowEditor } from "./mobileWorkflowBuilder.ts";
import {
  moveWorkflowBlock,
  newWorkflowDraft,
  prepareWorkflowSave,
  prepareWorkflowStart,
  workflowBlocks,
  workflowDraftDirty,
  workflowDraftProblem,
  workflowLibrary,
  workflowStarters,
  type SavedWorkflow,
} from "./workflowBuilder.ts";

const projects = [{ title: "Demo", workspaceRoot: "/project" }];
const files = (...plans: SavedWorkflow[]): WorkflowDefinitionFiles => ({
  directory: "/workflows",
  files: plans.map(({ file, source, plan }) => ({
    name: file,
    source,
    workflows: [`${plan.name}@${plan.version}`],
    problems: [],
  })),
  single: false,
  revision: 1,
  problems: [],
  problem: null,
});

describe("visual workflows", () => {
  it("round-trips untrusted text as data and refuses to edit code or inactive definitions", () => {
    const prompt = 'Use `${input}`\n"); throw new Error("literal"); //';
    const { saved } = prepareWorkflowSave(
      newWorkflowDraft("/project", {
        title: "  2 checks  ",
        steps: [{ ...workflowBlocks.agent, prompt }],
      }),
      files(),
    );
    const first = files(saved);
    expect(saved.file).toBe("flow-2-checks.ts");
    expect(workflowLibrary(first, projects).library).toEqual([saved]);
    expect(workflowLibrary(first, projects).current(saved)).toBe(true);
    expect(workflowLibrary(first, []).current(saved)).toBe(false);
    const file = first.files[0]!;
    for (const changed of [
      { source: `doSomething();\n${saved.source}` },
      { source: saved.source.replace('"mode": "plan"', '"mode": "plan", "extra": true') },
      { workflows: ["flow-2-checks@2"] },
      { workflows: ["flow-2-checks@1", "other@1"] },
      { problems: [{ message: "conflict" }] },
    ]) {
      const definitions = { ...first, files: [{ ...file, ...changed }] };
      expect(workflowLibrary(definitions, projects).library).toEqual([]);
    }
  });

  it("keeps a stable identity on rename and creates a new file on duplicate", () => {
    const draft = newWorkflowDraft("/project", workflowStarters(mSource)[0]);
    const { saved, input } = prepareWorkflowSave(draft, files());
    expect(input.expectedSource).toBeNull();
    expect(workflowDraftDirty({ saved, plan: saved.plan })).toBe(false);
    const renamed = { saved, plan: { ...saved.plan, title: "Renamed" } };
    expect(workflowDraftDirty(renamed)).toBe(true);
    const edit = prepareWorkflowSave(renamed, files(saved));
    expect(edit.input).toMatchObject({ expectedSource: input.source, name: saved.file });
    expect(edit.saved.plan).toMatchObject({ version: 2, name: saved.plan.name });
    expect(workflowLibrary(files(edit.saved), projects).current(saved)).toBe(false);
    const copy = prepareWorkflowSave(draft, files(saved));
    expect(copy.saved.file).toBe("check-vulnerabilities-2.ts");
    expect(copy.saved.plan.version).toBe(1);
  });

  it("validates order, required fields and non-mutating moves", () => {
    const draft = newWorkflowDraft("/project", workflowStarters(mSource)[0]);
    expect(workflowDraftProblem(draft, mSource)).toBeNull();
    const steps = moveWorkflowBlock(draft.plan.steps, 2, 1);
    expect(steps[1]?.kind).toBe("agent");
    expect(draft.plan.steps[1]?.kind).toBe("findings");
    expect(moveWorkflowBlock(steps, 0, -1)).toBe(steps);
    for (const change of [
      { steps },
      { steps: [] },
      { steps: [workflowBlocks.command] },
      { title: " " },
      { project: "" },
    ]) {
      expect(
        workflowDraftProblem({ saved: null, plan: { ...draft.plan, ...change } }, mSource),
      ).toBeTruthy();
    }
  });

  it("binds starts to the exact version, keeping plain input literal and requiring a real PR URL", () => {
    const { plan } = prepareWorkflowSave(
      newWorkflowDraft("/project", workflowStarters(mSource)[1]),
      files(),
    ).saved;
    for (const input of [
      "",
      "7",
      "https://github.com/t3/demo",
      "https://example.org/",
      "file:///tmp/test",
    ]) {
      expect(prepareWorkflowStart(plan, input, "request")).toBeNull();
    }
    for (const url of [
      "https://github.com/t3/demo/pull/7",
      "https://bitbucket.org/t3/demo/pull-requests/7",
    ]) {
      expect(prepareWorkflowStart(plan, `  ${url} `, "request")).toEqual({
        workflow: plan.name,
        version: 1,
        idempotencyKey: "request",
        payload: { input: url },
      });
    }
    const plain = { ...plan, steps: [workflowBlocks.audit] };
    expect(prepareWorkflowStart(plain, " $HOME\n", "key")?.payload.input).toBe(" $HOME\n");
    expect(prepareWorkflowStart(plain, "x".repeat(16_385), "key")).toBeNull();
  });

  it("lets both mobile clients save a template, wait for the saved definition and launch it once", async () => {
    const registry = AtomRegistry.make();
    const permission = {
      label: "test",
      requiredScopes: () => [],
      permissionAtom: () => Atom.make(true),
    };
    let state: MobileWorkflowEditor = {};
    let definitions = files();
    const starts: unknown[] = [];
    const opened: string[] = [];
    const rows = () =>
      mobileWorkflowRows({
        state,
        definitions,
        projects,
        registry,
        m: mSource,
        id: () => "key",
        environmentId: EnvironmentId.make("test"),
        update: (next) => {
          state = next;
        },
        openRun: (id) => opened.push(id),
        canRun: true,
        canSave: true,
        server: {
          saveWorkflowDefinition: {
            ...permission,
            run: (_registry, { input }) => {
              expect(input.name).toBe("rebase-pull-request.ts");
              return Effect.succeed({ changed: true, problems: [] });
            },
          },
          startWorkflowRun: {
            ...permission,
            run: (_registry, { input }) => {
              starts.push(input);
              return Effect.succeed({ runId: "run" });
            },
          },
        },
      });
    const action = (name: string) => {
      const item = rows()
        .flatMap((row) => (row.type === "actions" ? row.items : []))
        .find((a) => a.label === name);
      if (!item) throw new Error(`Missing action ${name}`);
      return item;
    };
    try {
      action("Rebase pull request").onPress();
      await action("Save").onPress();
      expect(action("Run").disabled).toBe(true);
      definitions = files(state.draft!.saved!);
      expect(action("Run").disabled).toBe(false);
      action("Run").onPress();
      expect(action("Start run").disabled).toBe(true);
      const field = rows().find((row) => row.type === "field");
      const input = "https://bitbucket.org/t3/demo/pull-requests/2";
      field?.change(input);
      expect(action("Start run").disabled).toBe(false);
      await action("Start run").onPress();
      expect(starts).toEqual([
        { workflow: "rebase-pull-request", version: 1, idempotencyKey: "key", payload: { input } },
      ]);
      expect(opened).toEqual(["run"]);
    } finally {
      registry.dispose();
    }
  });
});
