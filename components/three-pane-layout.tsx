"use client";

import { createPortal } from "react-dom";
import { useCallback, type ReactNode } from "react";
import { Group, Panel, Separator, useGroupRef } from "react-resizable-panels";
import type { UIMessage } from "@ai-sdk/react";
import { Sidebar } from "@/components/sidebar";
import { RAGInspector } from "@/components/rag-inspector";
import { useEffect, useState } from "react";
import { Files, MessageSquare, Stamp } from "lucide-react";
import { cn } from "@/lib/utils";

interface ThreePaneLayoutProps {
  children: ReactNode;
  messages?: UIMessage[];
  status?: string;
  chatId?: string;
  /** Replace the data-backed source rail (used by the development fixture route). */
  renderSidebar?: (options: { onResetLayout: () => void }) => ReactNode;
}

const DEFAULT_LAYOUT = {
  sidebar: 20,
  main: 54,
  inspector: 26,
};

const STORAGE_KEY = "scribe-layout-v9";
const PANEL_IDS = ["sidebar", "main", "inspector"] as const;

type LayoutMap = typeof DEFAULT_LAYOUT;

function ResizeHandle() {
  return (
    <Separator className="group relative w-px bg-border outline-none transition-colors duration-150 before:absolute before:inset-y-0 before:-left-1.5 before:-right-1.5 before:content-[''] hover:bg-foreground/40 focus-visible:bg-foreground data-[separator=active]:bg-foreground">
      <span className="sr-only">Resize panes</span>
    </Separator>
  );
}

function isLayoutValid(l: LayoutMap) {
  const sum = l.sidebar + l.main + l.inspector;
  return (
    l.sidebar >= 16 &&
    l.main >= 40 &&
    l.inspector >= 20 &&
    l.sidebar <= 30 &&
    l.inspector <= 38 &&
    Math.abs(sum - 100) <= 0.5
  );
}

function normalizeLayoutValue(value: number) {
  return Number(value.toFixed(2));
}

function normalizeLayout(raw: unknown): LayoutMap | null {
  if (!raw || typeof raw !== "object") return null;

  const parsed = raw as Partial<Record<(typeof PANEL_IDS)[number], unknown>>;
  const values = PANEL_IDS.map((panelId) => parsed[panelId]);

  if (
    !values.every(
      (value) => typeof value === "number" && Number.isFinite(value),
    )
  ) {
    return null;
  }

  let [sidebar, main, inspector] = values as number[];
  const rawSum = sidebar + main + inspector;

  if (rawSum > 0 && rawSum <= 1.01) {
    sidebar *= 100;
    main *= 100;
    inspector *= 100;
  }

  const normalized: LayoutMap = {
    sidebar: normalizeLayoutValue(sidebar),
    main: normalizeLayoutValue(main),
    inspector: normalizeLayoutValue(inspector),
  };

  if (!isLayoutValid(normalized)) {
    return null;
  }

  return normalized;
}

function persistLayout(layout: LayoutMap) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
}

