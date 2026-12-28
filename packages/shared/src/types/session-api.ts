import { harnessIdSchema } from "../harnesses";
import {
  generatedFileCaptionSchema,
  generatedFileDetailsSchema,
  generatedFileSizeSchema,
} from "../generated-files";
import { z } from "zod";
import { sessionSkillSelectionSchema } from "./skills";
import {
  artifactTypeSchema,
  generatedFileRegistrationSchema,
  type AgentResponse,
  type StoredFileArtifactType,
} from "./artifacts";
import { sessionRepositoriesInputSchema } from "./repositories";
import type { EventResponse } from "./sandbox-events";
import { MAX_WEB_PROMPT_CHARS, promptContentSchema } from "./prompts";
import { modelProviderSelectionsSchema } from "./provider-accounts";
import { sessionVisibilitySchema } from "./teams";
import { childSessionKindSchema, type ChildSessionKind } from "./child-results";
import {
  messageSourceSchema,
  sessionStatusSchema,
  type SandboxStatus,
  type SessionListResponse,
  type SessionStatus,
} from "./sessions";

export const userPreferencesSchema = z.object({
  userId: z.string(),
  model: z.string().optional(),
  reasoningEffort: z.string().optional(),
  branch: z.string().optional(),
  updatedAt: z.number(),
});

export type UserPreferences = z.infer<typeof userPreferencesSchema>;

const nonEmptyStringSchema = z.string().trim().min(1);

export const MAX_CHILD_FOLLOW_UP_PROMPT_CHARS = MAX_WEB_PROMPT_CHARS;

export const slackCallbackContextSchema = z.object({
  source: z.literal("slack"),
  channel: z.string(),
  threadTs: z.string(),
  repoFullName: z.string(),
  model: z.string(),
  reasoningEffort: z.string().optional(),
  reactionMessageTs: z.string().optional(),
  /**
   * Set when the session belongs to an automation rather than an interactive
   * request. A thread follow-up completes through the same callback as an
   * `@mention` turn, so the route alone cannot tell the two apart, and only the
   * control plane knows which automation (if any) owns the thread.
   */
  automationId: z.string().optional(),
});

export type SlackCallbackContext = z.infer<typeof slackCallbackContextSchema>;

/**
 * Domain separator for the Slack activity-refresh callback. Signed into the
 * body and required by the route, so a body minted for another callback — whose
 * signature is equally valid — cannot satisfy this one. Shared so the producer
 * and the route cannot drift apart on the literal.
 */
export const SLACK_ACTIVITY_REFRESH_KIND = "slack.activity_refresh";

const linearCallbackContextBaseSchema = z.strictObject({
  source: z.literal("linear"),
  issueId: nonEmptyStringSchema,
  issueIdentifier: nonEmptyStringSchema,
  issueUrl: nonEmptyStringSchema,
  /** External Linear team used for scoped reads; absent in persisted legacy contexts. */
  linearTeamId: nonEmptyStringSchema.optional(),
  /** Settings repository when one can be resolved for this Linear message. */
  repoFullName: nonEmptyStringSchema.optional(),
  model: nonEmptyStringSchema,
  agentSessionId: nonEmptyStringSchema.optional(),
  emitToolProgressActivities: z.boolean().optional(),
});

export const linearCallbackContextSchema = z.union([
  linearCallbackContextBaseSchema.extend({
    organizationId: nonEmptyStringSchema,
    /** Installed Linear app-user identity used to verify runtime credentials. */
    appUserId: nonEmptyStringSchema,
    /** Move the issue to its team's started workflow when this message begins processing. */
    transitionIssueOnStart: z.literal(true),
  }),
  linearCallbackContextBaseSchema.extend({
    organizationId: nonEmptyStringSchema.optional(),
    appUserId: nonEmptyStringSchema.optional(),
    transitionIssueOnStart: z.literal(false).optional(),
  }),
]);

