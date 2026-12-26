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
    <main className="mx-auto min-h-dvh w-full max-w-[42rem] px-[18px] pt-6 sm:px-8">
      <ScribeName className="text-xl" />
      <h1 className="mt-[16vh] font-serif text-3xl">This page did not load</h1>
      <p className="mt-3 max-w-[50ch] text-pretty text-base text-desk-quiet">
        Something failed on our side. Your sources and conversations are not affected.
      </p>
      {error.digest && <p className="mt-2 text-desk-quiet">Reference {error.digest}</p>}
      <div className="mt-7 flex flex-wrap gap-2">
        <Button type="button" onClick={reset}>
          Try again
        </Button>
        <Button asChild variant="link">
          <Link href="/">Go to the start page</Link>
        </Button>
      </div>
    </main>
  );
}
