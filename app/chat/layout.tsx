import type { Metadata } from "next";
import { ChatShell } from "@/components/workspace/chat-shell";

// A nested layout replaces the root template for the pages below it, so it is repeated here for the conversation titles.
export const metadata: Metadata = { title: { default: "New question", template: "%s | Scribe" } };

export default function ChatLayout({ children }: { children: React.ReactNode }) {
    return <ChatShell>{children}</ChatShell>;
}
