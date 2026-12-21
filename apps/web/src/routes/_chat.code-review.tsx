import { createFileRoute } from "@tanstack/react-router";
import { CodeReviewPage } from "../components/codeReview/CodeReviewPage";

export const Route = createFileRoute("/_chat/code-review")({
  component: CodeReviewPage,
});
