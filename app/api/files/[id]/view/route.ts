import { db } from "@/lib/db-config";
import { scoped } from "@/lib/scoped";
import { files } from "@/lib/db-schema";
import { eq, and, isNull } from "drizzle-orm";
import { resolveWorkspace } from "@/lib/workspace";
import { isNotAuthenticatedError } from "@/lib/auth";
import { downloadBlobToBuffer } from "@/lib/storage/blob";
import { resolveVersionBlob } from "@/lib/files/source-detail";
import { inlineDisposition } from "@/lib/files/content-disposition";

/** Uploaded content shares the app's origin, so it is sandboxed: no scripts, no access to the session. PDFs are the
 *  exception because browsers refuse to show their built-in PDF viewer inside a sandbox. */
function fileHeaders(contentType: string, name: string): Record<string, string> {
    return {
        "Content-Type": contentType,
        "Content-Disposition": inlineDisposition(name),
        "Cache-Control": "private, max-age=3600",
        ...(contentType === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox; frame-ancestors 'self'" }),
    };
}

export async function GET(
    req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { userId, workspaceId } = await resolveWorkspace();
        const { id } = await params;
        const fileId = Number(id);
        if (!Number.isInteger(fileId) || fileId <= 0) return new Response("File not found", { status: 404 });

        // T24: a specific version. A duplicate version (T19) has no blob of its own, so it is served from the version
        // it duplicates; the lookup is scoped to the caller's workspace/user and 404s for foreign or deleted Sources.
        const versionParam = new URL(req.url).searchParams.get("version");
        if (versionParam !== null) {
            const versionNumber = Number(versionParam);
            if (!Number.isInteger(versionNumber) || versionNumber <= 0) {
                return new Response("File not found", { status: 404 });
            }
            const blob = await resolveVersionBlob(workspaceId, userId, fileId, versionNumber);
            if (!blob) return new Response("File not found", { status: 404 });
            const bytes = await downloadBlobToBuffer(blob.url);
            return new Response(bytes, {
                headers: fileHeaders(blob.mimeType, blob.fileName),
            });
        }

        const [file] = await scoped(workspaceId).batch([
            db.query.files.findFirst({
                where: and(eq(files.id, fileId), eq(files.userId, userId), eq(files.workspaceId, workspaceId), isNull(files.deletedAt)),
                columns: {
                    fileData: true,
                    storageUrl: true,
                    type: true,
                    name: true,
                },
            }),
        ]);

        if (!file) {
            return new Response("File not found", { status: 404 });
        }

        if (file.storageUrl) {
            const blobBuffer = await downloadBlobToBuffer(file.storageUrl);
            return new Response(blobBuffer, {
                headers: fileHeaders(file.type || "application/octet-stream", file.name),
            });
        }

        if (!file.fileData) {
            return new Response("File data unavailable", { status: 404 });
        }

        // Parse data URI: data:mime;base64,DATA
        const match = file.fileData.match(/^data:(.+);base64,(.+)$/);
        if (!match) {
            return new Response("Invalid file data", { status: 500 });
        }

        const mimeType = match[1];
        const base64Data = match[2];
        const binaryData = Buffer.from(base64Data, "base64");

        return new Response(binaryData, {
            headers: fileHeaders(mimeType, file.name),
        });
    } catch (error) {
        if (isNotAuthenticatedError(error)) return new Response("Not authenticated", { status: 401 });
        console.error("File serve error:", error);
        return new Response("Failed to serve file", { status: 500 });
    }
}
