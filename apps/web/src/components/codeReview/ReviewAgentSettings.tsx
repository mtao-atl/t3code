import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { BotIcon, Settings2Icon } from "lucide-react";
import { useState } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { ReviewActionButton } from "./ReviewActionButton";

const DEFAULT_INSTRUCTIONS =
  "Focus on correctness, regressions and missing test coverage. Check existing discussions before raising a finding. Explain how to reproduce each issue, its impact and the smallest useful fix. Skip style preferences and speculative issues.";

export function useReviewInstructions() {
  return useLocalStorage("t3code:code-review:instructions:v1", DEFAULT_INSTRUCTIONS, Schema.String);
}

export function ReviewAgentSettings({ iconOnly = false }: { iconOnly?: boolean }) {
  const gt = useGT();
  const [instructions, save] = useReviewInstructions();
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Dialog open={draft !== null} onOpenChange={(open) => setDraft(open ? instructions : null)}>
      {iconOnly ? (
        <DialogTrigger render={<ReviewActionButton label={gt`Edit review agent`} />}>
          <Settings2Icon />
        </DialogTrigger>
      ) : (
        <DialogTrigger render={<Button variant="outline" size="compact" />}>
          <BotIcon />
          {gt`Edit review agent`}
        </DialogTrigger>
      )}
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Edit review agent`}</DialogTitle>
          <DialogDescription>
            {gt`These instructions apply to new reviews on this device. The agent uses the project model and the review skill for Bitbucket. Only you can publish drafts from Code Review.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <label className="flex flex-col gap-2 text-sm font-medium">
            {gt`Review instructions`}
            <Textarea
              rows={8}
              value={draft ?? ""}
              onChange={(event) => setDraft(event.currentTarget.value)}
            />
          </label>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button
            variant="ghost-muted"
            className="me-auto"
            onClick={() => setDraft(DEFAULT_INSTRUCTIONS)}
          >
            {gt`Reset to default`}
          </Button>
          <Button variant="outline" onClick={() => setDraft(null)}>{gt`Cancel`}</Button>
          <Button
            disabled={!draft?.trim()}
            onClick={() => {
              if (!draft?.trim()) return;
              save(draft.trim());
              setDraft(null);
            }}
          >{gt`Save`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
