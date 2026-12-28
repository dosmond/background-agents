import { Hono } from "hono";
import {
  formatGeneratedFileDisposition,
  GENERATED_FILE_MAX_BYTES,
  GENERATED_FILE_MAX_BYTES_PER_SESSION,
  GENERATED_FILE_MAX_COUNT_PER_SESSION,
  GENERATED_FILE_PART_BYTES,
  generatedFilePartCount,
  getGeneratedFileMimeType,
  normalizeGeneratedFileFilename,
} from "@open-inspect/shared/generated-files";
import {
  generatedFileArtifactMetadataSchema,
  type GeneratedFileArtifactMetadata,
} from "@open-inspect/shared/types/artifacts";
import {
  generatedFileUploadCompleteRequestSchema,
  generatedFileUploadStartRequestSchema,
  type GeneratedFileDownloadLink,
  type GeneratedFilePart,
  type GeneratedFileUploadResponse,
  type GeneratedFileUploadStartResponse,
} from "@open-inspect/shared/types/session-api";
import { z } from "zod";
import { generateId } from "../auth/crypto";
import { createLogger } from "../logger";
import { admit } from "../routing/admit";
import type { ControlPlaneHonoEnv } from "../routing/hono-env";
import type { NormalizedArtifactResponse } from "../session/artifacts";
import {
  FILE_DOWNLOAD_LINK_TTL_MS,
  signFileDownload,
  verifyFileDownload,
} from "../session/file-download-signature";
import type { Env } from "../types";
import { parseBody } from "./body";
import { parseQuery } from "./query";
import { parseByteRangeHeader } from "./requests/byte-range";
import {
  createPartialStoredObjectResponse,
  createRangeNotSatisfiableResponse,
  createStoredObjectResponse,
} from "./responses/stored-object-response";
import {
  getSessionArtifactFromRuntime,
  listSessionArtifactsFromRuntime,
  persistMediaArtifact,
} from "./session-media-artifacts";
import { dispatchSession, type SessionRouteContext } from "./session-route";
import {
  error,
  json,
  NO_AUTHORIZATION,
  requireSession,
  SCM_AGNOSTIC_HANDLER_AUTHENTICATED_ROUTE,
  SCM_AGNOSTIC_SANDBOX_ROUTE,
  SCM_AGNOSTIC_USER_OR_SERVICE_ROUTE,
} from "./shared";

const logger = createLogger("router:session-files");

const ARTIFACT_ID_PATTERN = /^[A-Za-z0-9-]+$/;

const uploadQuerySchema = z.object({
  uploadId: z.string({ error: "uploadId is required" }).min(1, "uploadId is required"),
});

const downloadQuerySchema = z.object({
  expires: z.string().regex(/^\d+$/).transform(Number),
  signature: z.string().min(1),
});

type FileParams = { id: string; artifactId: string };

/** The key is always built here, so an upload can only ever write to its own session's files. */
function buildFileObjectKey(sessionId: string, artifactId: string): string {
  return `sessions/${sessionId}/files/${artifactId}`;
}

function parseFilename(filename: string): string | Response {
  try {
    return normalizeGeneratedFileFilename(filename);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Invalid filename", 400);
  }
}

/** The metadata of a file this session stored, or null when the artifact is anything else. */
function fileMetadata(
  sessionId: string,
  artifact: NormalizedArtifactResponse | null
): GeneratedFileArtifactMetadata | null {
  if (artifact?.type !== "file") return null;
  const parsed = generatedFileArtifactMetadataSchema.safeParse(artifact.metadata);
  if (!parsed.success) return null;
  return parsed.data.objectKey === buildFileObjectKey(sessionId, artifact.id) ? parsed.data : null;
}

