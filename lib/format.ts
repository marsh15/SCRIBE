/** "840 B", "12.4 KB", "3.1 MB". */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** "Dec 26, 3:04 PM", and with the year for anything that is kept for longer. */
export function dayAndTime(value: string | Date, year = false): string {
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(year && { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

/** `count(2, "file")` is "2 files". */
export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** A question is kept as a title of 50 characters, which often ends inside a word. Shown, it ends after the last whole word. */
export function shortQuestion(title: string): string {
  const stored = title || "Untitled question";
  if (stored.length < 50 || /[.?!]$/.test(stored)) return stored;
  const end = stored.lastIndexOf(" ");
  return `${(end > 20 ? stored.slice(0, end) : stored).replace(/[\s,;:–-]+$/, "")}…`;
}
