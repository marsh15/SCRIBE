"use client";

import { ThreePaneLayout } from "@/components/three-pane-layout";
import { ChatProvider, useChatState } from "@/components/chat-context";
import type { ReactNode } from "react";
import { useParams } from "next/navigation";

function Panes({ children }: { children: ReactNode }) {
    const { messages, status } = useChatState();
    const params = useParams();
    const chatId = typeof params.id === "string" ? params.id : undefined;

    return (
        <ThreePaneLayout messages={messages} status={status} chatId={chatId}>
            {children}
        </ThreePaneLayout>
    );
}

export function ChatShell({ children }: { children: ReactNode }) {
    return (
        <ChatProvider>
            <Panes>{children}</Panes>
        </ChatProvider>
    );
}
