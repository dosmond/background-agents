import { z } from "zod";
import { generatedFileCaptionSchema, generatedFileDetailsSchema } from "../generated-files";

export const artifactTypeSchema = z.enum([
  "pr",
  "screenshot",
  "video",
  "preview",
  "branch",
  "file",
]);
export type ArtifactType = z.infer<typeof artifactTypeSchema>;

export const storedFileArtifactTypeSchema = artifactTypeSchema.extract([
  "screenshot",
  "video",
  "file",
]);
export type StoredFileArtifactType = z.infer<typeof storedFileArtifactTypeSchema>;

/** Stored bytes are retrieved through protected routes, never external artifact links. */
export function isStoredFileArtifactType(type: ArtifactType): type is StoredFileArtifactType {
  return storedFileArtifactTypeSchema.safeParse(type).success;
}

/** A stored file before the session records which prompt it belongs to. */
export const generatedFileRegistrationSchema = generatedFileDetailsSchema.safeExtend({
  objectKey: z.string().regex(/^sessions\/[^/]+\/files\/[^/]+$/),
  caption: generatedFileCaptionSchema.optional(),
});
export type GeneratedFileRegistration = z.infer<typeof generatedFileRegistrationSchema>;

/**
 * Server-owned retrieval metadata. Registration/download must additionally verify
 * object-key ownership against the actual session and artifact, not just its shape.
 */
export const generatedFileArtifactMetadataSchema = generatedFileRegistrationSchema.safeExtend({
  messageId: z.string().min(1),
});
export type GeneratedFileArtifactMetadata = z.infer<typeof generatedFileArtifactMetadataSchema>;

// Artifact created by session
export const sessionArtifactSchema = z.object({
  id: z.string(),
  type: artifactTypeSchema,
  url: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.number(),
  /**
   * Last content change (epoch ms). Optional for rolling deploys — producers
   * predating PR lifecycle tracking omit it; consumers fall back to createdAt.
   */
  updatedAt: z.number().optional(),
});
export type SessionArtifact = z.infer<typeof sessionArtifactSchema>;

// ─── Pull request lifecycle ───────────────────────────────────────────────────

/** Base lifecycle of a pull request as stored (merged is terminal). */
export type PullRequestLifecycleState = "open" | "closed" | "merged";

/**
 * Stored PR state: lifecycle and draft readiness are independent facts.
 * Invariant (enforced at write boundaries): isDraft is true only while
 * lifecycleState === "open".
 */
export interface PullRequestStatus {
  lifecycleState: PullRequestLifecycleState;
  isDraft: boolean;
}

/** UI-facing status derived from PullRequestStatus. Never persisted. */
export type PullRequestDisplayStatus = "draft" | "open" | "merged" | "closed";

export function toDisplayStatus(status: PullRequestStatus): PullRequestDisplayStatus {
  if (status.lifecycleState === "merged") return "merged";
  if (status.lifecycleState === "closed") return "closed";
  return status.isDraft ? "draft" : "open";
}

// ─── Pull request checks and merge ────────────────────────────────────────────

/** Rolled-up state of one CI check (a GitHub check run or commit status). */
export type PullRequestCheckState = "success" | "failure" | "pending" | "neutral";

export interface PullRequestCheck {
  name: string;
  state: PullRequestCheckState;
  /** Where the check's details live, when the provider gives one. */
  url: string | null;
}

/** The live state of one of a session's pull requests, for its card in the session view. */
export interface SessionPullRequestStatus {
  artifactId: string;
  number: number;
  url: string;
  title: string;
  status: PullRequestStatus;
  repoOwner: string;
  repoName: string;
  headBranch: string;
  baseBranch: string;
  /** The head commit a merge from this card must still match. */
  headSha: string | null;
  additions: number | null;
  deletions: number | null;
  /** null while the provider is still computing it. */
  mergeable: boolean | null;
  /**
   * null when the provider would not list the checks (for example, a GitHub App
   * without Checks read access); an empty list means the PR has none.
   */
  checks: PullRequestCheck[] | null;
}

export interface SessionPullRequestStatusResponse {
  pullRequests: SessionPullRequestStatus[];
}

/** Roll a PR's checks up into one state: any failure wins, then anything still running. */
export function rollUpPullRequestChecks(checks: PullRequestCheck[]): PullRequestCheckState {
  if (checks.some((check) => check.state === "failure")) return "failure";
  if (checks.some((check) => check.state === "pending")) return "pending";
  return checks.some((check) => check.state === "success") ? "success" : "neutral";
}

/**
 * Typed metadata stored on `pr` artifacts. Mirrors the D1
 * session_pull_requests record's provider-derived fields; the DO artifact is a
 * live view of that record. Spread-compatible with the untyped
 * Record<string, unknown> metadata boundary.
 */
