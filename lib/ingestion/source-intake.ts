import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { and, eq, isNull } from "drizzle-orm";
import { adminSql, db } from "@/lib/db-config";
import { withDatabaseRetry } from "@/lib/db-retry";
import { scoped, type RowTag } from "@/lib/scoped";
import { documents, files, ingestionJobs, type SourceStatus } from "@/lib/db-schema";
import { getUsageSummary, recordUsageEvent, recordUsageEventStrict } from "@/lib/billing/usage";
import { getUserMaxUploadBytes } from "@/lib/uploads/limits";
import { extractTextFromBuffer } from "@/lib/ingestion/extract";
import { chunkContent } from "@/lib/chunking";
import { generateEmbeddings } from "@/lib/embeddings";
import { deleteBlob, downloadBlobToBuffer } from "@/lib/storage/blob";
import { env, requireEnv } from "@/lib/env";
import { ingestSourceViaPython, PermanentIngestError } from "@/lib/ingestion/python-engine";
import { ensurePersonalWorkspace } from "@/lib/workspace";
import { hardDeleteSource, pythonEngineConfigured } from "@/lib/ingestion/source-delete";
import {
  completeReservedSourceUpload,
  parseSourceUploadMetadata,
  isRetryableSourceError,
  retryDelayMinutes,
  MAX_SOURCE_ATTEMPTS,
  shouldRetrySource,
  sourceUploadPath,
  validateSourceUploadAllowance,
  type CompletedSourceBlob,
  type SourceUploadCompletionPayload,
  type SourceUploadMetadata,
} from "@/lib/ingestion/source-intake-policy";

export {
  parseSourceUploadCompletionPayload,
  completeReservedSourceUpload,
  parseSourceUploadMetadata,
  isRetryableSourceError,
  retryDelayMinutes,
  shouldRetrySource,
  SourceIntakeError,
  validateSourceUploadAllowance,
  validateCompletedSourceBlob,
} from "@/lib/ingestion/source-intake-policy";
export type {
  CompletedSourceBlob,
  SourceUploadCompletionPayload,
  SourceUploadMetadata,
} from "@/lib/ingestion/source-intake-policy";

const PROCESSING_STALE_MINUTES = 10;
const UPLOAD_STALE_HOURS = 24;

export interface SourceSummary {
  id: number;
  name: string;
  size: number;
  type: string;
  status: SourceStatus;
  processingError: string | null;
}

export interface SourceUploadReservation {
  source: SourceSummary;
  uploadPath: string;
  clientToken: string;
}

export async function reserveSourceUpload(input: {
  userId: string;
  metadata: SourceUploadMetadata;
  callbackUrl: string;
}): Promise<SourceUploadReservation> {
  const metadata = parseSourceUploadMetadata(input.metadata);
  const blobToken = requireEnv("BLOB_READ_WRITE_TOKEN");

  const [usage, uploadLimit] = await Promise.all([
    getUsageSummary(input.userId),
    getUserMaxUploadBytes(input.userId),
  ]);

  validateSourceUploadAllowance(metadata, usage, uploadLimit);

  const workspaceId = await ensurePersonalWorkspace(input.userId);

  const [[source]] = await scoped(workspaceId).batch([
    db
      .insert(files)
      .values({
        workspaceId,
        name: metadata.name,
        size: metadata.size,
        type: metadata.type,
        userId: input.userId,
        status: "uploading",
        updatedAt: new Date(),
      })
      .returning(),
  ]);

  const uploadPath = sourceUploadPath(input.userId, source.id, metadata.name);

  try {
    // Saved before the bytes exist: a delete then removes them even if storage never reports the upload.
    await scoped(workspaceId).batch([
      db.update(files).set({ storageKey: uploadPath }).where(and(eq(files.id, source.id), eq(files.workspaceId, workspaceId))),
    ]);
    const clientToken = await generateClientTokenFromReadWriteToken({
      token: blobToken,
      pathname: uploadPath,
      allowedContentTypes: [metadata.type],
      maximumSizeInBytes: metadata.size,
      addRandomSuffix: false,
      validUntil: Date.now() + 15 * 60 * 1000,
      onUploadCompleted: {
        callbackUrl: input.callbackUrl,
        tokenPayload: JSON.stringify({
          sourceId: source.id,
          userId: input.userId,
        } satisfies SourceUploadCompletionPayload),
      },
    });

    return {
      source: {
        id: source.id,
        name: source.name,
        size: source.size,
        type: source.type,
        status: source.status,
        processingError: source.processingError,
      },
      uploadPath,
      clientToken,
    };
  } catch (error) {
    await scoped(workspaceId).batch([
      db
        .update(files)
        .set({
          status: "failed",
          processingError: "Could not prepare private upload",
          updatedAt: new Date(),
        })
        .where(and(eq(files.id, source.id), eq(files.workspaceId, workspaceId))),
    ]);
    throw error;
  }
}

