import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { charsetOfStart, decodeText, guessedCharset } from "@/lib/files/text-encoding";

type Case = { name: string; bytes: string; text: string; charset?: string };
const cases: Case[] = JSON.parse(readFileSync(path.join(__dirname, "../intelligence/tests/ingestion/fixtures/encodings.json"), "utf8")).cases;
const bytesOf = (base64: string) => new Uint8Array(Buffer.from(base64, "base64"));

describe("decodeText", () => {
  it.each(cases.map((c) => [c.name, c] as const))("reads %s as the parser does", (_name, { bytes, text, charset }) => {
    expect(decodeText(bytesOf(bytes), charset ?? null)).toBe(text);
    // The start of the file may look like plain ASCII, so what the route says about UTF-8 is not the last word.
    expect(decodeText(bytesOf(bytes), charset ?? "utf-8")).toBe(text);
  });

  it("reads an empty file", () => expect(decodeText(new Uint8Array(), null)).toBe(""));

  it("reads a large file with stray bytes at once", () => {
    const line = Buffer.concat([Buffer.from("Café Zürich – all in.\n".repeat(8)), Buffer.from([0xa3, 0x34, 0x0a])]);
    const start = performance.now();
    expect(decodeText(new Uint8Array(Buffer.concat(Array(20_000).fill(line))), null)).toHaveLength(20_000 * (8 * 22 + 3));
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

describe("charsetOfStart", () => {
  it.each([
    ["ASCII", Buffer.from("plain"), "utf-8"],
    ["UTF-8", Buffer.from("Café"), "utf-8"],
    ["UTF-8 whose first part ends inside a character", Buffer.from("5 €").subarray(0, 4), "utf-8"],
    ["Windows-1252", Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x61, 0x75]), "windows-1252"],
    ["UTF-16", Buffer.from("\ufeffabc", "utf16le"), "utf-16le"],
    ["nothing", Buffer.alloc(0), "utf-8"],
  ])("recognises %s", (_name, bytes, charset) => {
    expect(charsetOfStart(new Uint8Array(bytes))).toBe(charset);
  });
});

describe("guessedCharset", () => {
  it.each([
    [["ENCODING_GUESSED:cp1251"], "cp1251"],
    [["CSV_ROWS_TRUNCATED:3", "ENCODING_GUESSED:shift_jis"], "shift-jis"],
    [["ENCODING_GUESSED:cp932"], "shift_jis"],
    [["ENCODING_GUESSED:cp949"], "euc-kr"],
    [["ENCODING_GUESSED:big5hkscs"], "big5"],
    [["ENCODING_GUESSED:mac_cyrillic"], "x-mac-cyrillic"],
    [["ENCODING_GUESSED:koi8_r"], "koi8-r"],
    [["ENCODING_GUESSED:cp437"], null], // no browser knows it
    [["CSV_ROWS_TRUNCATED:3"], null],
    [[], null],
    [null, null],
  ])("%s is %s", (warnings, charset) => {
    expect(guessedCharset(warnings)).toBe(charset);
  });
});
