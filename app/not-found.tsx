import type { Metadata } from "next";
import Link from "next/link";
import { SitePage } from "@/components/site-chrome";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <SitePage>
      {/* A sheet whose flag has lost its colour, as everywhere in Scribe when a document is gone. */}
      <div data-flag={0} className="sheet relative mr-8 max-w-[40rem] px-6 pb-9 pt-8 [--flag-out:30px] sm:px-11 sm:pb-12 sm:pt-11">
        <span aria-hidden="true" className="flag top-[3.1rem] sm:top-[3.9rem]" />
        <h1 className="font-serif text-2xl sm:text-3xl">There is nothing here</h1>
        <p className="mt-3 max-w-[46ch] text-pretty text-base text-quiet">
          The address may be wrong, or the source or conversation it points to was deleted.
        </p>
        <div className="mt-7 flex flex-wrap gap-2 max-sm:flex-col max-sm:items-start">
          <Button asChild>
            <Link href="/chat">Ask a question</Link>
          </Button>
          <Button asChild variant="link" className="max-sm:px-0">
            <Link href="/upload">See your sources</Link>
          </Button>
        </div>
      </div>
    </SitePage>
  );
}