export async function completeSourceUpload(input: {
  payload: SourceUploadCompletionPayload;
  blob: CompletedSourceBlob;
}) {
  const workspaceId = await ensurePersonalWorkspace(input.payload.userId);
  const result = await completeReservedSourceUpload(
    {
      sourceId: input.payload.sourceId,
      userId: input.payload.userId,
      blob: input.blob,
    },
    {
      loadSource: async (sourceId, userId) => {
        const [source] = await scoped(workspaceId).batch([
          db.query.files.findFirst({
            where: and(
              eq(files.id, sourceId),
              eq(files.userId, userId),
              eq(files.workspaceId, workspaceId),
              isNull(files.deletedAt)
            ),
          }),
        ]);
        return source ?? null;
      },
      deleteBlob,
      transitionToQueued: async (source, blob) => {
        const transitioned = await scoped(workspaceId).sql`
          WITH source AS (
            UPDATE "files"
            SET
              "storage_key" = ${blob.pathname},
              "storage_url" = ${blob.url},
              "status" = 'queued',
              "processing_error" = NULL,
              "updated_at" = now()
            WHERE "id" = ${source.id}
              AND "user_id" = ${source.userId}
              AND "workspace_id" = ${workspaceId}
              AND "status" = 'uploading'
              AND "deleted_at" IS NULL
            RETURNING "id"
          )
          INSERT INTO "ingestion_jobs" ("file_id", "status", "attempts", "created_at", "updated_at")
          SELECT "id", 'queued', 0, now(), now() FROM source
          ON CONFLICT DO NOTHING
          RETURNING "file_id"
        `;
        return transitioned.length > 0;
      },
      recordStorageUsage: async (source) => {
        await recordUsageEventStrict({
          userId: source.userId,
          metric: "storage_gb_day",
          quantity: Math.ceil((source.size / (1024 * 1024 * 1024)) * 1000),
          unit: "gb_day",
          sourceType: "upload",
          sourceId: String(source.id),
          isEstimated: true,
          idempotencyKey: `source:${source.id}:storage`,
        });
      },
    }
  );

  if (result.queued) {
    console.info("[SourceIntake] queued", { sourceId: input.payload.sourceId });
  }
  return result;
}

function dataUriToBuffer(dataUri: string) {
  const match = dataUri.match(/^data:(.+);base64,(.+)$/);
  if (!match) throw new Error("Invalid legacy Source data");
  return Buffer.from(match[2], "base64");
}