export interface PullRequestArtifactMetadata {
  number: number;
  lifecycleState: PullRequestLifecycleState;
  isDraft: boolean;
  /** Head (source) branch name. */
  head: string;
  /** Base (target) branch name. */
  base: string;
  headSha?: string;
  repoOwner: string;
  repoName: string;
  /** Stable provider repo id (canonical identity); absent on legacy rows. */
  repositoryExternalId?: string;
  /** Provider's updated_at (epoch ms) — the monotonic write guard source. */
  providerUpdatedAt?: number;
  // No `provider` field: provider is deployment state (ADR-0001).
}

/**
 * Metadata stored on branch artifacts when PR creation falls back to manual flow.
 */
export interface ManualPullRequestArtifactMetadata {
  mode: "manual_pr";
  head: string;
  base: string;
  createPrUrl: string;
  provider?: string;
}

/** Metadata stored on screenshot artifacts. */
export interface ScreenshotArtifactMetadata {
  /** R2 object key */
  objectKey: string;
  /** MIME type: image/png, image/jpeg, image/webp */
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  /** File size in bytes */
  sizeBytes: number;
  /** Viewport dimensions at capture time */
  viewport?: { width: number; height: number };
  /** URL that was screenshotted */
  sourceUrl?: string;
  /** Whether this is a full-page screenshot */
  fullPage?: boolean;
  /** Whether element annotations are overlaid */
  annotated?: boolean;
  /** Caption or description provided by the agent */
  caption?: string;
}

/** Metadata stored on video recording artifacts. */
export interface VideoArtifactMetadata {
  /** R2 object key */
  objectKey: string;
  /** MIME type for saved recordings. */
  mimeType: "video/mp4";
  /** File size in bytes */
  sizeBytes: number;
  /** Agent-provided title or description of the validation recording */
  caption: string;
  /** Recording duration in milliseconds */
  durationMs: number;
  /** Artifact creation time as epoch milliseconds */
  createdAt: number;
  /** Recording start time as epoch milliseconds */
  recordingStartedAt: number;
  /** Recording end time as epoch milliseconds */
  recordingEndedAt: number;
  /** Captured viewport dimensions */
  dimensions: { width: number; height: number };
  /** Whether recording stopped at the maximum duration */
  truncated: boolean;
  /** Recordings must not include audio */
  hasAudio?: false;
  /** Captured surface for v1 */
  captureSurface?: "browser";
  /** Artifact source */
  source?: "agent";
  /** URL at recording start */
  sourceUrl?: string;
  /** URL when recording stopped */
  endUrl?: string;
}

// Pull request info
export interface PullRequest {
  number: number;
  title: string;
  body: string;
  url: string;
  state: "open" | "closed" | "merged" | "draft";
  headRef: string;
  baseRef: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * The `/artifacts` list response is the session artifact shape verbatim — the
 * producer serializes stored artifact rows, `updatedAt` included. It reuses
 * `sessionArtifactSchema` rather than restating the fields so the two can never
 * drift (a restated copy silently stripped `updatedAt`).
 */
export const listArtifactsResponseSchema = z.object({
  artifacts: z.array(sessionArtifactSchema),
});

export type ArtifactResponse = z.infer<typeof sessionArtifactSchema>;
export type ListArtifactsResponse = z.infer<typeof listArtifactsResponseSchema>;

export interface ToolCallSummary {
  tool: string;
  summary: string;
}

export interface ArtifactInfo {
  type: ArtifactType;
  url: string;
  label: string;
  metadata?: Record<string, unknown> | null;
}

/** Message-scoped media that can be fetched from the protected media endpoint. */
export interface MediaArtifactInfo {
  id: string;
  type: "screenshot" | "video";
  mimeType?: string;
  sizeBytes?: number;
  caption?: string;
}

/** Invalid general-file metadata retains the id so delivery can report unavailability. */
export const generatedFileArtifactInfoSchema = z.discriminatedUnion("available", [
  z.strictObject({
    id: z.string().min(1),
    type: z.literal("file"),
    available: z.literal(true),
    metadata: generatedFileArtifactMetadataSchema,
  }),
  z.strictObject({
    id: z.string().min(1),
    type: z.literal("file"),
    available: z.literal(false),
  }),
]);
export type GeneratedFileArtifactInfo = z.infer<typeof generatedFileArtifactInfoSchema>;
export type StoredFileArtifactInfo = MediaArtifactInfo | GeneratedFileArtifactInfo;

export interface AgentResponse {
  mcpWarnings?: string[];
  textContent: string;
  toolCalls: ToolCallSummary[];
  artifacts: ArtifactInfo[];
  /** Media-only compatibility projection of fileArtifacts for older consumers. */
  mediaArtifacts: MediaArtifactInfo[];
  /** Canonical message-scoped collection; optional only for older producers. */
  fileArtifacts?: StoredFileArtifactInfo[];
  success: boolean;
  error?: string;
}

/** Presence wins even for an empty canonical collection; never concatenate both projections. */
export function getResponseFileArtifacts(
  response: Pick<AgentResponse, "fileArtifacts" | "mediaArtifacts">
): StoredFileArtifactInfo[] {
  return response.fileArtifacts ?? response.mediaArtifacts;
}
