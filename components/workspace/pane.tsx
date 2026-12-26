import Link from "next/link";
import type { ReactNode } from "react";
import { ScribeName } from "@/components/scribe-mark";

/** A phone shows no source list beside the page, so the name stands above it. `action` is what belongs at its right. */
export function PhoneBar({ action }: { action?: ReactNode }) {
  return (
    <div className="flex h-14 shrink-0 items-center justify-between pl-4 pr-2 lg:hidden">
      <Link href="/" aria-label="Scribe home" className="flex min-h-11 items-center rounded-sm">
        <ScribeName />
      </Link>
      {action}
    </div>
  );
}

/** The middle of the workspace for a page that is not a thread: one column that scrolls. */
export function PaneScroll({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <PhoneBar />
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto w-full max-w-[50rem] px-4 pb-16 pt-2 sm:px-8 lg:pt-9">{children}</div>
      </div>
    </div>
  );
}
