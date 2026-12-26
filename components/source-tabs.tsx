"use client";

import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface SourceTabDef {
  id: string;
  label: string;
  /** Optional trailing count shown in the tab label. */
  count?: number | null;
  /** Rendered only while the tab is selected, so a panel fetches nothing until it is opened. */
  render: () => ReactNode;
}

export interface SourceTabsProps {
  tabs: SourceTabDef[];
  activeId: string;
  onChange: (id: string) => void;
  label: string;
  /** The flag of the document (1 to 8), on the edge of its sheet. */
  flag?: number;
}

/**
 * WAI-ARIA tabs with automatic activation: Left/Right (wrapping), Home and End move focus and select; only the
 * selected tab is in the tab order (roving tabindex). The selected tab is a part of the sheet below it, like the tab of a divider, so the
 * state is a shape and a weight and not only a colour. Focus has its own ring.
 */
export function SourceTabs({ tabs, activeId, onChange, label, flag }: SourceTabsProps) {
  const base = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const tabId = (id: string) => `${base}-tab-${id}`;
  const panelId = (id: string) => `${base}-panel-${id}`;

  function move(to: number) {
    const target = tabs[(to + tabs.length) % tabs.length];
    if (!target) return;
    onChange(target.id);
    refs.current[target.id]?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    switch (event.key) {
      case "ArrowRight":
        event.preventDefault();
        move(index + 1);
        break;
      case "ArrowLeft":
        event.preventDefault();
        move(index - 1);
        break;
      case "Home":
        event.preventDefault();
        move(0);
        break;
      case "End":
        event.preventDefault();
        move(tabs.length - 1);
        break;
    }
  }

  const active = tabs.find((t) => t.id === activeId) ?? tabs[0];

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-[56rem] flex-1 flex-col sm:px-8">
      <div role="tablist" aria-label={label} aria-orientation="horizontal" className="flex shrink-0 overflow-x-auto pt-1 [scrollbar-width:none] max-sm:px-1.5">
        {tabs.map((tab, index) => {
          const selected = tab.id === active?.id;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                refs.current[tab.id] = node;
              }}
              id={tabId(tab.id)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={panelId(tab.id)}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(tab.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(
                "inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-t-sm px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pen sm:px-4",
                selected ? "bg-paper font-semibold text-print" : "font-medium text-desk-quiet hover:text-desk-ink",
              )}
            >
              {tab.label}
              {typeof tab.count === "number" && <span className="font-normal">({tab.count})</span>}
            </button>
          );
        })}
      </div>
      <div data-flag={flag} className="sheet relative flex min-h-0 flex-1 flex-col">
        {flag !== undefined && <span className="source-flag source-flag-out max-sm:hidden" aria-hidden="true" />}
        {tabs.map((tab) => {
          const selected = tab.id === active?.id;
          return (
            <div
              key={tab.id}
              id={panelId(tab.id)}
              role="tabpanel"
              aria-labelledby={tabId(tab.id)}
              hidden={!selected}
              tabIndex={0}
              className="min-h-0 flex-1 overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pen"
            >
              {selected ? tab.render() : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
