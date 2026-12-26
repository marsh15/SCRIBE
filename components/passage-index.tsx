import { CitationLink } from "@/components/evidence-viewer";
import type { CitationEvidence } from "@/lib/evidence/citations";
import { hasPages, pageLabel } from "@/lib/evidence/open-plan";

function group(passages: CitationEvidence[], by: (passage: CitationEvidence) => string): [string, CitationEvidence[]][] {
  const groups = new Map<string, CitationEvidence[]>();
  for (const passage of passages) groups.set(by(passage), [...(groups.get(by(passage)) ?? []), passage]);
  return [...groups];
}

/** The pages a passage is on, or its section when the file has no pages. Empty when it has neither, like a CSV file. */
const placeOf = ({ sourceName, page, pageEnd, headingPath }: CitationEvidence) =>
  (hasPages(sourceName) ? pageLabel(page, true, pageEnd) : headingPath?.at(-1)) ?? "";

/**
 * Passages like the index of a book: each file once, and under it its pages or sections with a tag for each passage there. A
 * search reads whole sections, so an answer can have had 80 passages in front of it. Only a tag that the answer cites is
 * yellow, and no passage is loaded before its tag is opened.
 */
export function PassageIndex({ label, passages, cited }: { label: string; passages: CitationEvidence[]; cited?: ReadonlySet<string> }) {
  return (
    <ul aria-label={label} className="space-y-5 pb-4 pt-2 text-[13px] leading-5">
      {group(passages, (passage) => passage.sourceName).map(([file, inFile]) => (
        <li key={file}>
          <p className="break-words pb-1.5 font-medium">{file}</p>
          <ul>
            {group(inFile, placeOf).map(([place, there]) => (
              <li key={place} className="flex flex-wrap items-baseline gap-x-2.5 gap-y-2 border-t border-border py-2">
                {place && <span className="min-w-0 break-words text-muted-foreground">{place}</span>}
                {there.map(({ itemId, label, page, pageEnd }) => (
                  <CitationLink
                    key={label}
                    itemId={itemId}
                    label={label}
                    sourceName={file}
                    page={page}
                    pageEnd={pageEnd}
                    className={cited?.has(label) ? "exhibit-tag" : "exhibit-tag exhibit-tag-quiet"}
                  />
                ))}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
