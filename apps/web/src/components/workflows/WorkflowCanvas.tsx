import {
  blockFields,
  blockTitles,
  moveWorkflowBlock,
  workflowBlocks,
  type BlockKind,
} from "@t3tools/client-runtime/workflow-builder";
import type { WorkflowBlock } from "@t3tools/contracts/workflow";
import { useGT, useMessages } from "gt-react";
import {
  ArrowRightIcon,
  ArrowLeftIcon,
  BotIcon,
  CheckCheckIcon,
  FlagIcon,
  GitBranchIcon,
  XIcon,
  ZapIcon,
  ListFilterIcon,
  MousePointerClickIcon,
  PlusIcon,
  ShieldCheckIcon,
  TerminalIcon,
  TrashIcon,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

import { WorkflowViewport } from "./WorkflowViewport";

const icons: Record<BlockKind, LucideIcon> = {
  command: TerminalIcon,
  audit: ShieldCheckIcon,
  findings: ListFilterIcon,
  condition: ListFilterIcon,
  agent: BotIcon,
  approval: CheckCheckIcon,
  readPr: PullRequestGlyph.pullRequest,
  rebase: GitBranchIcon,
};

export function BlockIcon({ kind }: { kind: BlockKind }) {
  const Icon = icons[kind];
  return (
    <span
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-lg",
        kind === "agent"
          ? "bg-guest-surface text-guest-foreground"
          : kind === "approval" || kind === "rebase"
            ? "bg-warning-surface text-warning-foreground"
            : kind === "condition" || kind === "findings"
              ? "bg-success/10 text-success-foreground"
              : "bg-primary/10 text-primary",
      )}
    >
      <Icon className="size-4" />
    </span>
  );
}

const STEP = 196;
const RADIUS = 42;
const BRANCH = 86;
const DRAG_STEP = "application/x-t3-workflow-step";
const branches = (step: WorkflowBlock | undefined) =>
  step?.kind === "condition" || step?.kind === "findings";

// Each filter continues above and ends below. The visual order is always the execution order.
function layoutSteps(steps: readonly WorkflowBlock[]) {
  let y = 64 + steps.filter(branches).length * BRANCH;
  const start = { x: 92, y };
  const nodes = steps.map((step, index) => {
    const point = { x: start.x + (index + 1) * STEP, y };
    if (branches(step)) y -= BRANCH;
    return point;
  });
  const last = nodes.at(-1) ?? start;
  return {
    start,
    nodes,
    width: last.x + (branches(steps.at(-1)) ? STEP + 80 : 156),
    height: start.y + (steps.some(branches) ? 212 : 120),
  };
}

