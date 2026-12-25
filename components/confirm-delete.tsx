"use client";

import { useEffect, useRef, useState } from "react";
import { Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";

type Tone = "rail" | "page";

/** Two-step delete: the first press arms it, the second confirms. Disarms after 3 s or on blur. */
export function ConfirmDelete({
  onConfirm,
  disabled,
  label,
  tone = "rail",
}: {
  onConfirm: () => void;
  disabled?: boolean;
  label: string;
  tone?: Tone;
}) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={armed ? `Confirm: ${label}` : label}
      title={armed ? "Press again to confirm" : label}
      onBlur={() => setArmed(false)}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (disabled) return;
        if (timer.current) clearTimeout(timer.current);
        setArmed(!armed);
        if (armed) onConfirm();
        else timer.current = setTimeout(() => setArmed(false), 3000);
      }}
      className={cn(
        "relative grid shrink-0 place-items-center rounded-sm transition-[opacity,background-color,color] duration-150 before:absolute before:-inset-1.5 before:content-['']",
        tone === "rail" ? "h-8 text-rail-muted" : "h-9 text-muted-foreground",
        armed && "w-auto px-2 font-mono text-[11px] font-semibold uppercase tracking-wide",
        armed && (tone === "rail" ? "bg-rail-bad/15 text-rail-bad" : "bg-bad/10 text-bad"),
        !armed && tone === "rail" &&
          "w-8 opacity-0 hover:bg-rail-rule hover:text-rail-foreground focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100",
        !armed && tone === "page" && "w-9 hover:bg-bad/10 hover:text-bad",
      )}
    >
      {armed ? "Delete" : <Trash2 className={tone === "rail" ? "size-3.5" : "size-4"} aria-hidden="true" />}
    </button>
  );
}

/** "Remove all", then "Delete all N" beside a Cancel button. */
export function ConfirmDeleteAll({ count, onConfirm, tone = "rail" }: { count: number; onConfirm: () => void; tone?: Tone }) {
  const [armed, setArmed] = useState(false);
  const quiet = tone === "rail" ? "hover:bg-rail-raised hover:text-rail-foreground" : "text-xs text-muted-foreground hover:bg-muted hover:text-foreground";
  const danger = tone === "rail" ? "text-rail-bad hover:bg-rail-bad/15" : "text-xs text-bad hover:bg-bad/10";
  if (!armed) {
    return (
      <button
        type="button"
        className={cn("relative h-8 rounded-sm px-2 before:absolute before:-inset-y-1.5 before:inset-x-0 before:content-['']", quiet)}
        onClick={() => setArmed(true)}
      >
        Remove all
      </button>
    );
  }
  return (
    <span className="flex items-center gap-1">
      <button
        type="button"
        className={cn("relative h-8 rounded-sm px-2 font-semibold before:absolute before:-inset-y-1.5 before:inset-x-0 before:content-['']", danger)}
        onClick={() => {
          setArmed(false);
          onConfirm();
        }}
      >
        Delete all {count}
      </button>
      <button
        type="button"
        aria-label="Cancel"
        autoFocus
        className={cn("relative grid size-8 place-items-center rounded-sm before:absolute before:-bottom-1.5 before:-left-1 before:-right-2 before:-top-1.5 before:content-['']", quiet)}
        onClick={() => setArmed(false)}
      >
        <X className="size-3.5" aria-hidden="true" />
      </button>
    </span>
  );
}