export type LinearCallbackContext = z.infer<typeof linearCallbackContextSchema>;

export const linearStartCallbackSchema = z.strictObject({
  sessionId: nonEmptyStringSchema,
  messageId: nonEmptyStringSchema,
  timestamp: z.number().refine(Number.isFinite),
  signature: nonEmptyStringSchema,
  context: linearCallbackContextSchema,
});

export type LinearStartCallback = z.infer<typeof linearStartCallbackSchema>;

export const linearCompletionCallbackPayloadSchema = z.strictObject({
  sessionId: nonEmptyStringSchema,
  messageId: nonEmptyStringSchema,
  success: z.boolean(),
  error: z.string().optional(),
  timestamp: z.number().refine(Number.isFinite),
  context: linearCallbackContextSchema,
});

export const linearCompletionCallbackSchema = linearCompletionCallbackPayloadSchema.extend({
  signature: nonEmptyStringSchema,
});

export type LinearCompletionCallback = z.infer<typeof linearCompletionCallbackSchema>;

export const linearToolCallCallbackPayloadSchema = z.strictObject({
  sessionId: nonEmptyStringSchema,
  tool: nonEmptyStringSchema,
  args: z.record(z.string(), z.unknown()),
  callId: nonEmptyStringSchema,
  status: z.string().optional(),
  timestamp: z.number().refine(Number.isFinite),
  context: linearCallbackContextSchema,
});

export const linearToolCallCallbackSchema = linearToolCallCallbackPayloadSchema.extend({
  signature: nonEmptyStringSchema,
});

export type LinearToolCallCallback = z.infer<typeof linearToolCallCallbackSchema>;

export const automationCallbackContextSchema = z.object({
  source: z.literal("automation"),
  automationId: z.string(),
  runId: z.string(),
  automationName: z.string(),
});

export type AutomationCallbackContext = z.infer<typeof automationCallbackContextSchema>;

export const callbackContextSchema = z.union([
  slackCallbackContextSchema,
  linearCallbackContextSchema,
  automationCallbackContextSchema,
]);

export type CallbackContext = z.infer<typeof callbackContextSchema>;

/**
 * Sources a public prompt caller may assert. "automation" decides who opens a
 * PR, and it, "agent", "child_result" and "session_message" are minted only on internal paths.
 */
export const publicPromptSourceSchema = messageSourceSchema.exclude([
  "automation",
  "agent",
  "child_result",
  "session_message",
]);

export const sendPromptRequestSchema = z
  .object({
    content: promptContentSchema,
    source: publicPromptSourceSchema.optional(),
    model: z.string().optional(),
    reasoningEffort: z.string().optional(),
    attachments: z.unknown().optional(),
    callbackContext: z.unknown().optional(),
  })
  .refine(
    (prompt) =>
      prompt.content.trim().length > 0 ||
      (Array.isArray(prompt.attachments) && prompt.attachments.length > 0),
    {
      message: "Prompt content must not be blank without attachments",
      path: ["content"],
    }
  );

export type SendPromptRequest = z.infer<typeof sendPromptRequestSchema>;

export const sessionBudgetUpdateSchema = z.strictObject({
  maxCostUsd: z.number().finite().positive().nullable(),
});

export type SessionBudgetUpdate = z.infer<typeof sessionBudgetUpdateSchema>;

/** Request body for POST /sessions/:parentId/children/:childId/prompt. */
export const childFollowUpPromptRequestSchema = z.strictObject({
  content: z
    .string()
    .min(1)
    .max(MAX_CHILD_FOLLOW_UP_PROMPT_CHARS)
    .refine((content) => content.trim().length > 0, { message: "content must not be blank" }),
  /** Stop the child's current turn and run this next, instead of waiting for it to finish. */
  interrupt: z.boolean().optional(),
});

export type ChildFollowUpPromptRequest = z.infer<typeof childFollowUpPromptRequestSchema>;

