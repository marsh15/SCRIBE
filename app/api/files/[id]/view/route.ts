import { db } from "@/lib/db-config";
import { scoped } from "@/lib/scoped";
import { files } from "@/lib/db-schema";
import { eq, and, isNull } from "drizzle-orm";
import { resolveWorkspace } from "@/lib/workspace";
import { isNotAuthenticatedError } from "@/lib/auth";
import { openBlob } from "@/lib/storage/blob";
import { getSourceHeader, resolveVersionBlob } from "@/lib/files/source-detail";
import { inlineDisposition } from "@/lib/files/content-disposition";

type Served = { mimeType: string; name: string; versioned: boolean };

/** Uploaded content shares the app's origin, so it is sandboxed: no scripts, no access to the session. PDFs are the
 *  exception because browsers refuse to show their built-in PDF viewer inside a sandbox. */
function fileHeaders({ mimeType, name, versioned }: Served): Record<string, string> {
    return {
        "Content-Type": mimeType,
        "Content-Disposition": inlineDisposition(name),
        // A version never changes. The plain address follows the active version, so a kept copy of it could be the old file.
        "Cache-Control": versioned ? "private, max-age=3600" : "private, no-cache",
        ...(mimeType === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox; frame-ancestors 'self'" }),
    };
}

/** Passed on as it arrives: a 100 MB original must not have to fit in the function's memory first. */
async function serveBlob(url: string, served: Served) {
    return new Response(await openBlob(url), { headers: fileHeaders(served) });
}

const notFound = () => new Response("File not found", { status: 404 });

export async function GET(
    req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { userId, workspaceId } = await resolveWorkspace();
        const { id } = await params;
        const fileId = Number(id);
        if (!Number.isInteger(fileId) || fileId <= 0) return notFound();

        const versionParam = new URL(req.url).searchParams.get("version");
        const version = versionParam === null ? null : Number(versionParam);
        if (version !== null && (!Number.isInteger(version) || version <= 0)) return notFound();

        // T24: the version asked for, or the active one. A duplicate version (T19) has no blob of its own, so it is served
        // from the version it duplicates; the lookup is scoped to the caller's workspace/user and 404s for foreign or
        // deleted Sources.
        const blob = await resolveVersionBlob(workspaceId, userId, fileId, version);
        if (blob) {
            return await serveBlob(blob.url, { mimeType: blob.mimeType, name: blob.fileName, versioned: version !== null });
        }
        if (version !== null) return notFound();

        // The Source row itself only ever describes the first upload: use it while there is no active version yet, and for
        // a legacy first version kept in the row. Never in place of a later version.
        const header = await getSourceHeader(workspaceId, userId, fileId);
        if (!header || (header.activeVersionNumber ?? 1) > 1) return notFound();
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
        if (!file) return notFound();

        if (file.storageUrl) {
            return await serveBlob(file.storageUrl, { mimeType: file.type || "application/octet-stream", name: file.name, versioned: false });
        }
        if (!file.fileData) return new Response("File data unavailable", { status: 404 });

        // Parse data URI: data:mime;base64,DATA
        const match = file.fileData.match(/^data:(.+);base64,(.+)$/);
        if (!match) return new Response("Invalid file data", { status: 500 });
        return new Response(Buffer.from(match[2], "base64"), {
            headers: fileHeaders({ mimeType: match[1], name: file.name, versioned: false }),
        });
    } catch (error) {
        if (isNotAuthenticatedError(error)) return new Response("Not authenticated", { status: 401 });
        console.error("File serve error:", error);
        return new Response("Failed to serve file", { status: 500 });
    }
}
