import { useGT } from "gt-react";
import { MaximizeIcon, MinusIcon, PlusIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

import { observeResize } from "~/lib/observeResize";
import { Button } from "../ui/button";

type Point = { x: number; y: number };
type View = Point & { scale: number };

export function WorkflowViewport({
  width,
  height,
  validation,
  focus,
  onClear,
  children,
}: {
  width: number;
  height: number;
  validation: string | null;
  focus: Point | undefined;
  onClear: () => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const [canvas, setCanvas] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [manual, updateView] = useState<{ layout: string; view: View } | null>(null);
  const layout = `${width}:${height}:${focus?.x}:${focus?.y}`;
  const setManual = (view: View) => updateView({ layout, view });
  const drag = useRef<{ pointer: number; start: Point; view: View } | null>(null);
  const fit = Math.max(0.01, Math.min((size.width - 24) / width, (size.height - 64) / height, 1));
  const frame = (scale: number) => {
    const position = (available: number, content: number, at: number) => {
      const extra = available - content * scale;
      return extra >= 0 ? extra / 2 : Math.min(0, Math.max(extra, available / 2 - at * scale));
    };
    return {
      scale,
      x: position(size.width, width, focus?.x ?? 0),
      y: position(size.height - 32, height, focus?.y ?? 0),
    };
  };
  // Keep long chains readable on entry. Fit still shows the entire flow in one action.
  const view = manual?.layout === layout ? manual.view : frame(Math.max(0.72, fit));
  const spacing = Math.max(12, 20 * view.scale);
  const zoom = (factor: number, pointerX?: number, pointerY?: number) => {
    const x = pointerX ?? size.width / 2;
    const y = pointerY ?? size.height / 2;
    const scale = Math.min(2, Math.max(Math.min(0.25, fit), view.scale * factor));
    setManual({
      x: x - (x - view.x) * (scale / view.scale),
      y: y - (y - view.y) * (scale / view.scale),
      scale,
    });
  };

  const wheel = useEffectEvent((event: WheelEvent) => {
    if (!canvas) return;
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      const bounds = canvas.getBoundingClientRect();
      zoom(Math.exp(-event.deltaY * 0.01), event.clientX - bounds.left, event.clientY - bounds.top);
    } else {
      setManual({ ...view, x: view.x - event.deltaX, y: view.y - event.deltaY });
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measure the canvas and intercept pinch zoom with a non-passive listener
  useEffect(() => {
    if (!canvas) return;
    const stop = observeResize(canvas, ([entry]) => {
      if (!entry) return;
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
      updateView(null);
    });
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => {
      stop();
      canvas.removeEventListener("wheel", wheel);
    };
  }, [canvas]);

  return (
    <div className="relative min-h-0 min-w-0 flex-1">
      <div
        ref={setCanvas}
        role="region"
        aria-label={gt`Workflow canvas`}
        tabIndex={0}
        className="absolute inset-0 cursor-grab touch-none overflow-clip overscroll-none bg-muted/25 outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing"
        style={{
          backgroundImage:
            "radial-gradient(circle, color-mix(in srgb, var(--muted-foreground) 27%, transparent) 1px, transparent 1.2px)",
          backgroundSize: `${spacing}px ${spacing}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || event.target !== event.currentTarget) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            pointer: event.pointerId,
            start: { x: event.clientX, y: event.clientY },
            view,
          };
        }}
        onPointerMove={(event) => {
          const pan = drag.current;
          if (!pan || event.pointerId !== pan.pointer) return;
          setManual({
            ...pan.view,
            x: pan.view.x + event.clientX - pan.start.x,
            y: pan.view.y + event.clientY - pan.start.y,
          });
        }}
        onPointerUp={(event) => {
          const pan = drag.current;
          if (
            pan &&
            event.pointerId === pan.pointer &&
            Math.hypot(event.clientX - pan.start.x, event.clientY - pan.start.y) < 3
          ) {
            onClear();
          }
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onFocusCapture={(event) => {
          // A tab stop can be outside the clipped canvas after panning along a long flow.
          if (
            !event.target.matches("button:focus-visible") ||
            !event.currentTarget.contains(event.target)
          )
            return;
          const bounds = event.currentTarget.getBoundingClientRect();
          const item = event.target.getBoundingClientRect();
          if (
            item.left < bounds.left ||
            item.right > bounds.right ||
            item.top < bounds.top ||
            item.bottom > bounds.bottom
          ) {
            setManual({
              ...view,
              x: view.x + bounds.left + (bounds.width - item.width) / 2 - item.left,
              y: view.y + bounds.top + (bounds.height - item.height) / 2 - item.top,
            });
          }
        }}
        onKeyDown={(event) => {
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          if (event.key === "+" || event.key === "=") zoom(1.2);
          else if (event.key === "-") zoom(1 / 1.2);
          else if (event.key === "0") setManual(frame(fit));
          else return;
          event.preventDefault();
        }}
      >
        <div
          className="pointer-events-none absolute top-0 left-0 origin-top-left"
          style={{
            width,
            height,
            visibility: size.width ? "visible" : "hidden",
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
          }}
        >
          {children}
        </div>
      </div>
      {validation && (
        <p
          role="status"
          className="pointer-events-none absolute inset-x-4 top-4 mx-auto w-fit rounded-lg border bg-background px-3 py-1.5 text-xs text-muted-foreground shadow-xs"
        >
          {validation}
        </p>
      )}
      <div className="absolute bottom-4 left-4 flex items-center gap-0.5 rounded-lg border bg-background p-1 shadow-sm">
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={gt`Fit to view`}
          title={gt`Fit to view`}
          onClick={() => setManual(frame(fit))}
        >
          <MaximizeIcon />
        </Button>
        <span className="mx-1 h-4 border-s" />
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={gt`Zoom out`}
          title={gt`Zoom out`}
          onClick={() => zoom(1 / 1.2)}
        >
          <MinusIcon />
        </Button>
        <Button
          variant="ghost-muted"
          size="sm"
          className="w-13"
          aria-label={gt`Reset zoom`}
          title={gt`Reset zoom`}
          onClick={() => setManual(frame(1))}
        >
          <span className="font-mono text-xs">{Math.round(view.scale * 100)}%</span>
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={gt`Zoom in`}
          title={gt`Zoom in`}
          onClick={() => zoom(1.2)}
        >
          <PlusIcon />
        </Button>
      </div>
    </div>
  );
}
