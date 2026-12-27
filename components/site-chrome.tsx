import Link from "next/link";
import type { ReactNode } from "react";
import { ScribeName } from "@/components/scribe-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const REPO_URL = "https://github.com/marsh15/SCRIBE";
/** Signed in or not: the sign-in page sends whoever has a session straight on. */
export const START_URL = "/sign-in?redirect_url=/chat";

/** The width that everything on a public page shares. */
export const PAGE = "mx-auto w-full max-w-[77.5rem] px-[18px] sm:px-8";

const NAV_LINK = "hidden min-h-11 items-center px-3 text-desk-quiet hover:text-desk-ink hover:underline hover:underline-offset-4 md:inline-flex";

export function SiteHeader() {
  return (
    <header className={cn(PAGE, "flex h-16 items-center justify-between gap-2 sm:h-20 sm:gap-4")}>
      <Link href="/" className="flex min-h-11 items-center rounded-sm" aria-label="Scribe home">
        <ScribeName className="text-xl" />
      </Link>
      <nav aria-label="Primary" className="-mr-2 flex items-center sm:-mr-4">
        <Link href="/#how-it-works" className={NAV_LINK}>
          How it works
        </Link>
        <Link href="/#engineering" className={NAV_LINK}>
          Engineering
        </Link>
        <Link href={REPO_URL} target="_blank" rel="noreferrer" className={NAV_LINK}>
          Source
        </Link>
        <ThemeToggle />
        <Button asChild variant="link" className="max-sm:px-2">
          <Link href={START_URL}>Open workspace</Link>
        </Button>
      </nav>
    </header>
  );
}

export function SiteFooter() {
  const item = "inline-flex min-h-11 items-center hover:text-desk-ink hover:underline hover:underline-offset-4";
  return (
    <footer className={cn(PAGE, "flex flex-wrap items-center justify-between gap-x-10 gap-y-2 pb-8 pt-10 text-desk-quiet")}>
      <p>Scribe is a portfolio project by Santosh Kumar.</p>
      <nav aria-label="Footer" className="flex flex-wrap gap-x-6">
        <Link href="/pricing" className={item}>
          Pricing
        </Link>
        <Link href="/changelog" className={item}>
          Changelog
        </Link>
        <Link href={REPO_URL} target="_blank" rel="noreferrer" className={item}>
          GitHub
        </Link>
        <a href="mailto:santoshkumarsp2004@gmail.com" className={item}>
          Contact
        </a>
      </nav>
    </footer>
  );
}

/** A public page with little on it: the header, one column, the footer. */
export function SitePage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main className={cn(PAGE, "flex-1 pb-10 pt-6 sm:pt-12", className)}>{children}</main>
      <SiteFooter />
    </div>
  );
}
