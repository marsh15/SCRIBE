"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/*
 * The landing page's demonstration of the mechanism: an answer whose exhibit tags open the passage they cite.
 * Example content only (a fictional policy and contract), labelled as such on the page.
 */

type Exhibit = {
  label: string;
  source: string;
  locator: string;
  page: string;
  before: string;
  passage: string;
  after: string;
};

const EXHIBITS: Exhibit[] = [
  {
    label: "E1",
    source: "Security policy.pdf",
    locator: "p. 8 · §4.2 Reporting",
    page: "SEC-008",
    before: "4.2 Reporting. Staff who observe a suspected incident should raise it with their manager. ",
    passage: "Confirmed security incidents shall be reported to the Security Lead no later than 24 hours after discovery.",
    after: " Reports must include the systems affected and the time of discovery.",
  },
  {
    label: "E2",
    source: "Vendor MSA.docx",
    locator: "p. 11 · Clause 9.3",
    page: "MSA-011",
    before: "9.3 Breach notification. Each party shall maintain an incident response plan. ",
    passage: "Vendor shall notify Customer in writing within seventy-two (72) hours of becoming aware of a Personal Data Breach.",
    after: " Notice shall describe the nature of the breach and the measures taken.",
  },
];

export function ExhibitDemo() {
  const [active, setActive] = useState(0);
  const touched = useRef(false);

  // Walk through the exhibits until the visitor takes over; never under reduced motion.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => {
      if (!touched.current) setActive((i) => (i + 1) % EXHIBITS.length);
    }, 3800);
    return () => clearInterval(id);
  }, []);

  const pick = (index: number) => {
    touched.current = true;
    setActive(index);
  };

  const tag = (index: number) => (
    <button
      type="button"
      className="exhibit-tag"
      data-active={active === index}
      aria-pressed={active === index}
      aria-label={`Exhibit ${EXHIBITS[index].label}: ${EXHIBITS[index].source}, ${EXHIBITS[index].locator}`}
      onMouseEnter={() => pick(index)}
      onFocus={() => pick(index)}
      onClick={() => pick(index)}
    >
      {EXHIBITS[index].label}
    </button>
  );

  const exhibit = EXHIBITS[active];

  return (
    <figure className="grid gap-0 overflow-hidden rounded-md border border-rail-rule bg-paper text-foreground md:grid-cols-[1fr_1fr]">
      {/* The answer */}
      <div className="flex flex-col border-b border-border p-6 sm:p-7 md:border-b-0 md:border-r">
        <p className="text-xs font-medium text-muted-foreground">Question</p>
        <p className="mt-1 text-[17px] font-semibold leading-snug tracking-[-0.01em]">
          When must a security incident be reported, and to whom?
        </p>
        <div className="mt-5 space-y-3 text-[15px] leading-7">
          <p>
            A confirmed incident goes to the Security Lead within 24 hours of discovery{tag(0)}
            <span className="stamp ml-1 align-[0.12em] text-[9.5px] text-ok">✓ Verified</span>
          </p>
          <p>
            If customer data may be affected, the vendor must also notify the customer in writing within 72 hours
            {tag(1)}
            <span className="stamp ml-1 align-[0.12em] text-[9.5px] text-ok">✓ Verified</span>
          </p>
          <p className="text-muted-foreground">
            Neither source sets a deadline for suspected incidents.
            <span className="stamp ml-1 align-[0.12em] text-[9.5px]">○ Uncited</span>
          </p>
        </div>
        <p className="mt-auto pt-6 text-xs text-muted-foreground">Point at a tag to open its passage. Example documents.</p>
      </div>

      {/* The page it came from */}
      <div className="relative bg-background p-5 sm:p-7" aria-live="polite">
        <div className="flex items-start gap-2.5 text-xs">
          <span className="exhibit-tag ml-0 mt-0.5 cursor-default">{exhibit.label}</span>
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-medium">{exhibit.source}</span>
            <span className="block font-mono text-[11px] text-muted-foreground">{exhibit.locator}</span>
          </span>
        </div>
        <div className="relative mt-4 min-h-[15rem] rounded-sm border border-border bg-sheet px-5 pb-10 pt-5 text-[13.5px] leading-6 text-sheet-ink">
          {EXHIBITS.map((item, index) => (
            <p
              key={item.label}
              className={cn(
                "transition-[opacity,filter,transform] duration-500 ease-[var(--ease-out-quint)]",
                index === active ? "relative opacity-100" : "pointer-events-none absolute inset-x-5 top-5 translate-y-1 opacity-0 blur-[2px]",
              )}
              aria-hidden={index !== active}
            >
              <span className="text-sheet-muted">{item.before}</span>
              <mark className="passage-mark">{item.passage}</mark>
              <span className="text-sheet-muted">{item.after}</span>
            </p>
          ))}
          <span className="absolute bottom-3 right-4 font-mono text-[10.5px] tracking-wider text-sheet-muted">{exhibit.page}</span>
        </div>
      </div>
      <figcaption className="sr-only">
        Example of a Scribe answer. Each exhibit tag opens the passage it cites in the source document.
      </figcaption>
    </figure>
  );
}
