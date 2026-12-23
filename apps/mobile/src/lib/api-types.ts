/**
 * The subset of the control plane's wire types this app reads. They mirror the zod schemas in
 * `packages/shared/src/types` (sessions.ts, server-messages.ts, sandbox-events.ts,
 * session-diffs.ts) but are declared here so the app does not compile the server's shared package.
 * Every field the app does not need is left out, and unknown fields are ignored.
 */

export type SessionStatus =
  "created" | "active" | "completed" | "failed" | "archived" | "cancelled";

export type SandboxStatus =
  | "pending"
  | "spawning"
  | "connecting"
  | "warming"
  | "ready"
  | "stale"
  | "snapshotting"
  | "stopped"
  | "failed";

export type HarnessId = "opencode" | "claude" | "codex";

/** Where a session runs: the deployment's sandboxes, or its owner's computer. */
export type SandboxBackend = "cloud" | "local";

/** One rate-limit window of the Claude subscription (`types/provider-usage.ts`). */
export interface ProviderUsageWindow {
  /** Percent of the window used, 0-100. */
  percent: number;
  /** When the window resets, in epoch milliseconds; null when unknown. */
  resetsAt: number | null;
}

export type ProviderUsageUnavailableReason =
  "not_connected" | "reconnect_required" | "insufficient_scope" | "rate_limited" | "upstream_error";

/** `GET /model-provider-usage/anthropic`. */
export type ProviderUsageResponse =
  | {
      status: "available";
      provider: "anthropic";
      fiveHour: ProviderUsageWindow | null;
      sevenDay: ProviderUsageWindow | null;
      source?: "usage_api" | "rate_limit_headers";
      fetchedAt: number;
    }
  | { status: "unavailable"; provider: "anthropic"; reason: ProviderUsageUnavailableReason };

export interface SessionListItem {
  id: string;
  title: string | null;
  repoOwner: string | null;
  repoName: string | null;
  baseBranch: string | null;
  status: SessionStatus;
  parentSessionId: string | null;
  createdAt: number;
  updatedAt: number;
  harness?: HarnessId;
  model?: string;
  totalCost?: number;
  messageCount?: number;
  prCount?: number;
  /** The session's pull requests counted by state; absent from older servers. */
  pullRequestSummary?: PullRequestSummary;
  readState?: { unread?: boolean };
}

/** `pullRequestSummarySchema`: a session's pull requests, counted by display state. */
export interface PullRequestSummary {
  total: number;
  open: number;
  draft: number;
  merged: number;
  closed: number;
}

export interface SessionListResponse {
  sessions: SessionListItem[];
  hasMore: boolean;
}

export interface SessionState {
  id: string;
  title: string | null;
  repoOwner: string | null;
  repoName: string | null;
  baseBranch: string | null;
  branchName: string | null;
  status: SessionStatus;
  sandboxStatus: SandboxStatus;
  messageCount: number;
  createdAt: number;
  harness: HarnessId;
  model?: string;
  reasoningEffort?: string;
  isProcessing?: boolean;
  totalCost?: number;
  capabilities?: { canCollaborate: boolean; canManageLifecycle: boolean };
  /** Set on a child session: the session that spawned it. */
  parentSessionId?: string | null;
}

