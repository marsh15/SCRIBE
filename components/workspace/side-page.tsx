import Link from "next/link";
import type { ReactNode } from "react";
import { ScribeName } from "@/components/scribe-mark";
import { cn } from "@/lib/utils";

const WIDTH = "mx-auto w-full max-w-[80rem] px-4 sm:px-8";

/** A page beside the workspace: usage, the retrieval lab, evaluation, administration. `action` is the way back, or the links of its area. */
export function SidePage({ action, children }: { action?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className={cn(WIDTH, "flex min-h-16 flex-wrap items-center justify-between gap-x-6")}>
        <Link href="/" aria-label="Scribe home" className="flex min-h-11 items-center rounded-sm">
          <ScribeName />
        </Link>
        {action}
      </header>
      <main className={cn(WIDTH, "pb-20 pt-4 sm:pt-7")}>{children}</main>
    </div>
  );
}

export const SIDE_LINK = "inline-flex min-h-11 items-center font-semibold text-pen hover:underline hover:underline-offset-4";

export function PageTitle({ id, children, intro }: { id?: string; children: ReactNode; intro?: ReactNode }) {
  return (
    <>
      <h1 id={id} className="font-serif text-2xl [overflow-wrap:anywhere]">
        {children}
      </h1>
      {intro && <p className="mt-2 max-w-[68ch] text-pretty text-base text-desk-quiet">{intro}</p>}
    </>
  );
}

/** A table on a sheet of its own. It scrolls sideways when the screen is too narrow for it, also with the keyboard. */
export function TableSheet({ label, minWidth, caption, children }: { label: string; minWidth: number; caption: ReactNode; children: ReactNode }) {
  return (
    <div className="sheet overflow-x-auto" tabIndex={0} role="region" aria-label={`${label}, scrollable`}>
      <table className="figures" style={{ minWidth }}>
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  );
}
