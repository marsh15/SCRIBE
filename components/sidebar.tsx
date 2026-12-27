"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { SignInButton, SignOutButton, SignedIn, SignedOut, UserButton, useUser } from "@clerk/nextjs";
import { getFiles, deleteFile } from "@/app/files/actions";
import { getChats, deleteChat } from "@/app/chat/actions";
import { getEvalAccess } from "@/app/eval/actions";
import { ThemeToggle } from "@/components/theme-toggle";
import { SidebarView, type SidebarChat, type SidebarFile } from "@/components/sidebar-view";
import { CHAT_CREATED_EVENT, type SidebarChatSummary, SIDEBAR_REFRESH_EVENT } from "@/lib/chat-events";

function Account() {
  const { user } = useUser();
  return (
    <>
      <SignedIn>
        <div className="flex items-center gap-2.5">
          <UserButton appearance={{ elements: { avatarBox: "size-8" } }} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] leading-5 text-rail-foreground">
              {user?.fullName || user?.primaryEmailAddress?.emailAddress || "Account"}
            </p>
            {user?.fullName && (
              <p className="truncate text-[11px] leading-4 text-rail-muted">{user.primaryEmailAddress?.emailAddress}</p>
            )}
          </div>
          <SignOutButton redirectUrl="/">
            <button
              type="button"
              aria-label="Sign out"
              title="Sign out"
              className="grid size-9 place-items-center rounded-sm text-rail-muted transition-colors hover:bg-rail-raised hover:text-rail-foreground"
            >
              <LogOut className="size-4" aria-hidden="true" />
            </button>
          </SignOutButton>
        </div>
      </SignedIn>
      <SignedOut>
        <SignInButton>
          <button
            type="button"
            className="flex h-10 w-full items-center justify-center rounded-md border border-rail-rule text-sm font-medium text-rail-foreground hover:bg-rail-raised"
          >
            Sign in
          </button>
        </SignInButton>
      </SignedOut>
    </>
  );
}

