import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ batch: vi.fn(), scoped: vi.fn(), findFirst: vi.fn(), notFound: vi.fn(() => { throw new Error("404"); }) }));
vi.mock("@/lib/workspace", () => ({ resolveWorkspace: async () => ({ userId: "user_1", workspaceId: "w-1" }) }));
vi.mock("@/lib/db-config", () => ({ db: { query: { chats: { findFirst: m.findFirst } } } }));
vi.mock("@/lib/scoped", () => ({ scoped: (id: string) => { m.scoped(id); return { batch: m.batch }; } }));
vi.mock("next/navigation", () => ({ notFound: m.notFound }));
vi.mock("@/app/chat/[id]/conversation", () => ({ Conversation: () => null }));

import { PgDialect } from "drizzle-orm/pg-core";
import ConversationPage, { generateMetadata } from "@/app/chat/[id]/page";

const props = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  m.batch.mockReset();
  m.scoped.mockClear();
  m.findFirst.mockReset();
  m.notFound.mockClear();
});

it("names the page after the question, looked up in the caller's own workspace", async () => {
  m.batch.mockResolvedValue([{ title: "What is the notice period?" }]);
  expect(await generateMetadata(props("chat-1"))).toEqual({ title: "What is the notice period?" });
  expect(m.scoped).toHaveBeenCalledWith("w-1");
  const { params } = new PgDialect().sqlToQuery(m.findFirst.mock.calls[0][0].where);
  expect(params).toEqual(["chat-1", "user_1", "w-1"]);
  expect(await ConversationPage(props("chat-1"))).toBeTruthy();
});

it("is a 404 for a chat that was deleted or belongs to someone else, not an empty chat to type into", async () => {
  m.batch.mockResolvedValue([undefined]);
  await expect(generateMetadata(props("gone"))).rejects.toThrow("404"); // so the 404 page is the only one with a title
  await expect(ConversationPage(props("gone"))).rejects.toThrow("404");
});

it("still opens a chat that has no title yet", async () => {
  m.batch.mockResolvedValue([{ title: "" }]);
  expect(await generateMetadata(props("new"))).toEqual({ title: "Untitled question" });
  expect(await ConversationPage(props("new"))).toBeTruthy();
  expect(m.notFound).not.toHaveBeenCalled();
});
