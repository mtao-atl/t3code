import { useGT } from "gt-react";
import type { CSSProperties, ReactNode } from "react";

import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "../hooks/useResizableWidth";
import { cn } from "../lib/utils";
import { RightPanelResizeHandle } from "./preview/RightPanelResizeHandle";

const MIN_CHAT_WIDTH = 360;

export function MissionControlRelatedPane({
  inlineWidth,
  storageKey = "t3code:mission-related-width",
  label,
  children,
}: {
  inlineWidth: number | undefined;
  storageKey?: string;
  label: string;
  children: ReactNode;
}) {
  const gt = useGT();
  const wide = inlineWidth !== undefined;
  const maxWidth = wide ? inlineWidth - MIN_CHAT_WIDTH : MIN_CHAT_WIDTH;
  const { width, setWidth, handlers } = useResizableWidth({
    storageKey,
    defaultWidth: wide ? Math.min(512, Math.round(inlineWidth * 0.34)) : MIN_CHAT_WIDTH,
    minWidth: MIN_CHAT_WIDTH,
    maxWidth,
    edge: "left",
  });

  return (
    <aside
      data-mission-related=""
      aria-label={label}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-col",
        wide ? "w-(--resizable-width) shrink-0 border-s" : "flex-1",
      )}
      style={wide ? ({ [RESIZABLE_WIDTH_PROPERTY]: `${width}px` } as CSSProperties) : undefined}
    >
      {wide && (
        <RightPanelResizeHandle
          handlers={handlers}
          label={gt`Resize Sidebar`}
          tabIndex={0}
          aria-valuenow={width}
          aria-valuemin={MIN_CHAT_WIDTH}
          aria-valuemax={maxWidth}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            let nextWidth: number;
            switch (event.key) {
              case "ArrowLeft":
                nextWidth = width + 16;
                break;
              case "ArrowRight":
                nextWidth = width - 16;
                break;
              case "Home":
                nextWidth = MIN_CHAT_WIDTH;
                break;
              case "End":
                nextWidth = maxWidth;
                break;
              default:
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            setWidth(nextWidth);
          }}
        />
      )}
      {children}
    </aside>
  );
}
