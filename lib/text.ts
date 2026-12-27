/** The first `max` characters of a text. It never ends with half an emoji: the database refuses to store one, and so may the model. */
export const beginning = (text: string, max: number) => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");

/** A passage as one short line. */
export function preview(text: string, max = 360) {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= max ? line : `${beginning(line, max - 3).trim()}...`;
}
