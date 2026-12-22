import { useGT } from "gt-react";
import { Settings2Icon } from "lucide-react";
import { useState } from "react";

import { ReviewActionButton } from "../codeReview/ReviewActionButton";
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
import { defaultIntegrationReview, useIntegrationReview } from "./useImplementationSessions";

export function IntegrationReviewSettings() {
  const gt = useGT();
  const [instructions, save] = useIntegrationReview();
  const [draft, setDraft] = useState<string | null>(null);
  const title = gt`Configure integration review`;
  return (
    <Dialog open={draft !== null} onOpenChange={(open) => setDraft(open ? instructions : null)}>
      <DialogTrigger
        render={<ReviewActionButton label={title} size="icon-xs" variant="ghost-muted" />}
      >
        <Settings2Icon />
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {gt`Set the build, startup and test steps for OpenSpec reviews on this device. If the agent finds a defect, it makes one fix attempt and reruns the checks.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <label className="flex flex-col gap-2 text-sm font-medium">
            {gt`Review instructions`}
            <Textarea
              rows={11}
              value={draft ?? ""}
              onChange={(event) => setDraft(event.currentTarget.value)}
            />
          </label>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button
            variant="ghost-muted"
            className="me-auto"
            onClick={() => setDraft(defaultIntegrationReview)}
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
