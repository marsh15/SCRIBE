import { cn } from "@/lib/utils";

/** Scribe's mark: a page with two flags on its edge. Drawn on whole pixels at 22 by 24, so it stays crisp in both themes. */
export function ScribeMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox="0 0 22 24"
      className={cn("h-6 w-auto shrink-0", className)}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path d="M1 1h14v22H1z" fill="var(--paper)" stroke="currentColor" strokeWidth="1.6" />
      <path d="M12.5 5H21v4.2h-8.5z" fill="var(--flag-1)" />
      <path d="M12.5 11.5H21v4.2h-8.5z" fill="var(--flag-2)" />
    </svg>
  );
}

/** The mark with the name, as it stands at the top of every page. */
export function ScribeName({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 font-serif text-lg font-semibold leading-none text-desk-ink", className)}>
      <ScribeMark />
      Scribe
    </span>
  );
}