async function processClaimedSource(job: {
  id: number;
  fileId: number;
  workspaceId: string;
  attempts: number;
}) {
  // The claim is the one cross-workspace step; everything about the Source itself runs inside its workspace.
  const ws = scoped(job.workspaceId);
  const [source] = await ws.batch([
    db.query.files.findFirst({ where: and(eq(files.id, job.fileId), eq(files.workspaceId, job.workspaceId)) }),
  ]);
  if (!source) {
    console.warn("[SourceIntake] claimed Source no longer exists", {
      sourceId: job.fileId,
      jobId: job.id,
    });
    return { sourceId: job.fileId, status: "failed" as const, error: "Source not found" };
  }

  try {
    if (env.INGEST_ENGINE === "python") {
      // Python owns parse/chunk/embed/activate and has already set the Source to ready.
      const indexed = await ingestSourceViaPython(source);
      await ws.batch([
        db.update(files).set({ updatedAt: new Date() }).where(eq(files.id, source.id)),
        db
          .update(ingestionJobs)
          .set({
            status: "completed",
            lastError: null,
            nextRetryAt: null,
            finishedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(ingestionJobs.id, job.id)),
      ]);
      console.info("[SourceIntake] ready (python)", { sourceId: source.id, chunks: indexed.chunks });
      return { sourceId: source.id, status: "ready" as const, chunks: indexed.chunks };
    }
    const bytes = source.storageUrl
      ? await downloadBlobToBuffer(source.storageUrl)
      : source.fileData
        ? dataUriToBuffer(source.fileData)
        : null;
    if (!bytes) throw new PermanentIngestError("The original file was never stored. Remove this source and add the file again.");

    const sourceBuffer = bytes instanceof ArrayBuffer
      ? Buffer.from(new Uint8Array(bytes))
      : Buffer.from(bytes);
    const extraction = await extractTextFromBuffer({
      buffer: sourceBuffer,
      fileName: source.name,
      mimeType: source.type,
    });
    const chunks = await chunkContent(extraction.extractedText, {
      fileName: source.name,
      numPages: extraction.numPages,
    });
    const embeddings = await generateEmbeddings(chunks.map((chunk) => chunk.content));

    const queries: any[] = [
      db.delete(documents).where(eq(documents.fileId, source.id)),
    ];
    if (chunks.length > 0) {
      queries.push(
        db.insert(documents).values(
          chunks.map((chunk, index) => ({
            fileId: source.id,
            chunkIndex: chunk.metadata.chunkIndex,
            content: chunk.content,
            metadata: chunk.metadata,
            embeddings: embeddings[index],
          }))
        )
      );
    }
    queries.push(
      db
        .update(files)
        .set({
          extractedText: extraction.extractedText,
          textBytes: extraction.extractedText.length,
          status: "ready",
          processingError: null,
          updatedAt: new Date(),
        })
        .where(eq(files.id, source.id)),
      db
        .update(ingestionJobs)
        .set({
          status: "completed",
          lastError: null,
          nextRetryAt: null,
          finishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(ingestionJobs.id, job.id))
    );
    await ws.batch(queries as [any]);

    await recordUsageEvent({
      userId: source.userId,
      metric: "embedding_input_tokens",
      quantity: Math.ceil(extraction.extractedText.length / 4),
      unit: "tokens",
      sourceType: "ingest",
      sourceId: String(source.id),
      isEstimated: true,
      idempotencyKey: `source:${source.id}:embedding:v1`,
    });

    console.info("[SourceIntake] ready", { sourceId: source.id, chunks: chunks.length });
    return { sourceId: source.id, status: "ready" as const, chunks: chunks.length };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown Source intake error";
    const retrying =
      !(error instanceof PermanentIngestError) &&
      isRetryableSourceError(message) &&
      shouldRetrySource(job.attempts);
    const nextRetryAt = retrying
      ? new Date(Date.now() + retryDelayMinutes(job.attempts) * 60 * 1000)
      : null;

    await ws.batch([
      db
        .update(files)
        .set({
          status: retrying ? "retrying" : "failed",
          processingError: message,
          updatedAt: new Date(),
        })
        .where(eq(files.id, source.id)),
      db
        .update(ingestionJobs)
        .set({
          status: retrying ? "queued" : "failed",
          lastError: message,
          nextRetryAt,
          finishedAt: retrying ? null : new Date(),
          updatedAt: new Date(),
        })
        .where(eq(ingestionJobs.id, job.id)),
    ]);

    console.error("[SourceIntake] processing failed", {
      sourceId: source.id,
      attempts: job.attempts,
      retrying,
      error: message,
    });
    return {
      sourceId: source.id,
      status: retrying ? ("retrying" as const) : ("failed" as const),
      error: message,
      nextRetryAt,
    };
  }
}

export type IntakeScope = { userId?: string; workspaceId?: string; sourceId?: number };

// A request from a signed-in user is confined to their workspace. The scope-less run (the cron worker) is the legacy
// engine's queue boundary: it claims across workspaces, so it uses the owner connection. Python-engine queueing goes
// through the SECURITY DEFINER functions instead (drizzle/0013).
export function intakeQuery(scope: IntakeScope): RowTag {
  if (scope.workspaceId) return scoped(scope.workspaceId).sql;
  return async <T>(strings: TemplateStringsArray, ...values: unknown[]) => (await adminSql(strings, ...values)) as unknown as T[];
}

/** Fail Sources whose upload, or browser-side intake, never finished. Both engines need this; it never touches a job. */
export async function failAbandonedIntake(scope: IntakeScope = {}) {
  const query = intakeQuery(scope);
  const scopedUserId = scope.userId ?? null;
  const scopedWorkspaceId = scope.workspaceId ?? null;
  const scopedSourceId = scope.sourceId ?? null;

  const staleUploads = await query`
    UPDATE "files"
    SET
      "status" = 'failed',
      "processing_error" = 'Upload did not complete within 24 hours',
      "updated_at" = now()
    WHERE "status" = 'uploading'
      AND (${scopedUserId}::text IS NULL OR "user_id" = ${scopedUserId})
      AND (${scopedWorkspaceId}::uuid IS NULL OR "workspace_id" = ${scopedWorkspaceId})
      AND (${scopedSourceId}::int IS NULL OR "id" = ${scopedSourceId})
      AND "updated_at" <= now() - (${UPLOAD_STALE_HOURS} * interval '1 hour')
    RETURNING "id"
  `;

  const abandonedLegacySources = await query`
    UPDATE "files" AS source
    SET
      "status" = 'failed',
      "processing_error" = 'Legacy browser intake did not complete within 24 hours',
      "updated_at" = now()
    WHERE source."status" = 'processing'
      AND source."storage_url" IS NULL
      AND source."file_data" IS NULL
      AND (${scopedUserId}::text IS NULL OR source."user_id" = ${scopedUserId})
      AND (${scopedWorkspaceId}::uuid IS NULL OR source."workspace_id" = ${scopedWorkspaceId})
      AND (${scopedSourceId}::int IS NULL OR source."id" = ${scopedSourceId})
      AND source."updated_at" <= now() - (${UPLOAD_STALE_HOURS} * interval '1 hour')
      AND NOT EXISTS (
        SELECT 1 FROM "ingestion_jobs" AS job WHERE job."file_id" = source."id"
      )
    RETURNING source."id"
  `;

  return { staleUploadsFailed: staleUploads.length, abandonedLegacySourcesFailed: abandonedLegacySources.length };
}

/**
 * Requeue jobs whose legacy worker died, or fail them once their attempts are used up. A Python job holds a lease; while
 * that engine runs, its own sweep recovers those, so here only jobs without one count (started before the engine switch).
 */
export async function recoverTimedOutJobs(scope: IntakeScope = {}) {
  const query = intakeQuery(scope);
  const scopedUserId = scope.userId ?? null;
  const scopedWorkspaceId = scope.workspaceId ?? null;
  const scopedSourceId = scope.sourceId ?? null;
  const includeLeased = !pythonEngineConfigured();

  // A job whose worker died never reached the catch block that counts attempts, so the limit is applied here as well.
  // Otherwise a file that always exceeds the function limit is requeued on every run forever.
  const recovered = await query`
    WITH recovered_jobs AS (
      UPDATE "ingestion_jobs" AS jobs
      SET
        "status" = CASE WHEN jobs."attempts" < ${MAX_SOURCE_ATTEMPTS}::int THEN 'queued' ELSE 'failed' END,
        "next_retry_at" = CASE WHEN jobs."attempts" < ${MAX_SOURCE_ATTEMPTS}::int THEN now() END,
        "finished_at" = CASE WHEN jobs."attempts" < ${MAX_SOURCE_ATTEMPTS}::int THEN NULL ELSE now() END,
        "last_error" = CASE WHEN jobs."attempts" < ${MAX_SOURCE_ATTEMPTS}::int
          THEN 'Recovered after worker timeout' ELSE 'Processing timed out repeatedly' END,
        "updated_at" = now()
      FROM "files" AS source
      WHERE jobs."file_id" = source."id"
        AND jobs."status" = 'processing'
        AND (jobs."lease_expires_at" IS NULL OR (${includeLeased}::boolean AND jobs."lease_expires_at" <= now()))
        AND jobs."started_at" <= now() - (${PROCESSING_STALE_MINUTES} * interval '1 minute')
        AND (${scopedUserId}::text IS NULL OR source."user_id" = ${scopedUserId})
        AND (${scopedWorkspaceId}::uuid IS NULL OR source."workspace_id" = ${scopedWorkspaceId})
        AND (${scopedSourceId}::int IS NULL OR source."id" = ${scopedSourceId})
      RETURNING jobs."file_id", jobs."status", jobs."last_error"
    )
    UPDATE "files"
    SET
      "status" = CASE WHEN recovered_jobs."status" = 'failed' THEN 'failed' ELSE 'retrying' END,
      "processing_error" = recovered_jobs."last_error",
      "updated_at" = now()
    FROM recovered_jobs
    WHERE "files"."id" = recovered_jobs."file_id"
    RETURNING "files"."id"
  `;

  return recovered.length;
}

/** The legacy worker. Never run it with the Python engine: it does not know about leases and would requeue live jobs. */
export async function runQueuedSourceIntake(limit = 1, scope: IntakeScope = {}) {
  const safeLimit = Math.max(1, Math.min(limit, 5));
  const scopedUserId = scope.userId ?? null;
  const scopedWorkspaceId = scope.workspaceId ?? null;
  const scopedSourceId = scope.sourceId ?? null;
  const query = intakeQuery(scope);
  const abandoned = await failAbandonedIntake(scope);

  const recovered = await recoverTimedOutJobs(scope);

  const claimed = await query<{ id: number; file_id: number; workspace_id: string; attempts: number }>`
    WITH candidates AS (
      SELECT jobs."id"
      FROM "ingestion_jobs" AS jobs
      INNER JOIN "files" AS source ON source."id" = jobs."file_id"
      WHERE jobs."status" = 'queued'
        AND (jobs."next_retry_at" IS NULL OR jobs."next_retry_at" <= now())
        AND (${scopedUserId}::text IS NULL OR source."user_id" = ${scopedUserId})
        AND (${scopedWorkspaceId}::uuid IS NULL OR source."workspace_id" = ${scopedWorkspaceId})
        AND (${scopedSourceId}::int IS NULL OR source."id" = ${scopedSourceId})
      ORDER BY jobs."created_at" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${safeLimit}
    )
    UPDATE "ingestion_jobs" AS jobs
    SET
      "status" = 'processing',
      "attempts" = jobs."attempts" + 1,
      "started_at" = now(),
      "finished_at" = NULL,
      "last_error" = NULL,
      "updated_at" = now()
    FROM candidates
    WHERE jobs."id" = candidates."id"
    RETURNING jobs."id", jobs."file_id", jobs."attempts",
      (SELECT f."workspace_id" FROM "files" AS f WHERE f."id" = jobs."file_id") AS workspace_id
  `;

  const results = [];
  for (const job of claimed) {
    await scoped(job.workspace_id).batch([
      db
        .update(files)
        .set({ status: "processing", processingError: null, updatedAt: new Date() })
        .where(and(eq(files.id, job.file_id), eq(files.workspaceId, job.workspace_id))),
    ]);
    results.push(
      await processClaimedSource({
        id: job.id,
        fileId: job.file_id,
        workspaceId: job.workspace_id,
        attempts: job.attempts,
      })
    );
  }

  return {
    claimed: claimed.length,
    ready: results.filter((result) => result.status === "ready").length,
    retrying: results.filter((result) => result.status === "retrying").length,
    failed: results.filter((result) => result.status === "failed").length,
    recovered,
    ...abandoned,
    results,
  };
}

/**
 * Delete a Source. Two modes (P0-3), chosen by `pythonEngineConfigured()`:
 *
 * - Python engine configured (T20, INV-14): SOFT delete. One database function sets `deleted_at` and cancels the
 *   Source's queued/processing/retrying jobs in a single transaction, so the Source is gone from search and evidence
 *   reads the moment it commits (every retrieval path filters `files.deleted_at IS NULL`). Blobs, chunks, embeddings
 *   and rows are removed later by the purge that runs from the daily sweep (`/api/py/ingest/purge`).
 * - Otherwise (legacy engine, the default): nothing would run that purge, so user data is removed NOW: every blob
 *   (original and versions), then the file row with its cascade. If a blob cannot be deleted the Source is soft-deleted
 *   instead (invisible immediately) and the sweep's legacy cleanup retries with backoff.
 *
 * Returns false when the Source does not exist for this owner (or, in Python mode, was already deleted).
 */
export async function deleteSource(userId: string, sourceId: number) {
  if (!Number.isInteger(sourceId) || sourceId <= 0) return false;
  const workspaceId = await ensurePersonalWorkspace(userId);
  if (!pythonEngineConfigured()) {
    const outcome = await hardDeleteSource({ workspaceId, userId, sourceId });
    if (outcome === "deleted") {
      console.info("[SourceIntake] deleted", { sourceId });
      return true;
    }
    if (outcome === "missing") return false;
    // blob_failed: hide it now, let the sweep finish the job
  }
  // The delete locks the Source before its job and a finishing worker locks them the other way round, so Postgres may
  // abort one of the two as a deadlock. Nothing was written then, and trying again is safe.
  const rows = await withDatabaseRetry("deleteSource", () => scoped(workspaceId).sql<{ deleted: boolean }>`
    SELECT scribe_soft_delete_source(${workspaceId}::uuid, ${userId}, ${sourceId}::int) AS deleted
  `);
  const deleted = rows[0]?.deleted === true;
  if (deleted) console.info("[SourceIntake] soft-deleted", { sourceId });
  return deleted;
}
