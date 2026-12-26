"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { SignInButton, SignOutButton, SignedIn, SignedOut, UserButton, useUser } from "@clerk/nextjs";
import { getChats } from "@/app/chat/actions";
import { getEvalAccess } from "@/app/eval/actions";
import { ThemeToggle } from "@/components/theme-toggle";
import { SidebarView, type SidebarChat } from "@/components/sidebar-view";
import { useSources } from "@/components/sources-context";
import { CHAT_CREATED_EVENT, type SidebarChatSummary } from "@/lib/chat-events";
import { deleteRequest, deletionsDone } from "@/lib/delete-request";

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
  const { files, loaded: filesLoaded, error: filesError, removing, refresh: refreshFiles, remove } = useSources();
  const [chats, setChats] = useState<SidebarChat[]>([]);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  // A failed refresh keeps the last good conversations and says so.
  const [chatsError, setChatsError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Only the newest fetch may write state, so a slow older answer cannot undo a newer result.
  const chatsRequest = useRef(0);
  const [removingChats, setRemovingChats] = useState<ReadonlySet<string>>(new Set());
  const [canViewEval, setCanViewEval] = useState(false);
  const [changedFileIds, setChangedFileIds] = useState<ReadonlySet<number>>(new Set());
  const lastStatuses = useRef<Map<number, string> | null>(null);
  const pathname = usePathname();
  const router = useRouter();

  const activeChatId = pathname.startsWith("/chat/") ? pathname.replace("/chat/", "") : null;

  /** Returns the conversations, or null when they could not be loaded. */
  const refreshChats = useCallback(async () => {
    const mine = ++chatsRequest.current;
    await deletionsDone();
    const result = await getChats().catch(() => ({ ok: false as const, error: "Could not load your conversations." }));
    if (mine === chatsRequest.current) {
      if (result.ok) setChats(result.data);
      setChatsError(result.ok ? null : result.error);
      setChatsLoaded(true);
    }
    return result.ok ? result.data : null;
  }, []);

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
    const onFocus = () => void refreshChats();
    const onChatCreated = (event: Event) => {
      const { detail } = event as CustomEvent<SidebarChatSummary>;
      if (!detail?.id) return;
      setChats((current) => [detail, ...current.filter((chat) => chat.id !== detail.id)]);
    };
    onFocus();
    window.addEventListener("focus", onFocus);
    window.addEventListener(CHAT_CREATED_EVENT, onChatCreated);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(CHAT_CREATED_EVENT, onChatCreated);
      chatsRequest.current += 1;
    };
  }, [refreshChats]);

  // A source whose state changed after the first load keeps an "updated" marker until the user visits it.
  useEffect(() => {
    if (!filesLoaded) return;
    const previous = lastStatuses.current;
    const changed = files.filter((f) => previous?.has(f.id) && previous.get(f.id) !== f.status).map((f) => f.id);
    lastStatuses.current = new Map(files.map((f) => [f.id, f.status]));
    if (changed.length) setChangedFileIds((current) => new Set([...current, ...changed]));
  }, [files, filesLoaded]);

  async function handleDeleteFiles(ids: number[]) {
    const names = new Map(files.map((file) => [file.id, file.name]));
    setNotice(null);
    const refused = await remove(ids);
    if (refused.length === 0) return;
    setNotice(
      ids.length === 1
        ? `Could not delete ${names.get(ids[0]) ?? "that source"}. It is still in your sources.`
        : `Deleted ${ids.length - refused.length} of ${ids.length} sources. ${refused.length} could not be deleted and ${refused.length === 1 ? "is" : "are"} still listed.`,
    );
  }

  async function handleDeleteChat(id: string) {
    setNotice(null);
    setRemovingChats((current) => new Set([...current, id]));
    const deleted = await deleteRequest(`/api/chats/${id}`);
    if (deleted) {
      setChats((current) => current.filter((chat) => chat.id !== id));
      if (window.location.pathname === `/chat/${id}`) router.push("/chat");
      router.refresh(); // the browser's Back button would otherwise still show the deleted conversation
    }
    setRemovingChats((current) => new Set([...current].filter((other) => other !== id)));
    const listed = await refreshChats();
    // Refused and not listed: it was deleted in another window.
    if (!deleted && (listed?.some((chat) => chat.id === id) ?? true)) {
      setNotice("Could not delete that conversation. It is still in your list.");
    }
  }

  return (
    <SidebarView
      files={files}
      chats={chats}
      activeChatId={activeChatId}
      loaded={filesLoaded && chatsLoaded}
      loadError={filesError ?? chatsError}
      onRetryLoad={() => {
        void refreshFiles();
        void refreshChats();
      }}
      notice={notice}
      onDismissNotice={() => setNotice(null)}
      removingFiles={removing}
      removingChats={removingChats}
      changedFileIds={changedFileIds}
      onSeenFile={(id) =>
        setChangedFileIds((current) => {
          if (!current.has(id)) return current;
          const next = new Set(current);
          next.delete(id);
          return next;
        })
      }
      onDeleteFiles={(ids) => void handleDeleteFiles(ids)}
      onDeleteChat={(id) => void handleDeleteChat(id)}
      canViewEval={canViewEval}
      headerActions={<ThemeToggle tone="rail" />}
      account={<Account />}
      onResetLayout={onResetLayout}
    />
  );
}
