import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { createFileRoute } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { CodeReviewPage, type CodeReviewSearch } from "../components/codeReview/CodeReviewPage";

const environmentId = Schema.decodeUnknownOption(EnvironmentId);
const projectId = Schema.decodeUnknownOption(ProjectId);

export const Route = createFileRoute("/_chat/code-review")({
  validateSearch: (search): CodeReviewSearch => ({
    reviewSession: typeof search.reviewSession === "string" ? search.reviewSession : undefined,
    prUrl:
      typeof search.prUrl === "string" && search.prUrl.length <= 4096 ? search.prUrl : undefined,
    environmentId: Option.getOrUndefined(environmentId(search.environmentId)),
    projectId: Option.getOrUndefined(projectId(search.projectId)),
  }),
  component: ReviewRoute,
});

function ReviewRoute() {
  return <CodeReviewPage {...Route.useSearch()} />;
}