/** The refusal when a session has no room for another file of this size. */
async function refuseOverLimit(
  sessionId: string,
  sizeBytes: number,
  ctx: SessionRouteContext
): Promise<Response | null> {
  const artifacts = await listSessionArtifactsFromRuntime(sessionId, ctx);
  if (artifacts instanceof Response) return artifacts;
  const files = artifacts.filter((artifact) => artifact.type === "file");
  if (files.length >= GENERATED_FILE_MAX_COUNT_PER_SESSION) {
    return error(
      `Session file limit of ${GENERATED_FILE_MAX_COUNT_PER_SESSION} uploads exceeded`,
      429
    );
  }
  const storedBytes = files.reduce(
    (total, file) => total + (fileMetadata(sessionId, file)?.sizeBytes ?? 0),
    0
  );
  if (storedBytes + sizeBytes > GENERATED_FILE_MAX_BYTES_PER_SESSION) {
    return error(
      `Session files may total at most ${GENERATED_FILE_MAX_BYTES_PER_SESSION} bytes`,
      429
    );
  }
  return null;
}

async function handleUploadStart(
  request: Request,
  env: Env,
  params: { id: string },
  ctx: SessionRouteContext
): Promise<Response> {
  const body = await parseBody(request, generatedFileUploadStartRequestSchema);
  if (body instanceof Response) return body;
  const filename = parseFilename(body.filename);
  if (filename instanceof Response) return filename;
  const refusal = await refuseOverLimit(params.id, body.sizeBytes, ctx);
  if (refusal) return refusal;

  const artifactId = generateId();
  const uploadId = await env.MEDIA_BUCKET.createMultipartUpload(
    buildFileObjectKey(params.id, artifactId),
    { contentType: getGeneratedFileMimeType(filename) }
  );
  return json(
    {
      artifactId,
      uploadId,
      partBytes: GENERATED_FILE_PART_BYTES,
    } satisfies GeneratedFileUploadStartResponse,
    201
  );
}

/** Streams one part into storage without buffering it. */
async function handleUploadPart(
  request: Request,
  env: Env,
  params: FileParams & { partNumber: string }
): Promise<Response> {
  if (!ARTIFACT_ID_PATTERN.test(params.artifactId)) return error("Invalid artifact ID", 400);
  const query = parseQuery(request, uploadQuerySchema);
  if (query instanceof Response) return query;
  const partNumber = Number(params.partNumber);
  if (
    !/^\d+$/.test(params.partNumber) ||
    partNumber < 1 ||
    partNumber > generatedFilePartCount(GENERATED_FILE_MAX_BYTES)
  ) {
    return error("Invalid part number", 400);
  }
  const contentLength = Number(request.headers.get("Content-Length") ?? 0);
  if (!request.body || !Number.isInteger(contentLength) || contentLength <= 0) {
    return error("A part needs a body with a Content-Length", 411);
  }
  if (contentLength > GENERATED_FILE_PART_BYTES) {
    return error(`A part must be ${GENERATED_FILE_PART_BYTES} bytes or smaller`, 413);
  }

  const part = await env.MEDIA_BUCKET.uploadPart(
    buildFileObjectKey(params.id, params.artifactId),
    query.uploadId,
    partNumber,
    request.body
  );
  return json(part satisfies GeneratedFilePart);
}

/**
 * Join the parts and register the file with the session. Safe to repeat when the response was lost:
 * a registered file answers as it did the first time, and joined parts are not joined again.
 */
