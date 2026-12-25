"use server";

import { db } from "@/lib/db-config";
import { scoped } from "@/lib/scoped";
import { activeIndexes, files, ingestionJobs, indexGenerations, sourceVersions } from "@/lib/db-schema";
import { and, eq, desc, inArray, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { env } from "@/lib/env";
import { requeueFailedSource } from "@/lib/ingestion/python-queue";
import { fireTick } from "@/lib/ingestion/tick";
import { resolveWorkspace } from "@/lib/workspace";
import { deleteSource } from "@/lib/ingestion/source-intake";
import { MAX_PAGE_SIZE } from "@/lib/files/source-detail-paging";
import { ok, fail } from "@/lib/result";
import { listSourceVersions } from "@/lib/ingestion/source-versions";

const OPEN_JOB = ["queued", "processing", "retrying"];

/**
 * A failed load is `{ ok: false }`, never an empty list: the client must not mistake an error for "no sources".
 *
 * `busy`: the source, or a new version of it, is still going to change, so the list has to be loaded again.
 * `overdue`: it should have changed by now and nobody is working on it. The end of an upload was never reported, the time of
 * a retry has come, or the worker died. Vercel Hobby runs the cron that looks for this once a day, so SourcesProvider asks.
 */
export async function getFiles() {
    try {
        const { userId, workspaceId } = await resolveWorkspace();
        const ws = scoped(workspaceId);
        const [allFiles] = await ws.batch([
            db.query.files.findMany({
                // The list is polled, so it carries what the rows show and never the document text or the legacy file bytes.
                columns: {
                    id: true, name: true, type: true, size: true, status: true, processingError: true, createdAt: true,
                    reuploadRequiredAt: true, activeVersionId: true, desiredVersionId: true,
                },
                extras: {
                    // Without its file a failed source cannot be tried again.
                    hasOriginal: sql<boolean>`${files.storageUrl} IS NOT NULL OR ${files.fileData} IS NOT NULL`.as("has_original"),
                    uploadLate: sql<boolean>`${files.status} = 'uploading' AND ${files.createdAt} < now() - interval '1 minute'`.as("upload_late"),
                },
                where: and(eq(files.userId, userId), eq(files.workspaceId, workspaceId), isNull(files.deletedAt)),
                orderBy: [desc(files.createdAt)],
            }),
        ]);
        if (allFiles.length === 0) return ok([]);
        const ids = allFiles.map((f) => f.id);
        const [jobs, versionUploads, incomplete] = await ws.batch([
            // T18: the open job of each Source, or else its newest one, for its stage, attempts and last error.
            db
                .selectDistinctOn([ingestionJobs.fileId], {
                    fileId: ingestionJobs.fileId,
                    sourceVersionId: ingestionJobs.sourceVersionId,
                    status: ingestionJobs.status,
                    stage: ingestionJobs.stage,
                    attempts: ingestionJobs.attempts,
                    errorCode: ingestionJobs.errorCode,
                    lastError: ingestionJobs.lastError,
                    // Only the Python engine leases its jobs. A legacy worker is gone after ten minutes (recoverTimedOutJobs).
                    late: sql<boolean>`CASE WHEN ${ingestionJobs.status} = 'processing'
                        THEN COALESCE(${ingestionJobs.leaseExpiresAt}, ${ingestionJobs.startedAt} + interval '10 minutes') < now()
                        ELSE COALESCE(${ingestionJobs.nextRetryAt}, ${ingestionJobs.updatedAt}) < now() - interval '15 seconds' END`,
                    embeddedChunks: indexGenerations.embeddedChunks,
                    expectedChunks: indexGenerations.expectedChunks,
                })
                .from(ingestionJobs)
                .leftJoin(indexGenerations, eq(ingestionJobs.generationId, indexGenerations.id))
                .where(inArray(ingestionJobs.fileId, ids))
                .orderBy(ingestionJobs.fileId, desc(inArray(ingestionJobs.status, OPEN_JOB)), desc(ingestionJobs.updatedAt)),
            db
                .select({
                    sourceId: sourceVersions.sourceId,
                    late: sql<boolean>`min(${sourceVersions.createdAt}) < now() - interval '1 minute'`,
                })
                .from(sourceVersions)
                .where(and(inArray(sourceVersions.sourceId, ids), eq(sourceVersions.uploadState, "uploading")))
                .groupBy(sourceVersions.sourceId),
            // What could not be read of the version that is searched.
            db
                .select({ sourceId: activeIndexes.sourceId, warnings: indexGenerations.warnings })
                .from(activeIndexes)
                .innerJoin(indexGenerations, eq(activeIndexes.generationId, indexGenerations.id))
                .where(and(inArray(activeIndexes.sourceId, ids), sql`cardinality(${indexGenerations.warnings}) > 0`)),
        ]);
        const latest = new Map(jobs.map((job) => [job.fileId, job]));
        const versionUpload = new Map(versionUploads.map((upload) => [upload.sourceId, upload]));
        const warnings = new Map(incomplete.map((index) => [index.sourceId, index.warnings]));
        // A running worker goes on to the jobs that wait, so they are only late when none is running.
        const working = jobs.some((job) => job.status === "processing" && !job.late);
        const withJobs = allFiles.map(({ desiredVersionId, uploadLate, ...file }) => {
            const job = latest.get(file.id);
            const open = job !== undefined && OPEN_JOB.includes(job.status);
            const upload = versionUpload.get(file.id);
            // When a new version is desired, don't show counts from its predecessor's generation.
            const current = job?.sourceVersionId === desiredVersionId ? job : undefined;
            return {
                ...file,
                busy: !["ready", "failed"].includes(file.status) || open || upload !== undefined,
                overdue: uploadLate || upload?.late === true || (open && job.late && (job.status === "processing" || !working)),
                jobStage: job?.stage ?? null,
                jobAttempts: job?.attempts ?? 0,
                jobErrorCode: job?.errorCode ?? null,
                jobLastError: job?.lastError ?? null,
                jobEmbeddedChunks: current?.embeddedChunks ?? null,
                jobExpectedChunks: current?.expectedChunks ?? null,
                warnings: warnings.get(file.id) ?? [],
            };
        });
        return ok(withJobs);
    } catch (error) {
        console.error("Failed to fetch files:", error);
        return fail("Could not load your sources.");
    }
}

export async function deleteFile(fileId: number) {
    try {
        const { userId } = await resolveWorkspace();
        // T20: soft delete. The Source leaves search immediately; blobs and rows are purged later by the daily sweep.
        const deleted = await deleteSource(userId, fileId);
        if (!deleted) return { success: false, error: "Source not found" };
        revalidatePath("/upload");
        return { success: true };
    } catch (error) {
        console.error("Failed to delete file:", error);
        return { success: false, error: "Failed to delete file" };
    }
}

/** Retry button: requeue a failed Source with a fresh attempt budget and kick the tick chain. */
export async function retrySource(fileId: number) {
    try {
        const { workspaceId } = await resolveWorkspace();
        const requeued = await requeueFailedSource(workspaceId, fileId);
        if (!requeued) return { success: false, error: "Only failed Sources can be retried" };
        if (env.INGEST_ENGINE === "python") after(async () => void (await fireTick()));
        revalidatePath("/upload");
        return { success: true };
    } catch (error) {
        console.error("Failed to retry Source:", error);
        return { success: false, error: "Could not retry this Source" };
    }
}

/** Version history for one Source (states, duplicates). `ok` with no items for a Source the caller does not own. */
export async function getSourceVersions(sourceId: number) {
    try {
        const { userId, workspaceId } = await resolveWorkspace();
        if (!Number.isInteger(sourceId) || sourceId <= 0) return ok([]);
        return ok((await listSourceVersions(workspaceId, userId, sourceId, { limit: MAX_PAGE_SIZE })).items);
    } catch (error) {
        console.error("Failed to fetch Source versions:", error);
        return fail("Could not load the version history.");
    }
}
