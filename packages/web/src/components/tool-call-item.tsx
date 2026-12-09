"use client";

import type { SandboxEvent } from "@/types/session";
import { formatSessionEventTime } from "@/lib/time";
import { formatToolCall } from "@/lib/tool-formatters";
import { getToolRenderer } from "./tool-call-renderers";
import { TimelineRowContent } from "./timeline-row-content";
import {
  ChevronRightIcon,
  FileIcon,
  PencilIcon,
  PlusIcon,
  TerminalIcon,
  SearchIcon,
  FolderIcon,
  BoxIcon,
  GlobeIcon,
} from "@/components/ui/icons";

export interface ToolCallItemProps {
  event: Extract<SandboxEvent, { type: "tool_call" }>;
  isExpanded: boolean;
  onToggle: () => void;
  showTime?: boolean;
}

function ToolIcon({ name }: { name: string | null }) {
  if (!name) return null;

  const iconClass =
    "h-3.5 w-3.5 shrink-0 text-foreground/45 transition-opacity group-hover/tool:opacity-0";

  switch (name) {
    case "file":
      return <FileIcon className={iconClass} />;
    case "pencil":
      return <PencilIcon className={iconClass} />;
    case "plus":
      return <PlusIcon className={iconClass} />;
    case "terminal":
      return <TerminalIcon className={iconClass} />;
    case "search":
      return <SearchIcon className={iconClass} />;
    case "folder":
      return <FolderIcon className={iconClass} />;
    case "box":
      return <BoxIcon className={iconClass} />;
    case "globe":
      return <GlobeIcon className={iconClass} />;
    default:
      return null;
  }
}

function ToolCallDetails({ event }: { event: ToolCallItemProps["event"] }) {
  const formatted = formatToolCall(event);
  const isApplyPatch = event.tool?.toLowerCase() === "apply_patch";
  const truncatedArgs = event.truncated?.fields.some((field) => field.startsWith("args."));
  const truncatedOutput = event.truncated?.fields.includes("output");
  const { args, output } = formatted.getDetails();
  const patchText = isApplyPatch && typeof args?.patchText === "string" ? args.patchText : null;
  const nonPatchArgs =
    isApplyPatch && args
      ? Object.fromEntries(Object.entries(args).filter(([key]) => key !== "patchText"))
      : args;
  const hasNonPatchArgs = !!nonPatchArgs && Object.keys(nonPatchArgs).length > 0;

  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-foreground/[0.08] bg-foreground/[0.04] p-3 text-xs">
      {event.truncated && (
        <p className="mb-2 text-muted-foreground">
          {truncatedArgs && truncatedOutput
            ? "Arguments and output were truncated."
            : truncatedArgs
              ? "Arguments were truncated."
              : "Output was truncated."}
        </p>
      )}
      {hasNonPatchArgs && (
        <div className="mb-2 min-w-0 max-w-full">
          <div className="text-muted-foreground mb-1 font-medium">Arguments:</div>
          <pre className="w-full max-w-full overflow-x-auto whitespace-pre text-foreground">
            {JSON.stringify(nonPatchArgs, null, 2)}
          </pre>
        </div>
      )}
      {patchText && (
        <div className="mb-2 min-w-0 max-w-full">
          <div className="text-muted-foreground mb-1 font-medium">Patch:</div>
          <pre className="max-h-64 w-full max-w-full overflow-x-auto whitespace-pre text-foreground">
            {patchText}
          </pre>
        </div>
      )}
      {output && (
        <div className="min-w-0 max-w-full">
          <div className="text-muted-foreground mb-1 font-medium">Output:</div>
          <pre className="max-h-48 w-full max-w-full overflow-x-auto whitespace-pre text-foreground">
            {output}
          </pre>
        </div>
      )}
      {!hasNonPatchArgs && !patchText && !output && (
        <span className="text-secondary-foreground">No details available</span>
      )}
    </div>
  );
}

export function ToolCallItem({ event, isExpanded, onToggle, showTime = true }: ToolCallItemProps) {
  const renderer = getToolRenderer(event);
  const CustomItem = renderer?.Item;
  if (CustomItem) {
    return (
      <CustomItem event={event} isExpanded={isExpanded} onToggle={onToggle} showTime={showTime} />
    );
  }

  const formatted = formatToolCall(event);
  const time = formatSessionEventTime(event.timestamp);

  return (
    <div className="min-w-0 max-w-full py-0.5">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isExpanded}
        className="group/tool flex w-full min-w-0 items-start gap-1.5 py-0.5 text-left text-sm text-foreground/50 transition-colors duration-200 hover:text-foreground/80"
      >
        <span className="relative mt-[3px] flex h-3.5 w-3.5 shrink-0 items-center justify-center">
          <ToolIcon name={formatted.icon} />
          <ChevronRightIcon
            className={`absolute h-3.5 w-3.5 text-foreground/45 transition duration-200 ${
              isExpanded || !formatted.icon
                ? `${isExpanded ? "rotate-90" : ""} opacity-100`
                : "opacity-0 group-hover/tool:opacity-100"
            }`}
          />
        </span>
        <TimelineRowContent time={showTime ? time : undefined}>
          <span className="block truncate">
            {formatted.toolName} {formatted.summary}
            {event.truncated && " (truncated)"}
          </span>
        </TimelineRowContent>
      </button>

      {isExpanded && (
        <div className="mt-1 mb-2 min-w-0 w-full max-w-full animate-block-fade sm:ml-5 sm:w-[calc(100%-1.25rem)]">
          {renderer?.renderDetails?.(event) ?? <ToolCallDetails event={event} />}
        </div>
      )}
    </div>
  );
}