async function handleUploadComplete(
  request: Request,
  env: Env,
  params: FileParams,
  ctx: SessionRouteContext
): Promise<Response> {
  const { id: sessionId, artifactId } = params;
  if (!ARTIFACT_ID_PATTERN.test(artifactId)) return error("Invalid artifact ID", 400);
  const body = await parseBody(request, generatedFileUploadCompleteRequestSchema);
  if (body instanceof Response) return body;
  const filename = parseFilename(body.filename);
  if (filename instanceof Response) return filename;
  if (body.parts.length !== generatedFilePartCount(body.sizeBytes)) {
    return error("The upload is missing parts", 400);
  }

  const registered = await getSessionArtifactFromRuntime(sessionId, artifactId, ctx);
  if (registered instanceof Response) return registered;
  if (registered) {
    const metadata = fileMetadata(sessionId, registered);
    if (!metadata) return error("Artifact is not a file", 409);
    return json(
      {
        artifactId,
        filename: metadata.filename,
        mimeType: metadata.mimeType,
        sizeBytes: metadata.sizeBytes,
      } satisfies GeneratedFileUploadResponse,
      201
    );
  }

  const storage = env.MEDIA_BUCKET;
  const objectKey = buildFileObjectKey(sessionId, artifactId);
  const refusal = await refuseOverLimit(sessionId, body.sizeBytes, ctx);
  if (refusal) return refusal;

  let joinError: unknown = null;
  try {
    await storage.completeMultipartUpload(objectKey, body.uploadId, body.parts);
  } catch (cause) {
    joinError = cause;
  }
  // An earlier attempt may have joined the parts already, so the object decides, not the error.
  const stored = await storage.head(objectKey);
  if (!stored) {
    logger.error("files.upload.join_failed", {
      session_id: sessionId,
      artifact_id: artifactId,
      request_id: ctx.request_id,
      trace_id: ctx.trace_id,
      error: joinError instanceof Error ? joinError : String(joinError),
    });
    return error("Failed to join the uploaded parts", 502);
  }
  if (stored.size !== body.sizeBytes) {
    await storage.delete(objectKey);
    return error(`Uploaded ${stored.size} bytes, expected ${body.sizeBytes}`, 400);
  }

  const details = {
    filename,
    mimeType: getGeneratedFileMimeType(filename),
    sizeBytes: body.sizeBytes,
  };
  const persistError = await persistMediaArtifact({
    sessionId,
    artifactId,
    artifactType: "file",
    objectKey,
    metadata: { ...details, objectKey, ...(body.caption ? { caption: body.caption } : {}) },
    storage,
    ctx,
    parseFallback: "Failed to persist file artifact",
  });
  if (persistError) return persistError;

  return json({ artifactId, ...details } satisfies GeneratedFileUploadResponse, 201);
}

async function handleUploadAbort(
  request: Request,
  env: Env,
  params: FileParams
): Promise<Response> {
  if (!ARTIFACT_ID_PATTERN.test(params.artifactId)) return error("Invalid artifact ID", 400);
  const query = parseQuery(request, uploadQuerySchema);
  if (query instanceof Response) return query;
  await env.MEDIA_BUCKET.abortMultipartUpload(
    buildFileObjectKey(params.id, params.artifactId),
    query.uploadId
  );
  return new Response(null, { status: 204 });
}

async function handleDownloadLink(
  request: Request,
  env: Env,
  params: FileParams,
  ctx: SessionRouteContext
): Promise<Response> {
  const { id: sessionId, artifactId } = params;
  if (!ARTIFACT_ID_PATTERN.test(artifactId)) return error("Invalid artifact ID", 400);
  const artifact = await getSessionArtifactFromRuntime(sessionId, artifactId, ctx);
  if (artifact instanceof Response) return artifact;
  if (!fileMetadata(sessionId, artifact)) return error("File not found", 404);

  const expiresAt = Date.now() + FILE_DOWNLOAD_LINK_TTL_MS;
  const url = new URL(
    `/sessions/${encodeURIComponent(sessionId)}/files/${artifactId}/content`,
    env.WORKER_URL || request.url
  );
  // In the query, never the path: request logs record the path.
  url.searchParams.set("expires", String(expiresAt));
  url.searchParams.set(
    "signature",
    await signFileDownload({ sessionId, artifactId, expiresAt }, env.TOKEN_ENCRYPTION_KEY)
  );
  return json({ url: url.toString(), expiresAt } satisfies GeneratedFileDownloadLink);
}

