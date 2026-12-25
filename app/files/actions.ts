"use server";

import { db } from "@/lib/db-config";
import { scoped } from "@/lib/scoped";
import { files, ingestionJobs, indexGenerations } from "@/lib/db-schema";
import { and, eq, desc, inArray, isNull } from "drizzle-orm";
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

/** A failed load is `{ ok: false }`, never an empty list: the client must not mistake an error for "no sources". */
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
                where: and(eq(files.userId, userId), eq(files.workspaceId, workspaceId), isNull(files.deletedAt)),
                orderBy: [desc(files.createdAt)],
            }),
        ]);
        if (allFiles.length === 0) return ok([]);
        // T18: the newest job of each Source, for its stage, attempts and last error.
        const [jobs] = await ws.batch([db
            .selectDistinctOn([ingestionJobs.fileId], {
                fileId: ingestionJobs.fileId,
                sourceVersionId: ingestionJobs.sourceVersionId,
                stage: ingestionJobs.stage,
                attempts: ingestionJobs.attempts,
                errorCode: ingestionJobs.errorCode,
                lastError: ingestionJobs.lastError,
                embeddedChunks: indexGenerations.embeddedChunks,
                expectedChunks: indexGenerations.expectedChunks,
            })
            .from(ingestionJobs)
            .leftJoin(indexGenerations, eq(ingestionJobs.generationId, indexGenerations.id))
            .where(inArray(ingestionJobs.fileId, allFiles.map((f) => f.id)))
            .orderBy(ingestionJobs.fileId, desc(ingestionJobs.updatedAt))]);
        const latest = new Map(jobs.map((job) => [job.fileId, job]));
        const withJobs = allFiles.map(({ desiredVersionId, ...file }) => {
            const job = latest.get(file.id);
            // When a new version is desired, don't show counts from its predecessor's generation.
            const current = job?.sourceVersionId === desiredVersionId ? job : undefined;
            return {
                ...file,
                jobStage: job?.stage ?? null,
                jobAttempts: job?.attempts ?? 0,
                jobErrorCode: job?.errorCode ?? null,
                jobLastError: job?.lastError ?? null,
                jobEmbeddedChunks: current?.embeddedChunks ?? null,
                jobExpectedChunks: current?.expectedChunks ?? null,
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
