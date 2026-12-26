"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { PassageText } from "@/components/passage-text";
import { passageNumber, useFlag } from "@/components/source-flag";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { bboxToViewportRect, type ViewportRect } from "@/lib/evidence/geometry";
import { citationAccessibleName, citedFileUrl, planOpen, type OpenPlan, type PagePart } from "@/lib/evidence/open-plan";
import { findQuoteInTextItems, splitAtPassage } from "@/lib/evidence/quote-match";
import type { EvidenceAvailable, EvidenceOpen } from "@/lib/evidence/types";
import { useStoredText } from "@/lib/files/stored-text";
import { SIGNED_OUT } from "@/lib/signed-out";
import { beginning } from "@/lib/text";
import { cn } from "@/lib/utils";

/** The marker on the original page, which is white in both themes. The flag at its height carries the number, so it is never colour alone. */
const BOX = "absolute bg-(--f)/65 mix-blend-multiply forced-color-adjust-none";
/** Cited too, but not what backs the sentence the reader came from. */
const REST_OF_PASSAGE = "absolute bg-(--f)/22 mix-blend-multiply pointer-events-none";

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
/** Beside its passage the original is brought to the marked words. Below it, on a small screen, the passage is what can be read: it stays in view. */
function showMarked(element: HTMLElement | null) {
  if (!window.matchMedia("(min-width: 64rem)").matches) return;
  element?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
}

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
  /** Read for the answer but not cited in it: the tag without the colour of its document. */
  plain?: boolean;
  /** Instead of a tag: the exhibits show the button as a flag. */
  className?: string;
};