export interface SessionArtifact {
  id: string;
  type: string;
  url: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface PromptQueueItem {
  messageId: string;
  content: string;
  status: "pending" | "processing";
}

/** One sandbox event. Only the fields the timeline renders are typed. */
export type SandboxEvent =
  | {
      type: "user_message";
      content: string;
      messageId: string;
      timestamp: number;
      author?: { name: string };
      /** Set when the message is a child session's result, queued into its parent. */
      childResult?: ChildResultOrigin;
      /** Set when another session's agent, or a person from outside the chat, sent the message. */
      sessionMessage?: SessionMessageOrigin;
      /** The model the prompt ran on; absent from events stored before it was recorded. */
      model?: string;
      /** The reasoning effort it ran at; absent likewise, or when the model has none. */
      reasoningEffort?: string;
    }
  | { type: "token"; content: string; messageId: string; partId?: string; timestamp: number }
  | { type: "reasoning"; content: string; messageId: string; partId: string; timestamp: number }
  | {
      type: "tool_call";
      tool: string;
      args: Record<string, unknown>;
      callId: string;
      status?: string;
      output?: string;
      messageId: string;
      timestamp: number;
      isSubtask?: boolean;
    }
  | {
      type: "tool_result";
      callId: string;
      result: string;
      error?: string;
      messageId: string;
      timestamp: number;
    }
  | { type: "error"; error: string; messageId: string; timestamp: number; isSubtask?: boolean }
  | {
      type: "execution_complete";
      success: boolean;
      error?: string;
      messageId: string;
      timestamp: number;
    }
  | { type: "push_complete"; branchName?: string; timestamp: number }
  | { type: "push_error"; error: string; branchName?: string; timestamp: number }
  | { type: "warning"; message: string; scope: string; timestamp: number }
  | {
      type: "artifact";
      artifactType: string;
      artifactId?: string;
      url: string;
      metadata?: Record<string, unknown>;
      timestamp: number;
    }
  | { type: "boot_progress"; phase: string; status: string; detail?: string; timestamp: number }
  | { type: "session_title"; title: string; timestamp: number }
  | { type: string; timestamp?: number; [key: string]: unknown };

export interface TimelineEnvelope {
  eventId: string;
  timelineSequence: number;
  event: SandboxEvent;
}

export interface SessionSnapshot {
  session: SessionState;
  artifacts: SessionArtifact[];
  timeline: { events: TimelineEnvelope[]; hasMore: boolean };
  spawnError?: string | null;
  promptQueue: PromptQueueItem[];
}

export type DiffFileStatus = "added" | "modified" | "deleted" | "renamed" | "copied" | string;

export interface SessionDiffFile {
  id: string;
  path: string;
  oldPath?: string;
  status: DiffFileStatus;
  additions: number | null;
  deletions: number | null;
  renderState: string;
}

export type SessionDiffRepository =
  | {
      status: "ready";
      position: number;
      repoOwner: string;
      repoName: string;
      truncated: boolean;
      omittedFileCount: number;
      files: SessionDiffFile[];
    }
  | { status: string; position: number; repoOwner: string; repoName: string; files?: undefined };

export interface SessionDiffState {
  current: {
    revisionId: string;
    capturedAt: number;
    repositories: SessionDiffRepository[];
  } | null;
  unavailableReason: string | null;
}

export interface InstallationRepository {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  description: string | null;
  private: boolean;
  defaultBranch: string;
  archived: boolean;
}

export interface ModelPreferences {
  enabledModels: string[];
  /** Agents enabled for the deployment; absent from older control planes (every agent). */
  enabledHarnesses?: HarnessId[];
  /** The model a session gets when none is chosen; absent from older control planes. */
  defaultModel?: string;
  /** Per agent, the efforts of each model it runs; absent from older control planes. */
  modelReasoning?: ModelReasoning;
}

/** A model's reasoning efforts, lowest first, and the one it runs at when none is chosen. */
export interface ReasoningConfig {
  efforts: string[];
  default?: string;
}

export type ModelReasoning = Partial<Record<HarnessId, Record<string, ReasoningConfig>>>;

export type SubagentStatus = "running" | "completed" | "failed" | "stopped";

/**
 * The latest report of one in-process subagent (a `task` call). The control plane keeps one row
 * per (messageId, taskCallId) holding its latest report. Mirrors `subagentStateShape` in
 * `packages/shared/src/types/sandbox-events.ts`.
 */
export interface SubagentEvent {
  type: "subagent";
  messageId: string;
  taskCallId: string;
  phase: "started" | "progress" | "finished";
  status: SubagentStatus;
  description?: string;
  /** The kind of subagent, such as `Explore` or `general-purpose`. */
  subagentType?: string;
  /** Runs past its `task` call's result, so that result does not end it. */
  background?: boolean;
  /** Wall-clock start, epoch milliseconds. */
  startedAtMs: number;
  toolUses?: number;
  lastToolName?: string;
  totalTokens?: number;
  /** How long the subagent ran; on `finished` only. */
  durationMs?: number;
  /** When this report was sent; epoch seconds, like every sandbox event. */
  timestamp: number;
}

/** One stored event as `GET /sessions/:id/events` lists it; `data` is the event itself. */
export interface EventRow {
  id: string;
  type: string;
  data: Record<string, unknown>;
  messageId: string | null;
  createdAt: number;
}

/** A page of stored events, newest first. */
export interface ListEventsResponse {
  events: EventRow[];
  /** Present when `hasMore`; pass it back to read the next, older page. */
  cursor?: string;
  hasMore: boolean;
}

/** Whom a child works for: `owned` reports to its parent agent, `handoff` is the person's own. */
export type ChildSessionKind = "owned" | "handoff";

/** A child session's result, as its parent receives it. */
export interface ChildResultOrigin {
  kind: "child_result";
  childSessionId: string;
  childTitle: string | null;
  terminalMessageId: string;
  outcome: "completed" | "failed" | "stopped";
  personPrompted: boolean;
  truncated: boolean;
}

/** A message one session's agent, or a person, sent another session. */
export interface SessionMessageOrigin {
  kind: "session_message";
  messageId: string;
  sender:
    | { kind: "session"; sessionId: string; title: string | null }
    | { kind: "person"; userId: string };
  urgent?: boolean;
}

/** Whether agents may message sessions beyond their own parent and children. */
export type SessionMessageMode = "automatic" | "off";

/** A session this one spawned (`spawn_child`), as `GET /sessions/:id/children` lists it. */
export interface ChildSessionSummary {
  id: string;
  title: string | null;
  repoOwner: string | null;
  repoName: string | null;
  status: SessionStatus;
  parentSessionId: string | null;
  createdAt: number;
  updatedAt: number;
  activeDurationMs?: number;
  /** Absent on rows that predate kinds, which are owned. */
  childKind?: ChildSessionKind | null;
}
