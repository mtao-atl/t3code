import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ScopedProjectRef } from "@t3tools/contracts/environment";
import { clampManagedRuntimeMode } from "@t3tools/contracts/managedPolicy";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";
import {
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "~/providerInstances";
import { environmentProjects } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { resolveCompatibleRuntimeMode } from "./chat/runtimeModeConfig";

export function workspaceAgentModel(
  registry: AtomRegistry.AtomRegistry,
  { environmentId, projectId }: ScopedProjectRef,
  m: MessageResolver,
) {
  const config = registry.get(serverEnvironment.configValueAtom(environmentId));
  const project = registry.get(
    environmentProjects.projectAtom(scopeProjectRef(environmentId, projectId)),
  );
  if (!config) throw new Error(m(msg("The environment is not connected.")));
  if (!project) throw new Error(m(msg("This project is no longer available.")));
  const { providers, settings } = config;
  const defaults = resolveProjectSettings(settings, projectId, project).settings;
  const { selection } = resolveNewThreadModelSelection({
    defaultSelection:
      defaults.defaultModelSelection ??
      resolveProjectDefaultProviderModelSelection(providers, settings, projectId),
    fallbackSelection: settings.fallbackModelSelection ?? null,
    providers,
    settings,
    projectId,
    now: Date.now(),
  });
  const provider = providerInstanceEntriesFor(providers, settings, projectId).find(
    (row) => row.instanceId === selection?.instanceId,
  );
  if (!selection || !provider?.enabled || !provider.isAvailable) {
    throw new Error(m(msg("No provider available")));
  }
  const { mode, modes } = resolveCompatibleRuntimeMode(
    "auto",
    provider.snapshot.supportedRuntimeModes,
  );
  const runtimeMode = clampManagedRuntimeMode(config.managedPolicy, mode, modes);
  if (!runtimeMode || runtimeMode === "full-access") {
    throw new Error(
      m(msg("This provider cannot run an agent with the permitted access settings.")),
    );
  }

  return { modelSelection: selection, runtimeMode };
}