function hasRepositoryIdentifier(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

interface CreateSessionRepositoryFields {
  repoOwner?: string | null;
  repoName?: string | null;
  branch?: string;
}

function hasMatchingRepositoryIdentifiers(data: CreateSessionRepositoryFields): boolean {
  return hasRepositoryIdentifier(data.repoOwner) === hasRepositoryIdentifier(data.repoName);
}

function hasRepositoryForBranch(data: CreateSessionRepositoryFields): boolean {
  return hasRepositoryIdentifier(data.repoOwner) || !data.branch?.trim();
}

function hasScalarRepositoryTarget(data: CreateSessionRepositoryFields): boolean {
  return (
    hasRepositoryIdentifier(data.repoOwner) ||
    hasRepositoryIdentifier(data.repoName) ||
    Boolean(data.branch?.trim())
  );
}

function hasExclusiveSessionTarget(
  data: CreateSessionRepositoryFields & {
    repositories?: unknown[] | null;
    environmentId?: string | null;
  }
): boolean {
  // At most one target mode may be selected: a named environment
  // (environmentId), an ad-hoc repository list (repositories), or the scalar
  // repoOwner/repoName/branch form. Presence-based, not length-based: any
  // provided array selects the list mode (sessionRepositoriesInputSchema
  // separately rejects empty lists, so [] can never smuggle another mode
  // through).
  const activeModes = [
    Boolean(data.repositories),
    hasRepositoryIdentifier(data.environmentId),
    hasScalarRepositoryTarget(data),
  ].filter(Boolean).length;
  return activeModes <= 1;
}

/**
 * Where a session's sandbox runs: the deployment's sandbox provider, or the session owner's own
 * computer through the desktop app (see docs/LOCAL_SANDBOXES.md). Fixed at create.
 */
export const SANDBOX_BACKENDS = ["cloud", "local"] as const;
export const sandboxBackendSchema = z.enum(SANDBOX_BACKENDS);
export type SandboxBackend = z.infer<typeof sandboxBackendSchema>;

const createSessionRequestBaseSchema = z.object({
  teamId: z.string().min(1).nullable().optional(),
  visibility: sessionVisibilitySchema.optional(),
  repoOwner: z.string().trim().min(1).nullish(),
  repoName: z.string().trim().min(1).nullish(),
  title: z.string().optional(),
  /** Agent harness; fixed at create like base_branch. Omission means the built-in harness. */
  harness: harnessIdSchema.optional(),
  /** Where the sandbox runs; omission means "cloud". */
  sandboxBackend: sandboxBackendSchema.optional(),
  model: z.string().optional(),
  reasoningEffort: z.string().optional(),
  branch: z.string().optional(),
  /**
   * Ordered repository list ([0] = primary). Mutually exclusive with the
   * scalar repoOwner/repoName/branch fields and environmentId.
   */
  repositories: sessionRepositoriesInputSchema.optional(),
  /**
   * Launch from a named environment: its snapshotted repositories become the
   * session's repository list and sessions.environment_id records provenance
   * (design §5.5/§7.6). Mutually exclusive with repositories and the scalar
   * fields.
   */
  environmentId: z.string().trim().min(1).nullish(),
  /** Managed skills are resolved and pinned when the session is created. */
  skillSelection: sessionSkillSelectionSchema.optional(),
  includePersonalMemories: z.boolean().optional(),
  /** Explicit account/API-key choices. Omission resolves provider policy. */
  providerSelections: modelProviderSelectionsSchema.optional(),
});

export const createSessionRequestSchema = createSessionRequestBaseSchema
  .refine(hasMatchingRepositoryIdentifiers, {
    message: "repoOwner and repoName must be provided together",
    path: ["repoName"],
  })
  .refine(hasRepositoryForBranch, {
    message: "branch requires repoOwner and repoName",
    path: ["branch"],
  })
  .refine(hasExclusiveSessionTarget, {
    message: "environmentId, repositories, and repoOwner/repoName/branch are mutually exclusive",
    path: ["repositories"],
  });

export type CreateSessionRequest = z.infer<typeof createSessionRequestSchema>;

export const createSessionInputSchema = createSessionRequestBaseSchema
  .extend({
    // Profile fields accompany the identity asserted by a verified principal;
    // callers may not assert provider/user IDs or SCM credentials. The
    // control plane treats actorEmail as identity-bearing only when an
    // email-attesting Slack/Linear service signs this exact request body.
    scmLogin: z.string().optional(),
    scmName: z.string().optional(),
    scmEmail: z.string().optional(),
    actorDisplayName: z.string().optional(),
    actorEmail: z.string().optional(),
    actorAvatarUrl: z.string().optional(),
    // Set by the Slack bot for a one-to-one conversation with the actor. Integration-started
    // sessions use the owner's personal memory only then; the control plane ignores it from
    // other callers.
    directMessage: z.boolean().optional(),
    // Set by the GitHub bot when the session exists to submit a pull request review (a review
    // request or auto-review). Only such sessions may mint the reviewer App's token; the control
    // plane ignores it from other callers.
    githubReview: z.boolean().optional(),
  })
  .refine(hasMatchingRepositoryIdentifiers, {
    message: "repoOwner and repoName must be provided together",
    path: ["repoName"],
  })
  .refine(hasRepositoryForBranch, {
    message: "branch requires repoOwner and repoName",
    path: ["branch"],
  })
  .refine(hasExclusiveSessionTarget, {
    message: "environmentId, repositories, and repoOwner/repoName/branch are mutually exclusive",
    path: ["repositories"],
  });

export type CreateSessionInput = z.infer<typeof createSessionInputSchema>;

export const createMediaArtifactRequestSchema = z.discriminatedUnion("artifactType", [
  z.object({
    artifactId: z.string(),
    artifactType: artifactTypeSchema.extract(["screenshot", "video"]),
    objectKey: z.string(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    artifactId: z.string().min(1),
    artifactType: z.literal("file"),
    objectKey: z.string().min(1),
    metadata: generatedFileRegistrationSchema,
  }),
]);

export type CreateMediaArtifactRequest = z.infer<typeof createMediaArtifactRequestSchema>;

/** An agent announces a file before sending its bytes, so a refusal costs no upload. */
export const generatedFileUploadStartRequestSchema = z.strictObject({
  filename: z.string().min(1),
  sizeBytes: generatedFileSizeSchema,
  caption: generatedFileCaptionSchema.optional(),
});
export type GeneratedFileUploadStartRequest = z.infer<typeof generatedFileUploadStartRequestSchema>;

/** Where the parts go. The part numbered N holds the bytes from `(N - 1) * partBytes`. */
export const generatedFileUploadStartResponseSchema = z.object({
  artifactId: z.string().min(1),
  uploadId: z.string().min(1),
  partBytes: z.number().int().positive(),
});
export type GeneratedFileUploadStartResponse = z.infer<
  typeof generatedFileUploadStartResponseSchema
>;

export const generatedFilePartSchema = z.strictObject({
  partNumber: z.number().int().positive(),
  etag: z.string().min(1),
});
export type GeneratedFilePart = z.infer<typeof generatedFilePartSchema>;

export const generatedFileUploadCompleteRequestSchema =
  generatedFileUploadStartRequestSchema.extend({
    uploadId: z.string().min(1),
    parts: z.array(generatedFilePartSchema).min(1),
  });
export type GeneratedFileUploadCompleteRequest = z.infer<
  typeof generatedFileUploadCompleteRequestSchema
>;

/** A link anyone holding it can download the file from, without signing in, until it expires. */
export const generatedFileDownloadLinkSchema = z.object({
  url: z.url(),
  expiresAt: z.number().int().positive(),
});
export type GeneratedFileDownloadLink = z.infer<typeof generatedFileDownloadLinkSchema>;

/** Successful durable registration, not confirmation of Slack publication. */
export const generatedFileUploadResponseSchema = generatedFileDetailsSchema.safeExtend({
  artifactId: z.string().min(1),
});
export type GeneratedFileUploadResponse = z.infer<typeof generatedFileUploadResponseSchema>;

export const createSessionResponseSchema = z.object({
  sessionId: z.string().min(1),
  status: sessionStatusSchema,
});

export type CreateSessionResponse = z.infer<typeof createSessionResponseSchema>;

export const sendPromptResponseSchema = z.object({
  messageId: z.string().min(1),
  status: z.literal("queued").optional(),
  /** True when the request's clientRequestId named a prompt the session had already queued. */
  deduplicated: z.boolean().optional(),
});

export type SendPromptResponse = z.infer<typeof sendPromptResponseSchema>;

/**
 * Control-plane path the github-bot calls, actorless, once a review session exists and before
 * prompting it: it records the session as its pull request's current review and cancels the one
 * it replaced. Shared so the bot's URL and the route cannot drift apart.
 */
export const GITHUB_REVIEW_SUPERSEDE_PATH = "/github/reviews/supersede";

export const githubReviewSupersedeRequestSchema = z.strictObject({
  sessionId: z.string().trim().min(1).max(128),
  repositoryId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  pullNumber: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});

export type GitHubReviewSupersedeRequest = z.infer<typeof githubReviewSupersedeRequestSchema>;

export const githubReviewSupersedeResponseSchema = z.object({
  /** Displaced reviews whose cancel succeeded (or that had already ended). */
  cancelledSessionIds: z.array(z.string()),
  /** Displaced reviews whose cancel failed; the next review of the pull request retries them. */
  cancelPendingSessionIds: z.array(z.string()),
});

export type GitHubReviewSupersedeResponse = z.infer<typeof githubReviewSupersedeResponseSchema>;

/** Error code of the 409 the control plane returns for a github-bot prompt to a displaced review. */
export const REVIEW_SUPERSEDED_CODE = "review_superseded";

/**
 * Commit status context of a GitHub bot review. The bot writes it `pending` on the pull request's
 * head when the review starts; the control plane replaces it when the review prompt ends. Fixed,
 * so branch protection can require it.
 */
export const GITHUB_REVIEW_STATUS_CONTEXT = "open-inspect/review";

/**
 * The callback context the github-bot attaches to a review prompt whose `pending` commit status
 * it wrote. The control plane accepts it only from the github-bot, for a review session's own
 * repository, and replaces that status when the prompt ends.
 */
export const githubReviewCallbackContextSchema = z.strictObject({
  source: z.literal("github_review"),
  repositoryId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  repoOwner: z.string().min(1),
  repoName: z.string().min(1),
  /** The head commit the pending status was written on. */
  headSha: z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/),
});

export type GitHubReviewCallbackContext = z.infer<typeof githubReviewCallbackContextSchema>;

/** The session page a review's commit status links to. */
export function githubReviewStatusTargetUrl(webAppUrl: string, sessionId: string): string {
  return `${webAppUrl.replace(/\/+$/, "")}/session/${encodeURIComponent(sessionId)}`;
}

/**
 * Whether a review commit status was written for `sessionId`: its target is that session's page.
 * Statuses have no compare-and-swap, so a writer uses this to leave a newer review's status alone.
 */
export function isGitHubReviewStatusOf(targetUrl: string | null, sessionId: string): boolean {
  return targetUrl?.endsWith(`/session/${encodeURIComponent(sessionId)}`) ?? false;
}

/** @deprecated Import SessionListResponse from ./sessions. */
export type ListSessionsResponse = SessionListResponse;

/** Request body for POST /sessions/:parentId/children. */
export const spawnChildSessionRequestSchema = z.object({
  title: z.string(),
  prompt: z.string(),
  repoOwner: z.string().optional(),
  repoName: z.string().optional(),
  model: z.string().optional(),
  reasoningEffort: z.string().optional(),
  /**
   * Whom the child works for. Sandbox tools always send it; a request without it comes from a
   * runtime that predates kinds and gets `owned`, which is what every child was before.
   */
  kind: childSessionKindSchema.optional(),
});

export type SpawnChildSessionRequest = z.infer<typeof spawnChildSessionRequestSchema>;

/** Request body for POST /sessions/:parentId/children/:childId/cancel. */
export const cancelChildSessionRequestSchema = z.object({
  cancelNested: z.boolean().optional(),
  /** Cancel even though an owned child of the cancelled session is still running. */
  force: z.boolean().optional(),
});

/** Request body for POST /sessions/:id/archive; an empty body means no options. */
export const archiveSessionRequestSchema = z.object({
  /** Archive even though owned children are still running; they are stopped and archived too. */
  force: z.boolean().optional(),
});
export type ArchiveSessionRequest = z.infer<typeof archiveSessionRequestSchema>;

/** Error code of the 502 returned when a session was archived but some of its owned children were not. */
export const OWNED_CHILDREN_NOT_ARCHIVED_CODE = "owned_children_not_archived";

/** Error code of the 409 returned when closing a session would strand its running owned children. */
export const OWNED_CHILDREN_RUNNING_CODE = "owned_children_running";

/** The 409 body a close request gets while owned children are mid-run. */
export const ownedChildrenRunningResponseSchema = z.object({
  error: z.string(),
  code: z.literal(OWNED_CHILDREN_RUNNING_CODE),
  runningChildren: z.array(z.object({ id: z.string(), title: z.string().nullable() })),
});
export type OwnedChildrenRunningResponse = z.infer<typeof ownedChildrenRunningResponseSchema>;

/** Response of taking over (person) or releasing (parent agent) an owned child. */
export const childOwnershipResponseSchema = z.object({
  sessionId: z.string(),
  childKind: childSessionKindSchema,
  /** False when the child already belonged to the person. */
  changed: z.boolean(),
});
export type ChildOwnershipResponse = z.infer<typeof childOwnershipResponseSchema>;

export type CancelChildSessionRequest = z.infer<typeof cancelChildSessionRequestSchema>;

/** Trajectory events one child read returns when its `trajectoryLimit` is omitted. */
export const DEFAULT_CHILD_TRAJECTORY_EVENT_LIMIT = 200;
/** Largest `trajectoryLimit` one child read accepts. */
export const MAX_CHILD_TRAJECTORY_EVENT_LIMIT = 1000;

/** Returned by the child Durable Object's GET /internal/child-summary. */
export interface ChildSessionFinalResponse extends AgentResponse {
  messageId: string;
  completedAt: number | null;
  eventCount: number;
  eventLimitReached: boolean;
}

export interface ChildSessionTrajectory {
  events: EventResponse[];
  hasMore: boolean;
  cursor?: string;
  limit: number;
}

/** Discovery only: no object keys, URLs, or download authorization. */
export interface ChildStoredFileSummary {
  id: string;
  type: StoredFileArtifactType;
  filename?: string;
  caption?: string;
  available?: boolean;
}

export interface ChildSessionDetail {
  session: {
    id: string;
    title: string;
    status: SessionStatus;
    /** Whom the child works for; added by the router from the session index. */
    kind?: ChildSessionKind;
    repoOwner: string | null;
    repoName: string | null;
    branchName: string | null;
    model: string;
    createdAt: number;
    updatedAt: number;
  };
  sandbox: { status: SandboxStatus } | null;
  hasUnfinishedPrompt?: boolean;
  fileArtifacts?: ChildStoredFileSummary[];
  artifacts: Array<{ type: string; url: string; metadata: unknown }>;
  recentEvents: Array<{ type: string; data: unknown; createdAt: number }>;
  finalResponse?: ChildSessionFinalResponse | null;
  trajectory?: ChildSessionTrajectory;
}
