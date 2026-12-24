import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

test(
  "Workflow builder saves a manual flow and runs it with a checkpoint",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const workflowsOn = (on: boolean) =>
      runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
          yield* client["server.updateSettings"]({ patch: { workflowsEnabled: on } });
        }).pipe(Effect.scoped),
      );
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const add = async (name: string) => {
      await button("Add step").tap();
      await screen.getByRole("menuitem", name, { exact: true }).tap();
    };

    try {
      await t3.project("demo");
      await t3.open("/mission-control");
      await screen.getByRole("heading", "Control Plane").waitFor();
      const shell = browser.locator('[data-slot="sidebar-wrapper"]');
      await expect(shell).toHaveAttribute("data-sidebar-state", "collapsed");
      await browser.keyboard.press("ControlOrMeta+b");
      await expect(shell).toHaveAttribute("data-sidebar-state", "expanded");
      await button("Workflows").tap();
      await screen.getByText("Workflows are off").waitFor();
      await workflowsOn(true);
      await button("New workflow").waitFor();
      await app.screenshot("workflow-library");
      await screen.getByText("Check vulnerabilities", { exact: true }).tap();
      await button("3. Run agent").waitFor();
      await app.screenshot("workflow-canvas");
      const canvas = (await screen.getByRole("region", "Workflow canvas").boundingBox())!;
      const agentPosition = async () => (await button("3. Run agent").boundingBox())!.x;
      const startX = await agentPosition();
      await browser.mouse.move(canvas.x + 35, canvas.y + 30);
      await browser.mouse.down();
      try {
        await browser.mouse.move(canvas.x + 85, canvas.y + 45);
      } finally {
        await browser.mouse.up();
      }
      await expect.poll(agentPosition).toBeGreaterThan(startX + 45);
      await button("Zoom in").tap();
      await expect(button("Reset zoom")).toHaveText("120%");
      await button("Fit to view").tap();
      await expect(button("Reset zoom")).toHaveText("100%");
      await button("3. Run agent").tap();
      await screen.getByLabel("Instructions").waitFor();
      await button("Fit to view").tap();
      await app.screenshot("workflow-audit");
      await browser.emulateMedia({ colorScheme: "dark" });
      await browser.setViewport({ width: 980, height: 780 });
      await button("Fit to view").tap();
      await app.screenshot("workflow-compact");
      await browser.keyboard.press("Escape");
      await expect(screen.getByLabel("Instructions")).toHaveCount(0);
      await browser.setViewport({ width: 1280, height: 800 });
      await button("Fit to view").tap();
      await app.screenshot("workflow-dark");
      await browser.emulateMedia({ colorScheme: "light" });
      await button("Back to workflows").tap();
      await button("New workflow").tap();
      await screen.getByLabel("Workflow name").fill("Local checkpoint");
      await screen.getByRole("combobox", "Project", { exact: true }).tap();
      await screen.getByRole("option", /demo/).tap();
      await add("Run command");
      await screen.getByLabel("Shell script").fill('printf "Checked %s" "$T3_INPUT"');
      await add("Ask for approval");
      const approval = button("2. Ask for approval");
      await approval.hover();
      const before = (await approval.boundingBox())!;
      await screen.getByLabel("Question", { exact: true }).fill("Accept this output?");
      await approval.hover();
      const source = (await approval.boundingBox())!;
      expect(source.y).toBeCloseTo(before.y, 1);
      const target = (await button("1. Run command").boundingBox())!;
      const centerX = source.x + source.width / 2;
      const centerY = source.y + source.height / 2;
      await browser.mouse.move(centerX, centerY);
      await browser.mouse.down();
      try {
        await browser.mouse.move(centerX - 12, centerY);
        await browser.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
        await browser.mouse.move(target.x + target.width / 2 + 1, target.y + target.height / 2);
      } finally {
        await browser.mouse.up();
      }
      await button("1. Ask for approval").waitFor();
      await button("Move step later").tap();
      await button("2. Ask for approval").waitFor();
      await button("Save").tap();
      await button("Saved").waitFor();
      await app.screenshot("workflow-saved");
      await t3.open("/workflows?view=builder");
      await screen.getByText("Local checkpoint", { exact: true }).waitFor();
      await button("Run").tap();
      await screen.getByLabel("Input (optional)").fill("example");
      await button("Start run").tap();
      const approve = screen.getByRole("button", /Continue$/);
      await approve.waitFor({ timeout: 15_000 });
      await expect(screen.getByText("Accept this output?", { exact: true })).toBeVisible();
      await expect(screen.getByText("Checked example", { exact: true }).first()).toBeVisible();
      await app.screenshot("workflow-approval");
      await approve.tap();
      await expect(approve).toHaveCount(0);
      await screen.getByText("Checked example", { exact: true }).first().waitFor();
      await app.screenshot("workflow-result");
      await screen.getByText("Builder", { exact: true }).tap();
      await button("Done").waitFor({ timeout: 15_000 });
      await screen.getByText("Local checkpoint", { exact: true }).tap();
      await button("1. Run command").tap();
      await expect(screen.getByLabel("Shell script")).toHaveValue(
        'printf "Checked %s" "$T3_INPUT"',
      );
      await button("Insert step").nth(1).tap();
      await screen.getByRole("menuitem", "Filter output", { exact: true }).tap();
      await screen.getByLabel("Text to match").fill("Checked");
      await button("2. Filter output").waitFor();
      await button("Save").tap();
      await button("Saved").waitFor();
      await t3.open("/workflows?view=builder");
      await screen.getByText("Local checkpoint", { exact: true }).tap();
      await button("2. Filter output").tap();
      await expect(screen.getByLabel("Text to match")).toHaveValue("Checked");
      await button("Back to workflows").tap();
      await screen.getByText("Rebase pull request", { exact: true }).tap();
      await screen.getByText("Read PR → Approve → Rebase", { exact: true }).waitFor();
      await app.screenshot("workflow-rebase");
      await button("Save").tap();
      await button("Saved").waitFor();
      await button("Run").tap();
      const pr = screen.getByLabel("Pull request URL");
      await pr.fill("https://bitbucket.org/t3/demo");
      await expect(button("Start run")).toBeDisabled();
      await pr.fill("https://bitbucket.org/t3/demo/pull-requests/2");
      await expect(button("Start run")).toBeEnabled();
      await button("Cancel").tap();
    } catch (error) {
      await app.screenshot("before-cleanup");
      throw error;
    } finally {
      await workflowsOn(false);
      await runPromise(
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const fs = yield* FileSystem.FileSystem;
          for (const name of ["local-checkpoint.ts", "rebase-pull-request.ts"]) {
            yield* fs.remove(path.join(T3_HOME, "workflows", name), { force: true });
          }
        }),
      );
    }
  },
);
