"use client";

import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, FileWarning, Loader2 } from "lucide-react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { bboxToViewportRect, type ViewportRect } from "@/lib/evidence/geometry";
import { citationAccessibleName, citedFileUrl, planOpen, type OpenPlan, type PagePart } from "@/lib/evidence/open-plan";
import { findQuoteInTextItems, splitAtPassage, type TextRange } from "@/lib/evidence/quote-match";
import type { EvidenceAvailable, EvidenceOpen } from "@/lib/evidence/types";
import { useStoredText } from "@/lib/files/stored-text";
import { SIGNED_OUT } from "@/lib/signed-out";
import { beginning } from "@/lib/text";

/** Highlight: contrast >= 3:1 against the page in both themes, plus an outline so it is never colour-only. */
const MARK = "passage-mark";
const BOX = "absolute rounded-[2px] bg-exhibit/45 outline outline-2 outline-offset-1 outline-exhibit-ink mix-blend-multiply dark:mix-blend-normal";
/** Cited too, but not what backs the sentence the reader came from. */
const REST_OF_PASSAGE = "absolute rounded-[2px] bg-exhibit/15 pointer-events-none";

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
const scrollBehavior = (): ScrollBehavior => (prefersReducedMotion() ? "auto" : "smooth");

type OpenEvidence = (itemId: string, link: HTMLElement, claim?: string) => void;
const EvidenceViewerContext = createContext<OpenEvidence | null>(null);

/**
 * Shows the citation that a CitationLink inside it opens. The state lives here and not in the link: an answer replaces its
 * links while it streams and again when its verdicts arrive, and that must not close what the reader is looking at.
 */
export function EvidenceViewer({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<{ itemId: string; claim?: string } | null>(null);
  const opened = useRef<{ itemId: string; link: HTMLElement } | null>(null);
  const open = useCallback<OpenEvidence>((itemId, link, claim) => {
    opened.current = { itemId, link };
    setShown({ itemId, claim });
  }, []);
  const returnFocus = useCallback((event: Event) => {
    event.preventDefault();
    if (!opened.current) return;
    const { itemId: id, link } = opened.current;
    const target = link.isConnected
      ? link
      : [...document.querySelectorAll<HTMLElement>("[data-evidence-item]")].find((el) => el.dataset.evidenceItem === id);
    target?.focus();
  }, []);
  return (
    <EvidenceViewerContext value={open}>
      {children}
      <Dialog open={shown !== null} onOpenChange={(next) => !next && setShown(null)}>
        {shown && <EvidenceViewerBody {...shown} onCloseAutoFocus={returnFocus} />}
      </Dialog>
    </EvidenceViewerContext>
  );
}

type Props = {
  itemId: string;
  label: string;
  /** Known before opening (from the answer): used for the screen-reader name only. */
  sourceName?: string;
  page?: number | null;
  pageEnd?: number | null;
  /** The sentence of the answer it stands in. The viewer marks what backs that sentence. */
  claim?: string;
  className?: string;
};

/** Keyboard-operable citation link. Every open re-fetches /api/evidence/[id], so access is re-checked each time. */
export function CitationLink({ itemId, label, sourceName, page, pageEnd, claim, className }: Props) {
  const open = useContext(EvidenceViewerContext);
  if (!open) throw new Error("CitationLink must be inside an EvidenceViewer");
  return (
    <button
      type="button"
      data-evidence-item={itemId}
      aria-label={sourceName ? citationAccessibleName(sourceName, page, label, pageEnd) : `Open citation ${label}`}
      aria-haspopup="dialog"
      className={className ?? "exhibit-tag"}
      onClick={(event) => open(itemId, event.currentTarget, claim)}
    >
      <span className="sr-only">[</span>
      {label}
      <span className="sr-only">]</span>
    </button>
  );
}

type Load =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "notFound" }
  | { state: "ready"; evidence: EvidenceOpen };