function Connection({
  previous,
  append,
  disabled,
  add,
}: {
  previous: WorkflowBlock | undefined;
  append: boolean;
  disabled: boolean;
  add: (step: WorkflowBlock) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const split = branches(previous);
  const dy = split ? -BRANCH : 0;
  const startY = split ? -18 : 0;
  const end = append ? 125 : STEP - RADIUS - 8;
  const middle = (RADIUS + end) / 2;
  const path = (from: number, to: number, right: number) =>
    `M ${RADIUS} ${from} C ${middle + 15} ${from}, ${middle - 15} ${to}, ${right} ${to}`;
  const line = (from: number, to: number, right: number) => (
    <>
      <path d={path(from, to, right - 6)} fill="none" stroke="currentColor" strokeWidth="2" />
      <path d={`M ${right - 8} ${to - 4.5} l 8 4.5 -8 4.5 Z`} fill="currentColor" />
      <circle cx={RADIUS} cy={from} r="5.5" fill="currentColor" />
    </>
  );
  const title = append ? gt`Add step` : gt`Insert step`;
  return (
    <div className="group/edge absolute top-0 left-0">
      <svg
        width={STEP}
        height="1"
        aria-hidden
        className="absolute overflow-visible text-muted-foreground/65"
      >
        {line(startY, dy, end)}
        <path
          className="pointer-events-auto cursor-default"
          d={path(startY, dy, end)}
          stroke="transparent"
          strokeWidth="28"
          fill="none"
        />
        {split && line(18, BRANCH, STEP - 26)}
      </svg>
      {split && (
        <>
          <span className="absolute top-[-42px] left-13 text-2xs font-medium text-success-foreground">{gt`true`}</span>
          <span className="absolute top-[28px] left-13 text-2xs font-medium text-muted-foreground">{gt`false`}</span>
          <div
            style={{ left: STEP, top: BRANCH }}
            className="absolute flex size-12 -translate-1/2 items-center justify-center rounded-xl border-2 border-muted-foreground/40 bg-background text-muted-foreground"
          >
            <FlagIcon className="size-5" />
            <span className="absolute top-full mt-2 text-xs font-medium">{gt`Finish`}</span>
          </div>
        </>
      )}
      <div
        className={cn(
          "pointer-events-auto absolute -translate-1/2",
          !append &&
            "opacity-0 transition-opacity group-hover/edge:opacity-100 focus-within:opacity-100 has-data-popup-open:opacity-100",
        )}
        style={{ left: append ? end + 14 : middle, top: append ? dy : (startY + dy) / 2 }}
      >
        <Menu>
          <MenuTrigger
            render={<Button size={append ? "icon-sm" : "icon-xs"} variant="outline" />}
            aria-label={title}
            title={title}
            disabled={disabled}
          >
            <PlusIcon />
          </MenuTrigger>
          <MenuPopup align="center" width="content">
            {Object.values(workflowBlocks).map((step) => {
              if (step.kind === "findings" && previous?.kind !== "audit") return null;
              return (
                <MenuItem key={step.kind} onClick={() => add(step)}>
                  <BlockIcon kind={step.kind} />
                  {m(blockTitles[step.kind])}
                </MenuItem>
              );
            })}
          </MenuPopup>
        </Menu>
      </div>
    </div>
  );
}

export function WorkflowCanvas({
  steps,
  validation,
  disabled,
  onChange,
}: {
  steps: readonly WorkflowBlock[];
  validation: string | null;
  disabled: boolean;
  onChange: (steps: readonly WorkflowBlock[]) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [selected, select] = useState(-1);
  const [drag, setDrag] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const layout = layoutSteps(steps);
  const block = steps[selected];
  const fields = block && blockFields(block, m);
  const setBlock = (next: WorkflowBlock) => onChange(steps.with(selected, next));
  const move = (index: number, to: number) => {
    onChange(moveWorkflowBlock(steps, index, to));
    select(to);
  };
  const endDrag = () => {
    setDrag(null);
    setTarget(null);
  };
  const connect = (index: number) => (
    <Connection
      previous={steps[index - 1]}
      append={index === steps.length}
      disabled={disabled || steps.length >= 64}
      add={(next) => {
        onChange(steps.toSpliced(index, 0, next));
        select(index);
      }}
    />
  );
  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div
        className="flex min-h-0 flex-1 flex-col @4xl:flex-row"
        onKeyDown={(event) => {
          if (
            event.key === "Escape" &&
            selected >= 0 &&
            !event.defaultPrevented &&
            !event.nativeEvent.isComposing
          ) {
            event.stopPropagation();
            select(-1);
          }
        }}
      >
        <WorkflowViewport
          width={layout.width}
          height={layout.height}
          validation={validation}
          focus={layout.nodes[selected]}
          onClear={() => select(-1)}
        >
          <div className="absolute" style={{ left: layout.start.x, top: layout.start.y }}>
            <div className="absolute flex size-21 -translate-1/2 items-center justify-center rounded-2xl rounded-l-full border-2 border-muted-foreground/45 bg-background shadow-xs">
              <ZapIcon className="absolute -left-6 size-4 fill-current text-warning-foreground" />
              <MousePointerClickIcon className="size-9 text-warning-foreground" />
              <span className="absolute top-full mt-3 w-44 text-center text-sm font-semibold">{gt`Manual start`}</span>
            </div>
            {connect(0)}
          </div>
          <ol>
            {steps.map((step, index) => {
              const { title, values, options } = blockFields(step, m);
              const slot = `${index + 1}. ${title}`;
              const Icon = icons[step.kind];
              const label = options.find((option) => option.selected)?.label;
              const summary =
                step.kind === "rebase"
                  ? gt`Read PR → Approve → Rebase`
                  : step.kind === "readPr"
                    ? gt`Pull request URL`
                    : step.kind === "findings"
                      ? gt`Vulnerabilities > 0`
                      : step.kind === "audit"
                        ? `${step.manager} audit --json`
                        : step.kind === "agent"
                          ? label
                          : [label, values?.value.trim()].filter(Boolean).join(" · ") ||
                            values?.label;
              const point = layout.nodes[index]!;
              return (
                <li key={slot} className="absolute" style={{ left: point.x, top: point.y }}>
                  <button
                    type="button"
                    className={cn(
                      "pointer-events-auto absolute flex size-21 -translate-1/2 cursor-pointer items-center justify-center rounded-2xl border-2 border-muted-foreground/45 bg-background shadow-xs transition-colors hover:border-muted-foreground focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring",
                      selected === index &&
                        "border-primary ring-4 ring-primary/15 hover:border-primary",
                      drag === index && "opacity-40",
                      target === index && drag !== index && "border-primary bg-primary/10",
                    )}
                    aria-pressed={selected === index}
                    aria-label={slot}
                    onClick={() => select(index)}
                    draggable={!disabled}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData(DRAG_STEP, String(index));
                      setDrag(index);
                    }}
                    onDragOver={(event) => {
                      if (drag === null || !event.dataTransfer.types.includes(DRAG_STEP)) return;
                      event.preventDefault();
                      setTarget(index);
                    }}
                    onDrop={(event) => {
                      if (drag === null || event.dataTransfer.getData(DRAG_STEP) !== String(drag))
                        return;
                      event.preventDefault();
                      endDrag();
                      move(drag, index);
                    }}
                    onDragEnd={endDrag}
                  >
                    <span className="absolute -left-2 size-3 rounded-full bg-muted-foreground" />
                    <Icon
                      className={cn(
                        "size-9",
                        step.kind === "agent"
                          ? "text-guest-foreground"
                          : branches(step)
                            ? "text-success-foreground"
                            : step.kind === "approval"
                              ? "text-warning-foreground"
                              : step.kind === "command"
                                ? "text-foreground"
                                : "text-primary",
                      )}
                      strokeWidth={1.9}
                    />
                    <span className="absolute top-full mt-3 w-46 text-center">
                      <span className="block text-sm leading-tight font-semibold">{title}</span>
                      <span
                        dir="auto"
                        className={cn(
                          "mt-1 block truncate text-xs text-muted-foreground",
                          (step.kind === "command" || step.kind === "audit") && "font-mono",
                        )}
                      >
                        {summary}
                      </span>
                    </span>
                  </button>
                  {connect(index + 1)}
                </li>
              );
            })}
          </ol>
        </WorkflowViewport>
        {block && fields ? (
          <aside className="max-h-[48%] shrink-0 space-y-4 overflow-y-auto border-t p-4 @4xl:max-h-none @4xl:w-76 @4xl:border-s @4xl:border-t-0 @5xl:w-88">
            <div className="flex items-center gap-1">
              <BlockIcon kind={block.kind} />
              <h3 className="ml-1 min-w-0 flex-1 text-sm font-medium">{fields.title}</h3>
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Move step earlier`}
                title={gt`Move step earlier`}
                disabled={disabled || selected === 0}
                onClick={() => move(selected, selected - 1)}
              >
                <ArrowLeftIcon />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Move step later`}
                title={gt`Move step later`}
                disabled={disabled || selected === steps.length - 1}
                onClick={() => move(selected, selected + 1)}
              >
                <ArrowRightIcon />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost-destructive"
                aria-label={gt`Remove step`}
                title={gt`Remove step`}
                disabled={disabled}
                onClick={() => {
                  onChange(steps.toSpliced(selected, 1));
                  select(Math.max(0, Math.min(selected, steps.length - 2)));
                }}
              >
                <TrashIcon />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Close`}
                title={gt`Close`}
                onClick={() => select(-1)}
              >
                <XIcon />
              </Button>
            </div>
            {fields.options.length > 0 && (
              <ToggleGroup
                size="sm"
                aria-label={fields.title}
                disabled={disabled}
                value={fields.options.filter((o) => o.selected).map((o) => o.label)}
                onValueChange={([value]) => {
                  const next = fields.options.find((item) => item.label === value);
                  if (next) setBlock(next.step);
                }}
              >
                {fields.options.map((o) => (
                  <Toggle key={o.label} value={o.label}>
                    {o.label}
                  </Toggle>
                ))}
              </ToggleGroup>
            )}
            {fields.values && (
              <label className="block space-y-1.5">
                <span className="block text-xs font-medium">{fields.values.label}</span>
                <Textarea
                  size="sm"
                  disabled={disabled}
                  rows={block.kind === "agent" ? 6 : block.kind === "command" ? 4 : 2}
                  maxLength={16_384}
                  spellCheck={block.kind !== "command"}
                  value={fields.values.value}
                  onChange={(event) => {
                    if (fields.values) setBlock(fields.values.update(event.target.value));
                  }}
                />
              </label>
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">{fields.help}</p>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
