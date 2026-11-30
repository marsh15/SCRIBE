import { cn } from "@/lib/utils";

/**
 * Scribe's mark: an exhibit sticker. A filed page (the frame) with its corner tab in exhibit yellow.
 * Drawn as geometry so it stays crisp at 16px and in both themes.
 */
export function ScribeMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={cn("shrink-0", className)}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <rect x="3.75" y="2.75" width="16.5" height="18.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7.5 8.5h9M7.5 12h9M7.5 15.5h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <rect x="13" y="13.5" width="9" height="7" rx="1" fill="var(--exhibit)" />
      <path d="M15.25 17h4.5" stroke="var(--exhibit-ink)" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
