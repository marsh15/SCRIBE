"use client";

import Link from "next/link";
import { useEffect } from "react";
import { ScribeName } from "@/components/scribe-mark";
import { Button } from "@/components/ui/button";

/** Any page that fails while rendering ends up here instead of on the framework's blank error screen. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto min-h-dvh w-full max-w-[77.5rem] px-[18px] pt-5 sm:px-8 sm:pt-6">
      <ScribeName className="text-xl" />
      {/* The sheet of the page that is not found, with the flag that has lost its colour. */}
      <div data-flag={0} className="sheet relative mr-8 mt-12 max-w-[40rem] px-6 pb-9 pt-8 [--flag-out:30px] sm:mt-20 sm:px-11 sm:pb-12 sm:pt-11">
        <span aria-hidden="true" className="flag top-[3.1rem] sm:top-[3.9rem]" />
        <h1 className="font-serif text-2xl sm:text-3xl">This page did not load</h1>
        <p className="mt-3 max-w-[46ch] text-pretty text-base text-quiet">
          Something failed on our side. Your sources and conversations are not affected.
        </p>
        {error.digest && <p className="mt-2 text-quiet">Reference {error.digest}</p>}
        <div className="mt-7 flex flex-wrap gap-2 max-sm:flex-col max-sm:items-start">
          <Button type="button" onClick={reset}>
            Try again
          </Button>
          <Button asChild variant="link" className="max-sm:px-0">
            <Link href="/">Go to the start page</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
