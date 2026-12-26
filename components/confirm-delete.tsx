"use client";

import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Two-step delete: the first press arms it, the second confirms. Disarms after 3 s or on blur. */
export function ConfirmDelete({
  onConfirm,
  label,
  always = false,
}: {
  onConfirm: () => void;
  label: string;
  /** Shown at all times, not only when its row (`group`) is pointed at or has the focus. */
  always?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return (
    <button
      type="button"
      aria-label={armed ? `Confirm: ${label}` : label}
      title={armed ? "Press again to confirm" : label}
      onBlur={() => setArmed(false)}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (timer.current) clearTimeout(timer.current);
        setArmed(!armed);
        if (armed) onConfirm();
        else timer.current = setTimeout(() => setArmed(false), 3000);
      }}
      className={cn(
        "relative grid h-8 shrink-0 place-items-center rounded-md transition-[opacity,background-color,color] duration-100 before:absolute before:-inset-1.5 before:content-['']",
        armed ? "bg-red/10 px-2.5 text-xs font-semibold text-red" : "w-8 text-desk-quiet hover:bg-press hover:text-desk-ink",
        !armed && !always && "opacity-0 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100",
      )}
    >
      {armed ? "Delete" : <Trash2 className="size-[15px]" aria-hidden="true" />}
    </button>
  );
}

/** "Remove all", then "Delete all N" beside a Cancel button. */
export function ConfirmDeleteAll({ count, onConfirm }: { count: number; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <Button type="button" variant="link" size="sm" className="text-xs font-medium text-desk-quiet" onClick={() => setArmed(true)}>
        Remove all
      </Button>
    );
  }
  return (
    <span className="flex items-center">
      <Button
        type="button"
        variant="destructive"
        size="sm"
        className="text-xs"
        onClick={() => {
          setArmed(false);
          onConfirm();
        }}
      >
        Delete all {count}
      </Button>
      <Button type="button" variant="link" size="sm" className="text-xs" aria-label="Cancel" autoFocus onClick={() => setArmed(false)}>
        Cancel
      </Button>
    </span>
  );
}