function EvidenceViewerBody({ itemId, claim, onCloseAutoFocus }: { itemId: string; claim?: string; onCloseAutoFocus: (event: Event) => void }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const ctl = new AbortController();
    setLoad({ state: "loading" });
    fetch(`/api/evidence/${itemId}`, { cache: "no-store", signal: ctl.signal })
      .then(async (res) => {
        if (res.status === 404) return setLoad({ state: "notFound" });
        if (res.status === 401) return setLoad({ state: "error", message: SIGNED_OUT });
        if (!res.ok) return setLoad({ state: "error", message: "The citation could not be opened right now. Please retry." });
        setLoad({ state: "ready", evidence: (await res.json()) as EvidenceOpen });
      })
      .catch((e) => {
        if (e?.name !== "AbortError") setLoad({ state: "error", message: "The citation could not be opened right now. Please retry." });
      });
    return () => ctl.abort();
  }, [itemId, attempt]);

  return (
    <DialogContent
      showCloseButton={false}
      className="max-h-[88dvh] gap-0 overflow-y-auto rounded-lg border-rule bg-paper p-0 sm:max-w-3xl"
      // Focus moves to the title (a labelled landmark for the dialog), not to a control behind a spinner.
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        titleRef.current?.focus();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <div className="sticky top-0 z-10 flex items-start gap-3 border-b border-border bg-paper px-6 py-4">
        <DialogTitle ref={titleRef} tabIndex={-1} className="min-w-0 flex-1 text-base font-semibold leading-6 outline-none">
          {load.state === "ready" && !load.evidence.sourceDeleted
            ? [load.evidence.sourceName, planOpen(load.evidence).pageLabel].filter(Boolean).join(", ")
            : "Citation"}
        </DialogTitle>
        <DialogClose className="-mr-2 -mt-1 inline-flex min-h-10 items-center rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
          Close
        </DialogClose>
      </div>
      <DialogDescription className="sr-only">Source passage for this citation.</DialogDescription>
      <div aria-live="polite" className="px-6 py-5">
        {load.state === "loading" && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Opening citation…
          </p>
        )}
        {load.state === "notFound" && <p role="alert">This citation was not found.</p>}
        {load.state === "error" && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="alert">{load.message}</p>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="inline-flex min-h-10 items-center rounded-md border border-rule px-4 text-sm font-medium transition-colors hover:bg-muted"
            >
              Retry
            </button>
          </div>
        )}
        {load.state === "ready" && load.evidence.sourceDeleted && (
          <p role="status" className="flex items-center gap-2">
            <FileWarning className="size-4" aria-hidden /> {load.evidence.notice}
          </p>
        )}
        {load.state === "ready" && !load.evidence.sourceDeleted && <EvidenceContent evidence={load.evidence} claim={claim} />}
      </div>
    </DialogContent>
  );
}

