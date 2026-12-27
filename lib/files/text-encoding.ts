/**
 * How the bytes of a text file become text. These are the rules of intelligence/src/scribe_ingest/text.py: a passage is found
 * in the original only when the viewer reads the file as the parser did. Both are tested with the same files (encodings.json).
 */

type Encoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";

/** Every other byte of UTF-16 text in a Latin alphabet is zero. */
function utf16WithoutMark(bytes: Uint8Array): Encoding | null {
  const pairs = Math.floor(Math.min(bytes.length, 4096) / 2);
  if (pairs < 4) return null;
  let first = 0;
  let second = 0;
  for (let i = 0; i < pairs * 2; i += 2) {
    if (bytes[i] === 0) first += 1;
    if (bytes[i + 1] === 0) second += 1;
  }
  if (Math.max(first, second) * 5 < pairs * 2 || Math.min(first, second) * 20 > pairs) return null;
  return first > second ? "utf-16be" : "utf-16le";
}

/** How many bytes the UTF-8 character at `at` has, or 0 when there is none. */
function utf8Length(bytes: Uint8Array, at: number): number {
  const lead = bytes[at];
  if (lead < 0x80) return 1;
  const length = lead >= 0xc2 && lead <= 0xdf ? 2 : lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 0;
  // The second byte also rules out longer forms than needed, surrogates, and what lies beyond the last character.
  const lowest = lead === 0xe0 ? 0xa0 : lead === 0xf0 ? 0x90 : 0x80;
  const highest = lead === 0xed ? 0x9f : lead === 0xf4 ? 0x8f : 0xbf;
  if (length === 0 || !(bytes[at + 1] >= lowest && bytes[at + 1] <= highest)) return 0;
  for (let i = 2; i < length; i += 1) if ((bytes[at + i] & 0xc0) !== 0x80) return 0; // also past the end: undefined & 0xc0 is 0
  return length;
}

/** `stray`: the bytes that are not UTF-8 although most characters beyond ASCII are. They are Windows-1252. */
function recognise(bytes: Uint8Array): { encoding: Encoding; stray: number[] } {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { encoding: "utf-16le", stray: [] };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { encoding: "utf-16be", stray: [] };
  const unmarked = utf16WithoutMark(bytes);
  if (unmarked) return { encoding: unmarked, stray: [] };
  const stray: number[] = [];
  let characters = 0;
  for (let at = 0; at < bytes.length; ) {
    const length = utf8Length(bytes, at);
    if (length === 0) stray.push(at);
    else if (length > 1) characters += 1;
    at += length || 1;
  }
  return stray.length > 0 && characters <= stray.length ? { encoding: "windows-1252", stray: [] } : { encoding: "utf-8", stray };
}

/** The charset of a text file, judged by its first bytes: all of it may be too much to keep in memory. */
export function charsetOfStart(start: Uint8Array): string {
  // The last character may be cut off. What is left without it says as much.
  let end = start.length;
  while (end > Math.max(0, start.length - 4) && start[end - 1] >= 0x80 && start[end - 1] < 0xc0) end -= 1;
  if (end > 0 && start[end - 1] >= 0xc0) end -= 1;
  return recognise(start.subarray(0, end)).encoding;
}

/** `charset`: what the route said. It matters for the alphabets that only the parser recognises. */
export function decodeText(bytes: Uint8Array, charset: string | null): string {
  const { encoding, stray } = recognise(bytes);
  if (encoding === "windows-1252") return new TextDecoder(charset && charset !== "utf-8" ? charset : encoding).decode(bytes);
  const decoder = new TextDecoder(encoding);
  if (stray.length === 0) return decoder.decode(bytes);
  const older = new TextDecoder("windows-1252");
  const parts: string[] = [];
  let from = 0;
  for (const at of stray) {
    parts.push(decoder.decode(bytes.subarray(from, at)), older.decode(bytes.subarray(at, at + 1)));
    from = at + 1;
  }
  parts.push(decoder.decode(bytes.subarray(from)));
  return parts.join("");
}

/** Encodings that Python and browsers call by different names. */
const BROWSER_NAMES: Record<string, string> = {
  big5hkscs: "big5",
  cp874: "windows-874",
  cp932: "shift_jis",
  cp949: "euc-kr",
  cp950: "big5",
  iso2022_jp: "iso-2022-jp",
  latin_1: "latin1",
  mac_cyrillic: "x-mac-cyrillic",
  mac_roman: "macintosh",
};

/** The encoding that the parser recognised by the letters ("ENCODING_GUESSED:cp1251"), as browsers call it. */
export function guessedCharset(warnings: readonly string[] | null | undefined): string | null {
  const guess = warnings?.find((warning) => warning.startsWith("ENCODING_GUESSED:"))?.split(":")[1];
  if (!guess) return null;
  const name = BROWSER_NAMES[guess] ?? guess.replaceAll("_", "-");
  try {
    new TextDecoder(name);
    return name;
  } catch {
    return null;
  }
}
