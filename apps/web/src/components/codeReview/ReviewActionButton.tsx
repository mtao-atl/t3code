import type { ComponentProps } from "react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function ReviewActionButton({
  label,
  tooltip = label,
  ...props
}: ComponentProps<typeof Button> & { label: string; tooltip?: string }) {
  return (
    <SharedTooltipTrigger
      label={tooltip}
      render={<Button variant="ghost" size="icon-sm" aria-label={label} {...props} />}
    />
  );
}
