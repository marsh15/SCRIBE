/** The flags of a pack. `--flag-1` to `--flag-8` in globals.css are their colours. */
export const FLAGS = 8;

/**
 * The flag (1 to 8) of every source. A source prefers the flag of its id and takes the next free one when an older source has it
 * already. So up to eight sources never share a colour, and a new source never changes the colour of another. Deleting one can: a newer source
 * that had to step aside then gets the flag it prefers.
 */
export function sourceColours(ids: Iterable<number>): Map<number, number> {
  const flags = new Map<number, number>();
  let taken = new Set<number>();
  for (const id of [...new Set(ids)].sort((a, b) => a - b)) {
    if (taken.size === FLAGS) taken = new Set(); // the pack is used up: begin the next one
    let flag = id % FLAGS;
    while (taken.has(flag)) flag = (flag + 1) % FLAGS;
    taken.add(flag);
    flags.set(id, flag + 1);
  }
  return flags;
}