export function Sidebar({ onResetLayout }: { onResetLayout?: () => void } = {}) {
  const [files, setFiles] = useState<SidebarFile[]>([]);
  const [chats, setChats] = useState<SidebarChat[]>([]);
  const [loaded, setLoaded] = useState(false);
  // A failed refresh keeps the last good rows and says so, instead of looking like "No sources yet".
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Request generation: only the newest fetch may write state, so a slow older poll cannot undo a newer result.
  const fetchGeneration = useRef(0);
  const [deletingChatId, setDeletingChatId] = useState<string | null>(null);
  const [deletingFileId, setDeletingFileId] = useState<number | null>(null);
  const [canViewEval, setCanViewEval] = useState(false);
  const [changedFileIds, setChangedFileIds] = useState<ReadonlySet<number>>(new Set());
  const lastStatuses = useRef<Map<number, string> | null>(null);
  const pathname = usePathname();
  const router = useRouter();

  const activeChatId = pathname.startsWith("/chat/") ? pathname.replace("/chat/", "") : null;

  const fetchData = useCallback(async () => {
    const generation = ++fetchGeneration.current;
    try {
      const [filesResult, chatsResult] = await Promise.all([getFiles(), getChats()]);
      if (generation !== fetchGeneration.current) return;
      if (chatsResult.ok) setChats(chatsResult.data as SidebarChat[]);
      setLoadError(!filesResult.ok ? filesResult.error : !chatsResult.ok ? chatsResult.error : null);
      if (!filesResult.ok) return;
      const nextFiles = filesResult.data as SidebarFile[];
      // A source whose state changed after the first load keeps an "updated" marker until the user visits it.
      const previous = lastStatuses.current;
      if (previous) {
        const changed = nextFiles.filter((f) => previous.has(f.id) && previous.get(f.id) !== (f.status ?? "ready"));
        if (changed.length) {
          setChangedFileIds((current) => new Set([...current, ...changed.map((f) => f.id)]));
        }
      }
      lastStatuses.current = new Map(nextFiles.map((f) => [f.id, f.status ?? "ready"]));
      setFiles(nextFiles);
    } catch (err) {
      console.error("Failed to fetch sidebar data:", err);
      if (generation === fetchGeneration.current) setLoadError("Could not load your sources.");
    } finally {
      if (generation === fetchGeneration.current) setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  // The Eval link exists only for users who may open /eval (owner or member of the eval workspace).
  useEffect(() => {
    let cancelled = false;
    getEvalAccess()
      .then((ok) => {
        if (!cancelled) setCanViewEval(ok);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handleRefresh = () => void fetchData();
    const handleChatCreated = (event: Event) => {
      const { detail } = event as CustomEvent<SidebarChatSummary>;
      if (!detail?.id) return;
      setChats((current) => [detail, ...current.filter((chat) => chat.id !== detail.id)]);
    };

    window.addEventListener(SIDEBAR_REFRESH_EVENT, handleRefresh);
    window.addEventListener(CHAT_CREATED_EVENT, handleChatCreated as EventListener);
    window.addEventListener("focus", handleRefresh);
    return () => {
      window.removeEventListener(SIDEBAR_REFRESH_EVENT, handleRefresh);
      window.removeEventListener(CHAT_CREATED_EVENT, handleChatCreated as EventListener);
      window.removeEventListener("focus", handleRefresh);
    };
  }, [fetchData]);

  // While anything is still indexing, poll quietly so status stamps stay true.
  const busy = files.some((f) => ["uploading", "queued", "processing", "retrying"].includes(f.status ?? "ready"));
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => void fetchData(), 5000);
    return () => clearInterval(id);
  }, [busy, fetchData]);

  /** Puts rows whose delete failed back, even if the follow-up refresh fails too. */
  function restoreFiles(snapshot: SidebarFile[], failedIds: ReadonlySet<number>) {
    setFiles((current) => {
      const byId = new Map(current.map((file) => [file.id, file]));
      return snapshot.filter((file) => failedIds.has(file.id) || byId.has(file.id)).map((file) => byId.get(file.id) ?? file);
    });
  }

  async function removeFile(id: number) {
    try {
      return (await deleteFile(id)).success;
    } catch {
      return false;
    }
  }

  async function handleDeleteFile(id: number) {
    const snapshot = files;
    setDeletingFileId(id);
    setNotice(null);
    setFiles((current) => current.filter((file) => file.id !== id));
    const deleted = await removeFile(id);
    if (!deleted) {
      restoreFiles(snapshot, new Set([id]));
      setNotice(`Could not delete ${snapshot.find((file) => file.id === id)?.name ?? "that source"}. It is still in your sources.`);
    }
    await fetchData();
    setDeletingFileId(null);
  }

  async function handleDeleteAllFiles() {
    const snapshot = files;
    setNotice(null);
    setFiles([]);
    const failedIds = new Set<number>();
    for (const file of snapshot) {
      if (!(await removeFile(file.id))) failedIds.add(file.id);
    }
    if (failedIds.size > 0) {
      restoreFiles(snapshot, failedIds);
      setNotice(
        `Deleted ${snapshot.length - failedIds.size} of ${snapshot.length} sources. ${failedIds.size} could not be deleted and ${failedIds.size === 1 ? "is" : "are"} still listed.`,
      );
    }
    await fetchData();
  }

  async function handleDeleteChat(id: string) {
    const snapshot = chats;
    setDeletingChatId(id);
    setNotice(null);
    setChats((current) => current.filter((chat) => chat.id !== id));
    const deleted = await deleteChat(id).catch(() => false);
    if (!deleted) {
      setChats((current) => snapshot.filter((chat) => chat.id === id || current.some((c) => c.id === chat.id)));
      setNotice("Could not delete that conversation. It is still in your list.");
    } else if (activeChatId === id) {
      router.push("/chat");
    }
    await fetchData();
    setDeletingChatId(null);
  }

  return (
    <SidebarView
      files={files}
      chats={chats}
      activeChatId={activeChatId}
      loaded={loaded}
      loadError={loadError}
      onRetryLoad={() => void fetchData()}
      notice={notice}
      onDismissNotice={() => setNotice(null)}
      deletingFileId={deletingFileId}
      deletingChatId={deletingChatId}
      changedFileIds={changedFileIds}
      onSeenFile={(id) =>
        setChangedFileIds((current) => {
          if (!current.has(id)) return current;
          const next = new Set(current);
          next.delete(id);
          return next;
        })
      }
      onDeleteFile={(id) => void handleDeleteFile(id)}
      onDeleteChat={(id) => void handleDeleteChat(id)}
      onDeleteAllFiles={() => void handleDeleteAllFiles()}
      canViewEval={canViewEval}
      headerActions={<ThemeToggle tone="rail" />}
      account={<Account />}
      onResetLayout={onResetLayout}
    />
  );
}
