import { createFileRoute } from "@tanstack/react-router";
import { CodeReviewPage } from "../components/codeReview/CodeReviewPage";
import { useReviewSessions } from "../components/codeReview/useReviewRuns";

export const Route = createFileRoute("/_chat/code-review")({
  validateSearch: (search): { reviewSession?: string } =>
    typeof search.reviewSession === "string" ? { reviewSession: search.reviewSession } : {},
  component: ReviewRoute,
});

function ReviewRoute() {
  const { reviewSession } = Route.useSearch();
  const sessions = useReviewSessions();
  const entry = sessions.find((session) => session.threadId === reviewSession)?.entry;
  return <CodeReviewPage key={reviewSession} initialReview={entry} />;
}
