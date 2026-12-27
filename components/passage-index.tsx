import { CitationLink } from "@/components/evidence-viewer";
import { useFlag } from "@/components/source-flag";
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
 * search reads whole sections, so an answer can have had 80 passages in front of it. Only a tag that the answer cites has the
 * colour of its document, and no passage is loaded before its tag is opened.
 */
export function PassageIndex({ label, passages, cited }: { label: string; passages: CitationEvidence[]; cited?: ReadonlySet<string> }) {
  const flagOf = useFlag();
  return (
    <ul aria-label={label} className="space-y-4 pb-3 pt-1">
      {group(passages, ({ sourceId, sourceName }) => String(sourceId ?? sourceName)).map(([source, inFile]) => (
        <li key={source} data-flag={flagOf(inFile[0].sourceId)}>
          <p className="font-medium [overflow-wrap:anywhere]">{inFile[0].sourceName}</p>
          <ul>
            {group(inFile, placeOf).map(([place, there]) => (
              <li key={place} className="flex flex-wrap items-baseline gap-x-2 gap-y-3 py-1.5">
                {place && <span className="mr-1 min-w-0 text-xs opacity-80 [overflow-wrap:anywhere]">{place}</span>}
                {there.map(({ itemId, label, sourceName, page, pageEnd }) => (
                  <CitationLink key={label} itemId={itemId} label={label} sourceName={sourceName} page={page} pageEnd={pageEnd} plain={!cited?.has(label)} />
                ))}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
