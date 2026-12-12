import type { ComponentType, ReactNode } from "react";
import type { ToolCallItemProps } from "./tool-call-item";
import { SlackNotifyEvent } from "./slack-notify-event";
import { CreatePullRequestEvent } from "./create-pull-request-event";
import { renderChildStatusDetails } from "./child-status-details";
import { AskUserEvent } from "./ask-user-event";
import { CanvasBoardEvent } from "./canvas/canvas-board-event";
import { isAskUserCard, isCanvasCard } from "@/lib/timeline-items";
import { ASK_USER_TOOL_NAME } from "@open-inspect/shared/ask-user-tool";
import { SAVE_CANVAS_BOARD_TOOL_NAME } from "@open-inspect/shared/canvas/tools";

// Most tools share the timeline shell and only customize expanded details.
// Existing renderers that own their entire row can keep doing so.
interface ToolRenderer {
  Item?: ComponentType<ToolCallItemProps>;
  renderDetails?: (event: ToolCallItemProps["event"]) => ReactNode;
  /** Calls the renderer can't show fall back to the ordinary tool row. */
  accepts?: (event: ToolCallItemProps["event"]) => boolean;
}

const toolRenderers = new Map<string, ToolRenderer>([
  ["slack-notify", { Item: SlackNotifyEvent }],
  ["create-pull-request", { Item: CreatePullRequestEvent }],
  ["get-child-status", { renderDetails: renderChildStatusDetails }],
  ["get-task-status", { renderDetails: renderChildStatusDetails }],
  [ASK_USER_TOOL_NAME, { Item: AskUserEvent, accepts: isAskUserCard }],
  [SAVE_CANVAS_BOARD_TOOL_NAME, { Item: CanvasBoardEvent, accepts: isCanvasCard }],
]);

export function getToolRenderer(event: ToolCallItemProps["event"]) {
  if (event.truncated) return undefined;
  const renderer = toolRenderers.get(event.tool?.toLowerCase() ?? "");
  return renderer?.accepts && !renderer.accepts(event) ? undefined : renderer;
}
