import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getChatTitle } from "@/lib/chat/chat-title";
import { Conversation } from "./conversation";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await getChatTitle((await params).id)) ?? "Conversation not found" };
}

/** A conversation that was deleted, or that belongs to someone else, is a 404 and not an empty chat to type into. */
export default async function ConversationPage({ params }: Props) {
  const { id } = await params;
  if ((await getChatTitle(id)) === null) notFound();
  return <Conversation chatId={id} />;
}
