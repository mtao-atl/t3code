import { createFileRoute } from "@tanstack/react-router";
import { CodeReviewPage } from "../components/codeReview/CodeReviewPage";

export const Route = createFileRoute("/_chat/code-review")({
  validateSearch: (search): { reviewSession?: string } =>
    typeof search.reviewSession === "string" ? { reviewSession: search.reviewSession } : {},
  component: ReviewRoute,
});

function ReviewRoute() {
  const { reviewSession } = Route.useSearch();
  return <CodeReviewPage reviewSession={reviewSession} />;
}