function EvidenceContent({ evidence, claim }: { evidence: EvidenceAvailable; claim?: string }) {
  const plan = useMemo(() => planOpen(evidence, claim), [evidence, claim]);
  return (
    <div className="grid gap-4">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-muted-foreground">
        <span className="exhibit-tag ml-0 cursor-default">{evidence.label}</span>
        <span>
          {[
            evidence.sourceName,
            evidence.versionNumber !== null && `version ${evidence.versionNumber}`,
            plan.pageLabel,
            plan.placeLabel,
            evidence.headingPath.join(" › "),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </p>
      {plan.ocrNotice && (
        <p role="note" className="flex items-start gap-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-foreground">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden /> {plan.ocrNotice}
        </p>
      )}
      <blockquote className="text-[15px] leading-7 whitespace-pre-wrap">
        <Marked text={evidence.quote} parts={plan.supporting} />
      </blockquote>
      {plan.supporting.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Marked: the part closest to the sentence you came from. The citation covers the whole passage.
        </p>
      )}
      {plan.format === "pdf" ? (
        plan.page === null ? (
          <p className="text-sm" role="status">Page unavailable: the quoted passage above is shown without a page preview.</p>
        ) : (
          <PdfPages evidence={evidence} plan={plan} />
        )
      ) : (
        <TextPassage evidence={evidence} plan={plan} />
      )}
    </div>
  );
}

/** The quote with some of its parts marked, or all of it when there are none. */
function Marked({ text, parts }: { text: string; parts: TextRange[] }) {
  if (parts.length === 0) return <mark className={MARK}>{text}</mark>;
  return parts.map(({ start, end }, i) => (
    <Fragment key={start}>
      {text.slice(parts[i - 1]?.end ?? 0, start)}
      <mark className={MARK}>{text.slice(start, end)}</mark>
      {i === parts.length - 1 && text.slice(end)}
    </Fragment>
  ));
}

// ---------------------------------------------------------------- text, markdown, CSV, DOCX

const WINDOW = 1500;

function TextPassage({ evidence, plan }: { evidence: EvidenceAvailable; plan: OpenPlan }) {
  const previewable = plan.format === "md" || plan.format === "txt" || plan.format === "csv";
  const stored = useStoredText(previewable ? citedFileUrl(evidence) : null);
  const markRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (stored.status === "ready") markRef.current?.scrollIntoView({ block: "center", behavior: scrollBehavior() });
  }, [stored]);

  if (!previewable) {
    return <p className="text-sm text-muted-foreground">A rendered preview is not available for this file type; the cited passage is shown above.</p>;
  }
  if (stored.status === "failed") return <p role="alert" className="text-sm">The original file could not be loaded.</p>;
  if (stored.status === "loading") return <p className="text-sm text-muted-foreground">Loading the original…</p>;
  const { text } = stored;

  const [only] = plan.supporting;
  const wanted = plan.supporting.length === 1 ? evidence.quote.slice(only.start, only.end) : evidence.quote;
  const parts = splitAtPassage(text, wanted, plan.lines);
  if (!parts) {
    return <p className="text-sm" role="status">The passage was not found in the stored file (it may have changed since it was cited).</p>;
  }
  const [before, hit, after] = parts;
  return (
    <pre
      tabIndex={0}
      aria-label={`${evidence.sourceName}, highlighted passage in context`}
      className="max-h-80 overflow-auto rounded-md border border-border bg-background p-4 font-mono text-xs leading-6 whitespace-pre-wrap text-muted-foreground [&_mark]:text-exhibit-ink focus-visible:outline-2 focus-visible:outline-ring"
    >
      {before.length > WINDOW ? `…${before.slice(-WINDOW)}` : before}
      <mark ref={markRef} className={MARK}>{hit}</mark>
      {after.length > WINDOW ? `${beginning(after, WINDOW)}…` : after}
    </pre>
  );
}

// ---------------------------------------------------------------- PDF (pdf.js, already a dependency)

type PdfState =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; width: number; height: number; rects: Located[]; located: boolean };
type Located = ViewportRect & { supporting: boolean };

/** One page of the original at a time. A passage can run over a page break, and the sentence may stand on either side of it. */
function PdfPages({ evidence, plan }: { evidence: EvidenceAvailable; plan: OpenPlan }) {
  const [chosen, setChosen] = useState(plan.page);
  const part = plan.pages.find(({ page }) => page === chosen) ?? plan.pages[0];
  return (
    <div className="grid gap-2">
      {plan.pages.length > 1 && (
        <div role="group" aria-label="Pages of the passage" className="flex flex-wrap gap-2">
          {plan.pages.map(({ page }) => (
            <button
              key={page}
              type="button"
              aria-pressed={page === part.page}
              onClick={() => setChosen(page)}
              className="inline-flex min-h-10 items-center rounded-md border border-border px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-pressed:border-foreground aria-pressed:text-foreground"
            >
              Page {page}
            </button>
          ))}
        </div>
      )}
      <PdfPassage key={part.page} evidence={evidence} part={part} />
    </div>
  );
}

