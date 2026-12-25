// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  getFiles: vi.fn(),
  deleteFile: vi.fn(),
  getChats: vi.fn(),
  deleteChat: vi.fn(),
}));

vi.mock("@/app/files/actions", () => ({ getFiles: m.getFiles, deleteFile: m.deleteFile }));
vi.mock("@/app/chat/actions", () => ({ getChats: m.getChats, deleteChat: m.deleteChat }));
vi.mock("@/app/eval/actions", () => ({ getEvalAccess: async () => false }));
vi.mock("@/components/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("next/navigation", () => ({ usePathname: () => "/upload", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@clerk/nextjs", () => ({
  SignInButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SignOutButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SignedIn: () => null,
  SignedOut: () => null,
  UserButton: () => null,
  useUser: () => ({ user: null }),
}));

import { Sidebar } from "@/components/sidebar";
import { SourcesProvider } from "@/components/sources-provider";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const file = (id: number, name: string, status = "ready") => ({ id, name, type: "application/pdf", status, busy: status !== "ready", overdue: false });
const loaded = (...files: ReturnType<typeof file>[]) => ({ ok: true as const, data: files });
const text = () => host.textContent ?? "";
const flush = () => act(async () => { await Promise.resolve(); });

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  m.getChats.mockResolvedValue({ ok: true, data: [] });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const render = async () => {
  await act(async () => root.render(<SourcesProvider><Sidebar /></SourcesProvider>));
  await flush();
};
const confirmDelete = async (label: string) => {
  const btn = host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
  await act(async () => btn.click()); // arm
  await act(async () => (host.querySelector(`button[aria-label="Confirm: ${label}"]`) as HTMLButtonElement).click());
  await flush();
};

it("restores the source and says so when a delete fails, even if the refresh fails too", async () => {
  m.getFiles.mockResolvedValueOnce(loaded(file(1, "contract.pdf"))).mockResolvedValue({ ok: false, error: "Could not load your sources." });
  m.deleteFile.mockResolvedValue({ success: false, error: "Source not found" });
  await render();
  expect(text()).toContain("contract.pdf");

  await confirmDelete("Delete source contract.pdf");

  expect(m.deleteFile).toHaveBeenCalledWith(1);
  expect(text()).toContain("contract.pdf");
  expect(text()).toContain("Could not delete contract.pdf");
});

it("reports a partial failure of 'Delete all' and restores the rows that were not deleted", async () => {
  m.getFiles
    .mockResolvedValueOnce(loaded(file(1, "a.pdf"), file(2, "b.pdf")))
    .mockResolvedValue({ ok: false, error: "Could not load your sources." });
  m.deleteFile.mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false, error: "no" });
  await render();

  await act(async () => ([...host.querySelectorAll("button")].find((b) => b.textContent === "Remove all") as HTMLButtonElement).click());
  await act(async () => ([...host.querySelectorAll("button")].find((b) => b.textContent === "Delete all 2") as HTMLButtonElement).click());
  await flush();

  expect(text()).toContain("Deleted 1 of 2 sources");
  expect(text()).toContain("b.pdf");
  expect(text()).not.toContain("a.pdf");
});

it("shows a retryable error rather than 'No sources yet' when the first load fails", async () => {
  m.getFiles.mockResolvedValueOnce({ ok: false, error: "Could not load your sources." });
  await render();
  expect(text()).toContain("Could not load your sources.");
  expect(text()).not.toContain("No sources yet");

  m.getFiles.mockResolvedValueOnce(loaded(file(1, "contract.pdf")));
  await act(async () => ([...host.querySelectorAll("button")].find((b) => b.textContent === "Try again") as HTMLButtonElement).click());
  await flush();
  expect(text()).toContain("contract.pdf");
  expect(text()).not.toContain("Could not load your sources.");
});

it("drops a slow poll response that arrives after a newer one", async () => {
  vi.useFakeTimers();
  let resolveSlow!: (value: ReturnType<typeof loaded>) => void;
  m.getFiles
    .mockResolvedValueOnce(loaded(file(1, "contract.pdf", "processing")))
    .mockReturnValueOnce(new Promise((r) => (resolveSlow = r)))
    .mockResolvedValueOnce(loaded(file(1, "contract.pdf", "ready")));
  await render();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); }); // the poll hangs
  await act(async () => void window.dispatchEvent(new Event("focus"))); // a newer refresh answers first: ready
  await flush();
  expect(text()).toContain("Ready");

  await act(async () => resolveSlow(loaded(file(1, "contract.pdf", "processing"))));
  await flush();
  expect(text()).toContain("Ready");
  expect(text()).not.toContain("Indexing");
});

it("keeps the last good conversations when a refresh of them fails", async () => {
  m.getFiles.mockResolvedValue(loaded());
  m.getChats
    .mockResolvedValueOnce({ ok: true, data: [{ id: "c1", title: "Refund policy" }] })
    .mockResolvedValue({ ok: false, error: "Could not load your conversations." });
  await render();
  expect(text()).toContain("Refund policy");

  await act(async () => void window.dispatchEvent(new Event("focus")));
  await flush();

  expect(text()).toContain("Refund policy");
  expect(text()).toContain("Could not load your conversations.");
});

it("restores the conversation and says so when its delete fails", async () => {
  m.getFiles.mockResolvedValue(loaded());
  m.getChats
    .mockResolvedValueOnce({ ok: true, data: [{ id: "c1", title: "Refund policy" }] })
    .mockResolvedValue({ ok: false, error: "Could not load your conversations." });
  m.deleteChat.mockRejectedValue(new Error("network"));
  await render();

  await confirmDelete(host.querySelector('button[aria-label*="Refund policy"]')!.getAttribute("aria-label")!);

  expect(text()).toContain("Could not delete");
  expect(host.querySelector('a[href="/chat/c1"]')).not.toBeNull();
});