/** Keyboard-operable citation link. Every open re-fetches /api/evidence/[id], so access is re-checked each time. */
export function CitationLink({ itemId, label, sourceName, page, pageEnd, claim, plain, className }: Props) {
  const open = useContext(EvidenceViewerContext);
  if (!open) throw new Error("CitationLink must be inside an EvidenceViewer");
  return (
    <button
      type="button"
      data-evidence-item={itemId}
      aria-label={sourceName ? citationAccessibleName(sourceName, page, label, pageEnd) : `Open citation ${label}`}
      aria-haspopup="dialog"
      className={className ?? cn("tag", plain && "tag-plain")}
      onClick={(event) => open(itemId, event.currentTarget, claim)}
    >
      <span className="sr-only">[E</span>
      {passageNumber(label)}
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

  const evidence = load.state === "ready" && !load.evidence.sourceDeleted ? load.evidence : null;
  const flag = useFlag()(evidence?.sourceId ?? 0);
  const format = evidence && planOpen(evidence).format;
  return (
    <DialogContent
      data-flag={flag}
      // Beside the original there is room for the sentence and its passage. A file without a preview needs only the passage.
      className={cn("max-h-[min(92dvh,72rem)] overflow-y-auto p-0", format === "docx" || !evidence ? "sm:max-w-2xl" : "sm:max-w-6xl")}
      // Focus moves to the title (a labelled landmark for the dialog), not to a control behind a spinner.
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        titleRef.current?.focus();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <div className="sticky top-0 z-10 flex items-start gap-3 bg-desk py-3 pl-5 pr-3 sm:pl-8 sm:pr-5">
        <div className="min-w-0 flex-1 py-2">
          <DialogTitle ref={titleRef} tabIndex={-1} className="text-base font-semibold leading-6 outline-none [overflow-wrap:anywhere]">
            {evidence ? [evidence.sourceName, planOpen(evidence).pageLabel].filter(Boolean).join(", ") : "Citation"}
          </DialogTitle>
          {evidence && <p className="text-desk-quiet">{whereabouts(evidence, claim)}</p>}
        </div>
        <DialogClose asChild>
          <Button variant="link" className="shrink-0">Close</Button>
        </DialogClose>
      </div>
      <DialogDescription className="sr-only">Source passage for this citation.</DialogDescription>
      <div aria-live="polite" className="px-5 pb-6 sm:px-8 sm:pb-8">
        {load.state === "loading" && <p className="caret min-h-40 text-desk-quiet">Opening citation…</p>}
        {load.state === "notFound" && <p role="alert">This citation was not found.</p>}
        {load.state === "error" && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p role="alert" className="text-red">{load.message}</p>
            <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
          </div>
        )}
        {load.state === "ready" && load.evidence.sourceDeleted && <p role="status">{load.evidence.notice}</p>}
        {evidence && <EvidenceContent evidence={evidence} claim={claim} />}
      </div>
    </DialogContent>
  );
}

/** Where in the file, and in which version of it: "In version 1, row 6". */
function whereabouts(evidence: EvidenceAvailable, claim?: string) {
  const heading = evidence.headingPath.at(-1);
  const facts = [evidence.versionNumber !== null && `version ${evidence.versionNumber}`, planOpen(evidence, claim).placeLabel, heading && `under “${heading}”`].filter(Boolean);
  return facts.length > 0 ? `In ${facts.join(", ")}` : null;
}

/** A sentence as the reader saw it, without the Markdown it is stored with. */
const asRead = (claim: string) => claim.replace(/\s*\[E\d+\]/g, "").replace(/\*\*|[*`]/g, "").replace(/\s*\|\s*/g, ", ").trim();

function EvidenceContent({ evidence, claim }: { evidence: EvidenceAvailable; claim?: string }) {
  const plan = useMemo(() => planOpen(evidence, claim), [evidence, claim]);
  const original =
    plan.format === "pdf" ? plan.page !== null && <PdfPages evidence={evidence} plan={plan} /> : plan.format !== "docx" && plan.format !== "other" && <TextPassage evidence={evidence} plan={plan} />;
  return (
    <div className={cn("grid items-start gap-x-14 gap-y-7", original && "lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]")}>
      <div className={cn("grid gap-6", original && "lg:sticky lg:top-24")}>
        {plan.ocrNotice && <p role="note" className="font-medium">{plan.ocrNotice}</p>}
        {claim && (
          <div>
            <p className="mb-1 text-xs text-desk-quiet">The answer says</p>
            <p className="font-serif text-base leading-[1.55]">{asRead(claim)}</p>
          </div>
        )}
        <div>
          <p className="mb-1 text-xs text-desk-quiet">The document says</p>
          <div className={cn(!original && "original relative ml-6 px-5 py-4 sm:px-7 sm:py-6")}>
            {!original && <EdgeFlag label={evidence.label} />}
            <Passage evidence={evidence} plan={plan} short={!!original} />
          </div>
        </div>
        {plan.supporting.length > 0 && (
          <p className="text-xs text-desk-quiet">Marked: the part closest to the sentence you came from. The citation covers the whole passage.</p>
        )}
        {plan.format === "pdf" && plan.page === null && (
          <p role="status">Page unavailable: the quoted passage above is shown without a page preview.</p>
        )}
        {(plan.format === "docx" || plan.format === "other") && (
          <p className="text-xs text-desk-quiet">A rendered preview is not available for this file type; the cited passage is shown above.</p>
        )}
      </div>
      {original}
    </div>
  );
}

/** The flag of the answer at the other end: on the left edge of the original, at the marked words. */
function EdgeFlag({ label, top }: { label: string; top?: number }) {
  return <span aria-hidden="true" className="flag flag-left" data-n={passageNumber(label)} style={top === undefined ? undefined : { top }} />;
}

/**
 * The whole passage. Beside the original it is a window onto the words that matter, because the page itself is there to read; the rest
 * opens on request.
 */
function Passage({ evidence, plan, short }: { evidence: EvidenceAvailable; plan: OpenPlan; short: boolean }) {
  const ref = useRef<HTMLQuoteElement>(null);
  const [cut, setCut] = useState(false);
  const [whole, setWhole] = useState(false);
  const windowed = short && !whole;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !windowed) return;
    setCut(el.scrollHeight > el.clientHeight + 8);
    const mark = el.querySelector<HTMLElement>("[data-row]:has(mark), mark");
    if (mark && plan.supporting.length > 0) el.scrollTop = Math.max(0, mark.offsetTop - el.offsetTop - 2);
  }, [windowed, plan]);
  return (
    <>
      <blockquote
        ref={ref}
        className={cn("whitespace-pre-line font-serif text-base leading-[1.55]", short ? "text-desk-quiet" : "text-quiet", windowed && "max-h-60 overflow-hidden", windowed && cut && "passage-window")}
      >
        <PassageText text={evidence.quote} parts={plan.supporting} all={plan.supporting.length === 0} />
      </blockquote>
      {windowed && cut && (
        <Button variant="link" size="sm" className="-ml-2.5 mt-1" onClick={() => setWhole(true)}>
          Show the whole passage
        </Button>
      )}
    </>
  );
}

// ---------------------------------------------------------------- text, markdown, CSV, DOCX

const WINDOW = 1500;

function TextPassage({ evidence, plan }: { evidence: EvidenceAvailable; plan: OpenPlan }) {
  const stored = useStoredText(citedFileUrl(evidence));
  const markRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (stored.status === "ready") showMarked(markRef.current);
  }, [stored]);

  if (stored.status === "failed") return <p role="alert">The original file could not be loaded.</p>;
  if (stored.status === "loading") return <p className="caret text-desk-quiet">Loading the original…</p>;
  const { text } = stored;

  const [only] = plan.supporting;
  const wanted = plan.supporting.length === 1 ? evidence.quote.slice(only.start, only.end) : evidence.quote;
  const parts = splitAtPassage(text, wanted, plan.lines);
  if (!parts) {
    return <p role="status">The passage was not found in the stored file (it may have changed since it was cited).</p>;
  }
  const [before, hit, after] = parts;
  return (
    <div className="original relative ml-6 px-5 py-5 sm:px-8 sm:py-7">
      <pre
        tabIndex={0}
        aria-label={`${evidence.sourceName}, highlighted passage in context`}
        className="whitespace-pre-wrap font-serif text-sm leading-[1.6] text-quiet [overflow-wrap:anywhere]"
      >
        {before.length > WINDOW ? `…${before.slice(-WINDOW)}` : before}
        <EdgeFlag label={evidence.label} />
        <mark ref={markRef} className="marked">{hit}</mark>
        {after.length > WINDOW ? `${beginning(after, WINDOW)}…` : after}
      </pre>
    </div>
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
        <div role="group" aria-label="Pages of the passage" className="ml-6 flex flex-wrap gap-1">
          {plan.pages.map(({ page }) => (
            <button
              key={page}
              type="button"
              aria-pressed={page === part.page}
              onClick={() => setChosen(page)}
              className="min-h-10 rounded-md px-3 text-desk-quiet hover:bg-press aria-pressed:bg-press aria-pressed:font-semibold aria-pressed:text-desk-ink"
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
    if (pdf.state === "ready") showMarked(firstRect.current);
  }, [pdf]);

  const first = pdf.state === "ready" ? Math.max(0, pdf.rects.findIndex((r) => r.supporting)) : 0;

  return (
    <div ref={wrapRef} className="ml-6 grid gap-3">
      {pdf.state === "loading" && <p className="caret text-desk-quiet">Loading page {page}…</p>}
      {pdf.state === "error" && <p role="alert">The original PDF page could not be shown. The cited passage is above.</p>}
      <div
        className="original relative isolate"
        role="img"
        aria-label={`${evidence.sourceName}, page ${page}${pdf.state === "ready" && pdf.located ? ", cited passage highlighted" : ""}`}
        hidden={pdf.state === "error"}
        style={pdf.state === "ready" ? { width: pdf.width, height: pdf.height } : undefined}
      >
        <canvas ref={canvasRef} className="block" />
        {pdf.state === "ready" &&
          pdf.rects.map(({ supporting, ...rect }, i) => (
            <div key={i} ref={i === first ? firstRect : undefined} className={supporting ? BOX : REST_OF_PASSAGE} style={rect} aria-hidden />
          ))}
        {pdf.state === "ready" && pdf.located && <EdgeFlag label={evidence.label} top={pdf.rects[first].top - 4} />}
      </div>
      {pdf.state === "ready" && !pdf.located && (
        <p role="status">The passage could not be located on this page; use the quoted text above.</p>
      )}
    </div>
  );
}
