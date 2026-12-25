import { BlobNotFoundError, del, get, head, put } from "@vercel/blob";

function blobToken() {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  return token ?? null;
}

export async function uploadBufferToBlob(input: {
  pathname: string;
  contentType: string;
  body: ArrayBuffer | Uint8Array;
}) {
  const token = blobToken();
  if (!token) {
    throw new Error("Missing BLOB_READ_WRITE_TOKEN");
  }

  const bodyBuffer =
    input.body instanceof ArrayBuffer
      ? Buffer.from(new Uint8Array(input.body))
      : Buffer.from(input.body);

  const blob = await put(input.pathname, bodyBuffer, {
    access: "private",
    contentType: input.contentType,
    addRandomSuffix: true,
    token,
  });

  return {
    url: String(blob.url),
    pathname: String(blob.pathname),
    size: Number((blob as any).size ?? bodyBuffer.byteLength),
  };
}

/** The stored bytes as they arrive, for handing straight to the browser. */
export async function openBlob(url: string): Promise<ReadableStream<Uint8Array>> {
  const token = blobToken();
  if (!token) {
    throw new Error("Missing BLOB_READ_WRITE_TOKEN");
  }

  const result = await get(url, {
    access: "private",
    token,
    useCache: false,
  });

  if (!result || result.statusCode !== 200 || !result.stream) {
    throw new Error("Blob not found");
  }

  return result.stream;
}

export async function downloadBlobToBuffer(url: string) {
  return new Response(await openBlob(url)).arrayBuffer();
}

export async function deleteBlob(urlOrPathname: string) {
  const token = blobToken();
  if (!token) {
    throw new Error("Missing BLOB_READ_WRITE_TOKEN");
  }

  await del(urlOrPathname, { token });
}

export async function getBlobMetadata(urlOrPathname: string) {
  const token = blobToken();
  if (!token) {
    throw new Error("Missing BLOB_READ_WRITE_TOKEN");
  }
  return head(urlOrPathname, { token });
}

/** What is stored at this pathname, or null when nothing is. */
export async function findBlob(pathname: string) {
  try {
    const { url, pathname: storedAt, size, contentType } = await getBlobMetadata(pathname);
    return { url, pathname: storedAt, size, contentType };
  } catch (error) {
    if (error instanceof BlobNotFoundError) return null;
    throw error;
  }
}