function PdfPassage({ evidence, part }: { evidence: EvidenceAvailable; part: PagePart }) {
  const { page } = part;
  const url = citedFileUrl(evidence);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const firstRect = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PdfState>({ state: "loading" });

  const draw = useCallback(async () => {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    const task = pdfjs.getDocument({ url });
    const doc = await task.promise;
    try {
      if (page > doc.numPages) return setPdf({ state: "error" });
      const pg = await doc.getPage(page);
      const base = pg.getViewport({ scale: 1 });
      const avail = Math.min(wrapRef.current?.clientWidth ?? 700, 900);
      const scale = avail / base.width;
      const viewport = pg.getViewport({ scale });
      const canvas = canvasRef.current;
      if (!canvas) return;
      // More pixels than points on a high-density screen, where the page would be blurred otherwise.
      const density = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(viewport.width * density);
      canvas.height = Math.floor(viewport.height * density);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      await pg.render({ canvasContext: canvas.getContext("2d")!, canvas, viewport, transform: [density, 0, 0, density, 0, 0] }).promise;

      let rects: Located[] = [];
      if (part.boxes.length > 0) {
        // Boxes are top-left-origin points in the upright page frame; scale == px per point.
        const geometry = { pageWidth: base.width, pageHeight: base.height, scale };
        rects = part.boxes.flatMap(({ box, supporting }) => {
          const rect = bboxToViewportRect(box, geometry);
          return rect ? [{ ...rect, supporting }] : [];
        });
      } else {
        // No bbox (OCR or missing geometry): match the words against the page's text layer.
        const content = await pg.getTextContent();
        const items = content.items.filter((i): i is typeof i & { str: string } => "str" in i);
        rects = findQuoteInTextItems(items, part.text).map((i) => {
          const it = items[i] as unknown as { transform: number[]; width: number; height: number };
          const [x1, y1, x2, y2] = viewport.convertToViewportRectangle([
            it.transform[4], it.transform[5], it.transform[4] + it.width, it.transform[5] + (it.height || Math.abs(it.transform[3])),
          ]);
          return { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1), supporting: true };
        });
      }
      setPdf({ state: "ready", width: viewport.width, height: viewport.height, rects, located: rects.length > 0 });
    } finally {
      void doc.destroy();
    }
  }, [url, page, part]);

  useEffect(() => {
    let live = true;
    draw().catch(() => live && setPdf({ state: "error" }));
    return () => {
      live = false;
    };
  }, [draw]);

  useEffect(() => {
    if (pdf.state === "ready") firstRect.current?.scrollIntoView({ block: "center", behavior: scrollBehavior() });
  }, [pdf]);

  const first = pdf.state === "ready" ? Math.max(0, pdf.rects.findIndex((r) => r.supporting)) : 0;

  return (
    <div ref={wrapRef} className="grid gap-2">
      {pdf.state === "loading" && <p className="text-sm text-muted-foreground">Loading page {page}…</p>}
      {pdf.state === "error" && (
        <p role="alert" className="text-sm">The original PDF page could not be shown. The cited passage is above.</p>
      )}
      <div
        className="relative max-h-[28rem] overflow-auto rounded-md border border-border bg-white"
        role="img"
        tabIndex={0} // so that it can be scrolled with the keyboard
        aria-label={`${evidence.sourceName}, page ${page}${pdf.state === "ready" && pdf.located ? ", cited passage highlighted" : ""}`}
        hidden={pdf.state === "error"}
      >
        <div className="relative" style={pdf.state === "ready" ? { width: pdf.width, height: pdf.height } : undefined}>
          <canvas ref={canvasRef} className="block" />
          {pdf.state === "ready" &&
            pdf.rects.map(({ supporting, ...rect }, i) => (
              <div
                key={i}
                ref={i === first ? firstRect : undefined}
                className={supporting ? BOX : REST_OF_PASSAGE}
                style={rect}
                aria-hidden
              />
            ))}
        </div>
      </div>
      {pdf.state === "ready" && !pdf.located && (
        <p role="status" className="text-sm">The passage could not be located on this page; use the quoted text above.</p>
      )}
    </div>
  );
}
