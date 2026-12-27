import { db } from "@/lib/db-config";
import { scoped } from "@/lib/scoped";
import { files } from "@/lib/db-schema";
import { eq, and, isNull } from "drizzle-orm";
import { resolveWorkspace } from "@/lib/workspace";
import { isNotAuthenticatedError } from "@/lib/auth";
import { openBlob } from "@/lib/storage/blob";
import { getSourceHeader, resolveVersionBlob } from "@/lib/files/source-detail";
import { inlineDisposition } from "@/lib/files/content-disposition";
import { charsetOfStart, guessedCharset } from "@/lib/files/text-encoding";

type Served = { mimeType: string; name: string; versioned: boolean; warnings?: string[] };

/** Uploaded content shares the app's origin, so it is sandboxed: no scripts, no access to the session. PDFs are the
 *  exception because browsers refuse to show their built-in PDF viewer inside a sandbox. */
function fileHeaders({ mimeType, name, versioned, warnings }: Served, start: Uint8Array | null): Record<string, string> {
    // A browser that is not told reads a text file as Windows-1252, and shows "5 €" from a UTF-8 file as "5 â‚¬".
    const charset = start && `; charset=${guessedCharset(warnings) ?? charsetOfStart(start)}`;
    return {
        "Content-Type": `${mimeType}${charset ?? ""}`,
        "Content-Disposition": inlineDisposition(name),
        // A version never changes. The plain address follows the active version, so a kept copy of it could be the old file.
        "Cache-Control": versioned ? "private, max-age=3600" : "private, no-cache",
        ...(mimeType === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox; frame-ancestors 'self'" }),
    };
}

const isText = (mimeType: string) => mimeType.startsWith("text/");

/** Passed on as it arrives: a 100 MB original must not have to fit in the function's memory first. */
async function serveBlob(url: string, served: Served) {
    const body = await openBlob(url);
    if (!isText(served.mimeType)) return new Response(body, { headers: fileHeaders(served, null) });
    const [copy, passedOn] = body.tee();
    const reader = copy.getReader();
    const { value } = await reader.read();
    void reader.cancel(); // settles only when the other copy has ended too
    return new Response(passedOn, { headers: fileHeaders(served, value ?? new Uint8Array()) });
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
            const { mimeType, fileName: name, warnings } = blob;
            return await serveBlob(blob.url, { mimeType, name, versioned: version !== null, warnings });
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
        const bytes = Buffer.from(match[2], "base64");
        return new Response(bytes, {
            headers: fileHeaders({ mimeType: match[1], name: file.name, versioned: false }, isText(match[1]) ? bytes : null),
        });
    } catch (error) {
        if (isNotAuthenticatedError(error)) return new Response("Not authenticated", { status: 401 });
        console.error("File serve error:", error);
        return new Response("Failed to serve file", { status: 500 });
    }
}