export function ThreePaneLayout({
  children,
  messages = [],
  status = "ready",
  chatId,
  renderSidebar,
}: ThreePaneLayoutProps) {
  const groupRef = useGroupRef();
  const [layout, setLayout] = useState(DEFAULT_LAYOUT);
  const [mounted, setMounted] = useState(false);
  const [mobilePane, setMobilePane] = useState<"sources" | "chat" | "evidence">(
    "chat",
  );
  // Exactly one layout tree is mounted. The page itself (`children`: the chat stream and its unsent draft) is
  // rendered once, through a portal into `chatHost`, and that element is moved into whichever slot is current.
  // Switching mobile panes or crossing the desktop breakpoint therefore never remounts it.
  const [isDesktop, setIsDesktop] = useState(false);
  const [chatHost] = useState<HTMLDivElement | null>(() => {
    if (typeof document === "undefined") return null;
    const host = document.createElement("div");
    host.className = "flex h-full min-h-0 min-w-0 flex-col";
    host.dataset.chatHost = "";
    return host;
  });
  const attachChatHost = useCallback(
    (slot: HTMLElement | null) => {
      if (slot && chatHost && chatHost.parentElement !== slot) slot.appendChild(chatHost);
    },
    [chatHost],
  );
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const sync = () => setIsDesktop(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  const resetLayout = () => {
    groupRef.current?.setLayout(DEFAULT_LAYOUT);
    setLayout(DEFAULT_LAYOUT);
    persistLayout(DEFAULT_LAYOUT);
  };

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        persistLayout(DEFAULT_LAYOUT);
        return;
      }

      const normalized = normalizeLayout(JSON.parse(raw));
      if (normalized) {
        setLayout(normalized);
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
        persistLayout(DEFAULT_LAYOUT);
      }
    } catch {
      window.localStorage.removeItem(STORAGE_KEY);
      persistLayout(DEFAULT_LAYOUT);
    } finally {
      setMounted(true);
    }
  }, []);

  useEffect(() => {
    if (!mounted) return;

    const currentLayout = groupRef.current?.getLayout();
    const normalized = normalizeLayout(currentLayout);

    if (!normalized) {
      groupRef.current?.setLayout(DEFAULT_LAYOUT);
      setLayout(DEFAULT_LAYOUT);
      persistLayout(DEFAULT_LAYOUT);
    }
  }, [groupRef, mounted]);

  if (!mounted) {
    return (
      <div className="flex h-dvh w-full bg-background" aria-busy="true">
        <div className="hidden h-full w-[20%] min-w-64 bg-rail lg:block" />
        <div className="flex-1" />
      </div>
    );
  }

  const mobileTabs = [
    ["sources", Files, "Sources"],
    ["chat", MessageSquare, "Ask"],
    ["evidence", Stamp, "Exhibits"],
  ] as const;

  return (
    <div className="h-dvh w-full overflow-hidden bg-background text-foreground">
      {!isDesktop ? (
        <div className="flex h-full flex-col">
          <main className="relative min-h-0 flex-1">
            {mobilePane === "sources" && (
              <div className="absolute inset-0">
                {renderSidebar ? renderSidebar({ onResetLayout: () => {} }) : <Sidebar />}
              </div>
            )}
            {/* Kept mounted while another pane is shown. `invisible` + `inert` hide it from sight, focus and
                assistive technology but keep its scroll position, draft and any answer still streaming. */}
            <div
              ref={attachChatHost}
              data-pane="chat"
              inert={mobilePane !== "chat"}
              aria-hidden={mobilePane !== "chat" ? true : undefined}
              className={cn("absolute inset-0 bg-background", mobilePane !== "chat" && "invisible")}
            />
            {mobilePane === "evidence" && (
              <div className="absolute inset-0 bg-background">
                <RAGInspector
                  messages={messages}
                  status={status}
                  chatId={chatId}
                />
              </div>
            )}
          </main>
          <nav
            aria-label="Workspace"
            className="grid shrink-0 grid-cols-3 border-t border-border bg-paper pb-[env(safe-area-inset-bottom)]"
          >
            {mobileTabs.map(([pane, Icon, label]) => {
              const active = mobilePane === pane;
              return (
                <button
                  key={pane}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMobilePane(pane)}
                  className={cn(
                    "relative flex min-h-14 flex-col items-center justify-center gap-1 text-xs font-medium transition-colors",
                    active
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {active && (
                    <span
                      className="absolute inset-x-6 top-0 h-0.5 bg-foreground"
                      aria-hidden="true"
                    />
                  )}
                  <Icon className="size-[18px]" aria-hidden="true" />
                  {label}
                </button>
              );
            })}
          </nav>
        </div>
      ) : (
        <div className="h-full">
          <Group
            orientation="horizontal"
            id="scribe-layout"
            groupRef={groupRef}
            defaultLayout={layout}
            onLayoutChanged={(nextLayout) => {
              const normalized = normalizeLayout(nextLayout) ?? DEFAULT_LAYOUT;
              setLayout(normalized);
              try {
                persistLayout(normalized);
              } catch {}
            }}
          >
            <Panel
              id="sidebar"
              defaultSize={`${layout.sidebar}%`}
              minSize="16%"
              maxSize="30%"
            >
              <div className="h-full overflow-hidden">
                {renderSidebar ? (
                  // resetLayout reads groupRef only when the reset control is clicked, never during render.
                  // eslint-disable-next-line react-hooks/refs
                  renderSidebar({ onResetLayout: resetLayout })
                ) : (
                  <Sidebar onResetLayout={resetLayout} />
                )}
              </div>
            </Panel>

            <ResizeHandle />

            <Panel id="main" defaultSize={`${layout.main}%`} minSize="40%">
              <main ref={attachChatHost} className="flex h-full min-w-0 flex-col overflow-hidden bg-background" />
            </Panel>

            <ResizeHandle />

            <Panel
              id="inspector"
              defaultSize={`${layout.inspector}%`}
              minSize="20%"
              maxSize="38%"
            >
              <div className="h-full overflow-hidden bg-paper">
                <RAGInspector
                  messages={messages}
                  status={status}
                  chatId={chatId}
                />
              </div>
            </Panel>
          </Group>
        </div>
      )}
      {chatHost && createPortal(children, chatHost)}
    </div>
  );
}
