import { scoped } from "@/lib/scoped";
import { findBlob } from "@/lib/storage/blob";
import { completeSourceUpload, intakeQuery, type IntakeScope } from "@/lib/ingestion/source-intake";
import { SourceIntakeError, type CompletedSourceBlob } from "@/lib/ingestion/source-intake-policy";
import { completeSourceVersionUpload } from "@/lib/ingestion/source-versions";

/** An upload token is valid for 15 minutes. A file that has not arrived after twice that is not coming any more. */
const UPLOAD_EXPIRES_MINUTES = 30;
/** Storage reports a finished upload within seconds. Do not read and hash a new version a second time meanwhile. */
const VERSION_REPORT_SECONDS = 20;
/** Bounds one run of the daily cron. */
const BATCH = 20;

type WaitingUpload = {
  source_id: number;
  workspace_id: string;
  user_id: string;
  version_id: string | null;
  pathname: string;
  expired: boolean;
};

/**
 * Finish uploads that storage has but Scribe never heard about, and fail the ones that can no longer arrive.
 *
 * The end of an upload is a request from storage to Scribe, and it can get lost. Without this the Source says "Uploading" for
 * a day and then fails, while its file is stored all along. An open page asks for its own Source ("overdue" in getFiles); the
 * daily cron runs it for everyone. Completing an upload is idempotent, so a report that still arrives does no harm.
 */
export async function finishStoredUploads(scope: IntakeScope = {}) {
  const query = intakeQuery(scope);
  const userId = scope.userId ?? null;
  const workspaceId = scope.workspaceId ?? null;
  const sourceId = scope.sourceId ?? null;
  const waiting = await query<WaitingUpload>`
    SELECT upload.*, upload."created_at" < now() - make_interval(mins => ${UPLOAD_EXPIRES_MINUTES}::int) AS expired
      FROM (
        SELECT f."id" AS source_id, f."workspace_id", f."user_id", NULL::uuid AS version_id, f."storage_key" AS pathname,
               f."created_at"::timestamptz AS created_at
          FROM "files" f
         WHERE f."status" = 'uploading' AND f."deleted_at" IS NULL AND f."storage_key" IS NOT NULL
        UNION ALL
        SELECT f."id", f."workspace_id", f."user_id", v."id", v."storage_key", v."created_at"
          FROM "source_versions" v INNER JOIN "files" f ON f."id" = v."source_id"
         WHERE v."upload_state" = 'uploading' AND f."deleted_at" IS NULL AND v."storage_key" IS NOT NULL
           AND v."created_at" < now() - make_interval(secs => ${VERSION_REPORT_SECONDS}::int)
      ) AS upload
     WHERE (${userId}::text IS NULL OR upload."user_id" = ${userId})
       AND (${workspaceId}::uuid IS NULL OR upload."workspace_id" = ${workspaceId})
       AND (${sourceId}::int IS NULL OR upload."source_id" = ${sourceId})
     ORDER BY upload."created_at"
     LIMIT ${BATCH}::int
  `;
  let finished = 0;
  for (const upload of waiting) {
    try {
      const blob = await findBlob(upload.pathname);
      if (blob && (await complete(upload, blob))) finished += 1;
      else if (upload.expired) await failUpload(upload);
    } catch (error) {
      console.error("[SourceIntake] could not finish a stored upload", {
        sourceId: upload.source_id,
        error: error instanceof Error ? error.message : "error",
      });
    }
  }
  return finished;
}

/** False when what is stored is not the file that was reserved. */
async function complete(upload: WaitingUpload, blob: CompletedSourceBlob) {
  const payload = { sourceId: upload.source_id, userId: upload.user_id };
  try {
    if (upload.version_id) await completeSourceVersionUpload({ payload: { ...payload, versionId: upload.version_id }, blob });
    else await completeSourceUpload({ payload, blob });
    return true;
  } catch (error) {
    if (error instanceof SourceIntakeError) return false;
    throw error;
  }
}

async function failUpload(upload: WaitingUpload) {
  const { sql } = scoped(upload.workspace_id);
  if (upload.version_id) {
    await sql`
      UPDATE "source_versions" SET "upload_state" = 'failed'
       WHERE "id" = ${upload.version_id}::uuid AND "workspace_id" = ${upload.workspace_id}::uuid AND "upload_state" = 'uploading'
    `;
    return;
  }
  await sql`
    UPDATE "files"
       SET "status" = 'failed', "updated_at" = now(),
           "processing_error" = 'The upload did not finish. Remove this source and add the file again.'
     WHERE "id" = ${upload.source_id}::int AND "workspace_id" = ${upload.workspace_id}::uuid AND "status" = 'uploading'
  `;
}
