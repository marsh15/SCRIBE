import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import { resolveWorkspace } from "@/lib/workspace";
import { getSourceHeader } from "@/lib/files/source-detail";
import { isValidSourceId } from "@/lib/files/source-detail-paging";
import { getFileWithChunks } from "./actions";
import FileViewer from "./file-viewer";

type Props = { params: Promise<{ id: string }> };

/** The caller's own Source, or null. Read once for the title and the page. */
const loadHeader = cache(async (id: string) => {
    const sourceId = Number(id);
    if (!isValidSourceId(sourceId)) return null;
    const { userId, workspaceId } = await resolveWorkspace();
    return getSourceHeader(workspaceId, userId, sourceId);
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    // A title of its own for a missing Source would compete with the title of the 404 page: the last one to arrive wins.
    return { title: ((await loadHeader((await params).id)) ?? notFound()).name };
}

/**
 * Source detail. Existence is decided on the server, scoped to the caller's workspace and user: a missing, foreign or
 * soft-deleted Source is a real 404 (indistinguishable from each other), never an empty shell.
 */
export default async function SourceDetailPage({ params }: Props) {
    const header = await loadHeader((await params).id);
    if (!header) notFound();
    // Loaded here because a browser sends server actions one after the other: the page would wait for those of the rail.
    const detail = await getFileWithChunks(header.id);
    return <FileViewer key={header.id} sourceId={header.id} initial={detail?.file ? detail : null} />;
}
