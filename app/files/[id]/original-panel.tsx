"use client";

import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { detectFormat } from "@/lib/evidence/open-plan";
import { useStoredText } from "@/lib/files/stored-text";

/** Longer text makes the page slow; the rest is one click away. */
const MAX_SHOWN = 300_000;

type Props = {
  name: string;
  type: string;
  /** Where the stored file is served, or null when there is none (yet). */
  url: string | null;
  /** What indexing read from the file. Shown only when the file itself was never stored. */
  extractedText: string | null;
};

export function OriginalPanel({ name, type, url, extractedText }: Props) {
  const format = detectFormat(type, name);
  if (url && format === "pdf") {
    return (
      <div className="mx-auto h-full max-w-5xl px-6 pb-4 sm:px-12">
        <iframe src={url} title={`Preview of ${name}`} className="h-full w-full rounded-md border border-border bg-white" />
      </div>
    );
  }
  if (url && (format === "md" || format === "txt" || format === "csv")) {
    return (
      <Sheet>
        <StoredFile url={url} />
      </Sheet>
    );
  }
  return (
    <Sheet>
      {url ? (
        <p className="text-sm text-muted-foreground">
          This file type cannot be shown in the browser. <OpenOriginal url={url} /> or read its text under Structure.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          The original file is not stored.{extractedText ? " This is the text that was read from it." : ""}
        </p>
      )}
      {!url && extractedText && <Text text={extractedText} />}
    </Sheet>
  );
}

function Sheet({ children }: { children: ReactNode }) {
  return <div className="mx-auto max-w-5xl space-y-4 px-6 py-4 sm:px-12">{children}</div>;
}

function OpenOriginal({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline underline-offset-4">
      Open the original file
    </a>
  );
}

function StoredFile({ url }: { url: string }) {
  const stored = useStoredText(url);
  if (stored.status === "loading") {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> Loading the file
      </p>
    );
  }
  if (stored.status === "failed") {
    return <p role="alert" className="text-sm">The original file could not be loaded. Reload the page to try again.</p>;
  }
  return (
    <>
      {stored.text.length > MAX_SHOWN && (
        <p className="text-sm text-muted-foreground">
          This is the beginning of a long file. <OpenOriginal url={url} /> to see all of it.
        </p>
      )}
      <Text text={stored.text.slice(0, MAX_SHOWN)} />
    </>
  );
}

function Text({ text }: { text: string }) {
  return (
    <pre className="rounded-md border border-border bg-paper p-6 font-mono text-[13px] leading-6 break-words whitespace-pre-wrap">{text}</pre>
  );
}
