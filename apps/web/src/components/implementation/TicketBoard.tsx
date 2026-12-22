import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ChevronDownIcon, LayersIcon } from "lucide-react";
import { useState } from "react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { ImplementationTickets, type TicketBoardProps } from "./ImplementationTickets";

const defaultHeight = 25;
const clamp = (percent: number) => Math.max(15, Math.min(55, Math.round(percent)));

export function TicketBoard(props: TicketBoardProps) {
  const gt = useGT();
  const [collapsed, setCollapsed] = useLocalStorage(
    "t3code:openspec-collapsed:v1",
    false,
    Schema.Boolean,
  );
  const [height, saveHeight] = useLocalStorage(
    "t3code:openspec-height:v1",
    defaultHeight,
    Schema.Finite,
  );
  const [drag, setDrag] = useState<number | null>(null);
  const size = clamp(drag ?? height);
  return (
    <>
      <section
        aria-label={gt`OpenSpec board`}
        className={cn(
          "flex min-w-0 shrink-0 flex-col px-3",
          collapsed ? "border-b" : "min-h-[min(10rem,45%)] max-h-[55%]",
        )}
        style={collapsed ? undefined : { height: size + "%" }}
      >
        <div className="flex h-9 shrink-0 items-center">
          <button
            type="button"
            className="flex w-full cursor-pointer items-center gap-2 px-1 text-sm font-medium"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
            <LayersIcon className="size-4 text-muted-foreground" />
            <span>{gt`OpenSpec board`}</span>
            <span className="text-xs font-normal text-muted-foreground tabular-nums">
              {props.rows.length}
            </span>
            <ChevronDownIcon
              className={cn("ms-auto size-4 text-muted-foreground", collapsed && "-rotate-90")}
            />
          </button>
        </div>
        {!collapsed && (
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
            <ImplementationTickets {...props} />
          </div>
        )}
      </section>
      {!collapsed && (
        <div
          role="separator"
          tabIndex={0}
          aria-label={gt`Resize OpenSpec board`}
          aria-orientation="horizontal"
          aria-valuemin={15}
          aria-valuemax={55}
          aria-valuenow={size}
          className="group relative flex h-3 shrink-0 touch-none cursor-row-resize items-center justify-center outline-none select-none before:absolute before:inset-x-0 before:h-px before:bg-border hover:before:bg-primary/50 focus-visible:before:bg-primary"
          onDoubleClick={() => saveHeight(defaultHeight)}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const parent = event.currentTarget.parentElement!.getBoundingClientRect();
            setDrag(clamp((100 * (event.clientY - parent.top)) / parent.height));
          }}
          onLostPointerCapture={() => {
            if (drag !== null) saveHeight(drag);
            setDrag(null);
          }}
          onKeyDown={(event) => {
            if (event.altKey || event.metaKey || event.ctrlKey) return;
            if (event.key === "ArrowDown") saveHeight(clamp(size + 5));
            else if (event.key === "ArrowUp") saveHeight(clamp(size - 5));
            else if (event.key === "Home") saveHeight(15);
            else if (event.key === "End") saveHeight(55);
            else return;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <span className="relative h-1 w-9 rounded-full bg-border group-hover:bg-primary group-focus-visible:bg-primary" />
        </div>
      )}
    </>
  );
}
