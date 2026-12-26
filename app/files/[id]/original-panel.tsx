"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { PdfDocument } from "@/components/pdf-document";
import { detectFormat } from "@/lib/evidence/open-plan";
import { useStoredText } from "@/lib/files/stored-text";
import { cn } from "@/lib/utils";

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
    return <Pdf url={url} name={name} />;
  }
  if (url && (format === "md" || format === "txt" || format === "csv")) {
    return (
      <Page>
        <StoredFile url={url} table={format === "csv"} />
      </Page>
    );
  }
  return (
    <Page>
      {url ? (
        <p className="text-quiet">
          This file type cannot be shown in the browser. <OpenOriginal url={url} /> or read its text under Structure.
        </p>
      ) : (
        <p className="text-quiet">
          The original file is not stored.{extractedText ? " This is the text that was read from it." : ""}
        </p>
      )}
      {!url && extractedText && <Text text={extractedText} />}
    </Page>
  );
}

const nothingChanges = () => () => {};
/** A phone shows no PDF inside a page, or only its first page as a picture. A desktop browser has a viewer with search and print. */
const showsPdf = () => navigator.pdfViewerEnabled !== false && !(window.matchMedia?.("(hover: none) and (pointer: coarse)").matches ?? false);

function Pdf({ url, name }: { url: string; name: string }) {
  const inPage = useSyncExternalStore(nothingChanges, showsPdf, () => null);
  if (inPage === null) return null; // the server cannot know it
  return inPage ? <iframe src={url} title={`Preview of ${name}`} className="block h-full w-full bg-white" /> : <PdfDocument url={url} name={name} />;
}

function Page({ children }: { children: ReactNode }) {
  return <div className="space-y-5 px-5 py-7 sm:px-10 sm:py-9">{children}</div>;
}

function OpenOriginal({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="font-semibold text-pen underline">
      Open the original file
    </a>
  );
}

function StoredFile({ url, table }: { url: string; table: boolean }) {
  const stored = useStoredText(url);
  if (stored.status === "loading") return <p role="status" className="caret text-quiet">Loading the file</p>;
  if (stored.status === "failed") {
    return <p role="alert">The original file could not be loaded. Reload the page to try again.</p>;
  }
  return (
    <>
      {stored.text.length > MAX_SHOWN && (
        <p className="text-quiet">
          This is the beginning of a long file. <OpenOriginal url={url} /> to see all of it.
        </p>
      )}
      <Text text={stored.text.slice(0, MAX_SHOWN)} table={table} />
    </>
  );
}

function Text({ text, table }: { text: string; table?: boolean }) {
  return (
    <pre className={cn("whitespace-pre-wrap leading-[1.65] [overflow-wrap:anywhere]", table ? "font-sans text-sm" : "max-w-[72ch] font-serif text-[0.9375rem]")}>
      {text}
    </pre>
  );
}