/** Serves the bytes to whoever holds a signed link, in ranges so a download can resume. */
async function handleFileContent(
  request: Request,
  env: Env,
  params: FileParams,
  ctx: SessionRouteContext
): Promise<Response> {
  const { id: sessionId, artifactId } = params;
  const query = parseQuery(request, downloadQuerySchema);
  const allowed =
    !(query instanceof Response) &&
    (await verifyFileDownload(
      { sessionId, artifactId, expiresAt: query.expires },
      query.signature,
      env.TOKEN_ENCRYPTION_KEY,
      Date.now()
    ));
  if (!allowed) return error("This download link is invalid or has expired", 403);

  const artifact = await getSessionArtifactFromRuntime(sessionId, artifactId, ctx);
  if (artifact instanceof Response) return artifact;
  const metadata = fileMetadata(sessionId, artifact);
  if (!metadata) return error("File not found", 404);

  const rangeHeader = request.headers.get("Range");
  const range = rangeHeader ? parseByteRangeHeader(rangeHeader, metadata.sizeBytes) : null;
  if (rangeHeader && !range) return createRangeNotSatisfiableResponse(metadata.sizeBytes);
  const object = await env.MEDIA_BUCKET.get(
    metadata.objectKey,
    range ? { range: { offset: range.start, length: range.length } } : undefined
  );
  if (!object) {
    logger.warn("files.download.object_missing", {
      session_id: sessionId,
      artifact_id: artifactId,
      object_key: metadata.objectKey,
      request_id: ctx.request_id,
      trace_id: ctx.trace_id,
    });
    return error("File not found", 404);
  }

  const response = range
    ? createPartialStoredObjectResponse(object.body, object, metadata.mimeType, range)
    : createStoredObjectResponse(object.body, object, metadata.mimeType);
  // An agent chose these bytes, so a browser must save them and never render them on this origin.
  response.headers.set("Content-Disposition", formatGeneratedFileDisposition(metadata.filename));
  response.headers.set("X-Content-Type-Options", "nosniff");
  return response;
}

export const sessionFileRoutes = new Hono<ControlPlaneHonoEnv>();

const SANDBOX_UPLOAD_POLICY = {
  ...SCM_AGNOSTIC_SANDBOX_ROUTE,
  authorization: NO_AUTHORIZATION,
} as const;

sessionFileRoutes.post("/sessions/:id/files", admit(SANDBOX_UPLOAD_POLICY), (c) =>
  dispatchSession(c, handleUploadStart)
);
sessionFileRoutes.put(
  "/sessions/:id/files/:artifactId/parts/:partNumber",
  admit(SANDBOX_UPLOAD_POLICY),
  (c) => dispatchSession(c, handleUploadPart)
);
sessionFileRoutes.post(
  "/sessions/:id/files/:artifactId/complete",
  admit(SANDBOX_UPLOAD_POLICY),
  (c) => dispatchSession(c, handleUploadComplete)
);
sessionFileRoutes.delete("/sessions/:id/files/:artifactId", admit(SANDBOX_UPLOAD_POLICY), (c) =>
  dispatchSession(c, handleUploadAbort)
);
sessionFileRoutes.get(
  "/sessions/:id/files/:artifactId",
  admit({
    ...SCM_AGNOSTIC_USER_OR_SERVICE_ROUTE,
    authorization: requireSession("read"),
    cacheControl: "private, no-store",
    // The phone app opens the link it gets in the system browser.
    personalAccessTokens: "accept",
  }),
  (c) => dispatchSession(c, handleDownloadLink)
);
sessionFileRoutes.get(
  "/sessions/:id/files/:artifactId/content",
  admit({
    ...SCM_AGNOSTIC_HANDLER_AUTHENTICATED_ROUTE,
    authorization: NO_AUTHORIZATION,
    cacheControl: "private, no-store",
  }),
  (c) => dispatchSession(c, handleFileContent)
);
