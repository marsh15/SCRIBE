"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

/** pdf.js weighs more than the rest of the page: it is loaded when a PDF is drawn, not before. */
export async function openPdf(url: string): Promise<PDFDocumentProxy> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  return pdfjs.getDocument({ url }).promise;
}

/** Draws a page that is `width` points wide on the screen, and returns the scale and frame it was drawn in. */
export async function drawPage(page: PDFPageProxy, canvas: HTMLCanvasElement, width: number) {
  const base = page.getViewport({ scale: 1 });
  const scale = width / base.width;
  const viewport = page.getViewport({ scale });
  // More pixels than points on a high-density screen, where the page would be blurred otherwise.
  const density = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(viewport.width * density);
  canvas.height = Math.floor(viewport.height * density);
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  await page.render({ canvasContext: canvas.getContext("2d")!, canvas, viewport, transform: [density, 0, 0, density, 0, 0] }).promise;
  return { base, scale, viewport };
}

type State = { status: "loading" } | { status: "failed" } | { status: "ready"; pdf: PDFDocumentProxy; ratio: number };

/** All pages of a stored PDF, for browsers that show none inside a page: those of phones. */
export function PdfDocument({ url, name }: { url: string; name: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    let live = true;
    let opened: PDFDocumentProxy | null = null;
    setState({ status: "loading" });
    openPdf(url)
      .then(async (pdf) => {
        opened = pdf;
        const { width, height } = (await pdf.getPage(1)).getViewport({ scale: 1 });
        if (live) setState({ status: "ready", pdf, ratio: width / height });
        else void pdf.destroy();
      })
      .catch(() => live && setState({ status: "failed" }));
    return () => {
      live = false;
      void opened?.destroy();
    };
  }, [url]);

  if (state.status === "loading") return <p role="status" className="caret p-5 text-quiet">Loading the file</p>;
  if (state.status === "failed") {
    return <p role="alert" className="p-5">The pages could not be shown here. Use “Open original” above to see the file.</p>;
  }
  return (
    <ol className="space-y-5 p-4 pb-8 sm:p-8">
      {Array.from({ length: state.pdf.numPages }, (_, i) => (
        <li key={i}>
          {state.pdf.numPages > 1 && <p className="mb-1 text-xs text-quiet">Page {i + 1}</p>}
          <Page pdf={state.pdf} number={i + 1} ratio={state.ratio} name={name} />
        </li>
      ))}
    </ol>
  );
}

/** Drawn when it comes near the screen. Until then it holds its place, with the shape of the first page. */
function Page({ pdf, number, ratio, name }: { pdf: PDFDocumentProxy; number: number; ratio: number; name: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState<"no" | "yes" | "failed">("no");
  useEffect(() => {
    let live = true;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        pdf
          .getPage(number)
          .then(async (page) => {
            if (live) await drawPage(page, canvas.current!, frame.current!.clientWidth);
          })
          .then(
            () => live && setDrawn("yes"),
            () => live && setDrawn("failed"),
          );
      },
      { rootMargin: "600px" },
    );
    observer.observe(frame.current!);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [pdf, number]);
  return (
    <div ref={frame} role="img" aria-label={`${name}, page ${number}`} className="original overflow-hidden" style={drawn === "yes" ? undefined : { aspectRatio: ratio }}>
      {drawn === "failed" && <p className="p-5 text-quiet">This page could not be shown.</p>}
      <canvas ref={canvas} className="block max-w-full" hidden={drawn === "failed"} />
    </div>
  );
}
