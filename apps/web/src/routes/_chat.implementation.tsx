import { createFileRoute } from "@tanstack/react-router";
import { ImplementationPage } from "../components/implementation/ImplementationPage";

export const Route = createFileRoute("/_chat/implementation")({
  validateSearch: (search): { implementationSession?: string } =>
    typeof search.implementationSession === "string"
      ? { implementationSession: search.implementationSession }
      : {},
  component: ImplementationRoute,
});

function ImplementationRoute() {
  const { implementationSession } = Route.useSearch();
  return <ImplementationPage implementationSession={implementationSession} />;
}
