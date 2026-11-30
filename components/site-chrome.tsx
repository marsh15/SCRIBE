import Link from "next/link";
import { Github } from "lucide-react";
import { ScribeMark } from "@/components/scribe-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";

export const REPO_URL = "https://github.com/marsh15/SCRIBE";

/** Header for public pages. `tone="rail"` sits on the docket-navy hero. */
export function SiteHeader({ tone = "page" }: { tone?: "page" | "rail" }) {
  const onRail = tone === "rail";
  const link = cn(
    "hidden min-h-11 items-center gap-2 rounded-md px-3 text-sm transition-colors sm:inline-flex",
    onRail ? "text-rail-muted hover:text-rail-foreground" : "text-muted-foreground hover:text-foreground",
  );
  return (
    <header className={cn(onRail ? "rail-surface text-rail-foreground" : "border-b border-border")}>
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
        <Link href="/" className="flex min-h-11 items-center gap-2.5 text-[17px] font-semibold tracking-[-0.015em]" aria-label="Scribe home">
          <ScribeMark className="size-7" />
          Scribe
        </Link>
        <nav aria-label="Primary" className="flex items-center gap-1">
          <Link href="/#how-it-works" className={link}>
            How it works
          </Link>
          <Link href="/#engineering" className={link}>
            Engineering
          </Link>
          <Link href={REPO_URL} target="_blank" rel="noreferrer" className={link}>
            <Github className="size-4" aria-hidden="true" />
            Source
          </Link>
          <ThemeToggle tone={onRail ? "rail" : "page"} />
          <Link
            href="/sign-in?redirect_url=/chat"
            className={cn(
              "ml-1 inline-flex h-10 items-center rounded-md px-4 text-sm font-semibold transition-colors active:translate-y-px",
              onRail ? "bg-rail-foreground text-rail hover:bg-white" : "bg-primary text-primary-foreground hover:bg-primary/90",
            )}
          >
            <span className="sm:hidden">Open</span>
            <span className="hidden sm:inline">Open workspace</span>
          </Link>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  const item = "inline-flex min-h-11 items-center transition-colors hover:text-foreground";
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-5 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <p className="flex items-center gap-2">
          <ScribeMark className="size-4 text-foreground" />
          <span className="text-foreground">Scribe</span> · Built by Santosh Kumar
        </p>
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
      </div>
    </footer>
  );
}
