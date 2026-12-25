"use client";

import Link from "next/link";
import { useEffect } from "react";
import { ScribeMark } from "@/components/scribe-mark";

/** Any page that fails while rendering ends up here instead of on the framework's blank error screen. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="grid min-h-screen place-items-center bg-background px-5 text-foreground">
      <div className="max-w-md">
        <ScribeMark className="size-8" />
        <h1 className="mt-6 text-2xl font-semibold tracking-tight">This page did not load</h1>
        <p className="mt-3 text-muted-foreground">
          Something failed on our side. Your sources and conversations are not affected.
        </p>
        {error.digest && <p className="mt-3 font-mono text-xs text-muted-foreground">Reference {error.digest}</p>}
        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={reset}
            className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Try again
          </button>
          <Link href="/" className="inline-flex min-h-11 items-center rounded-md border border-rule px-4 text-sm font-semibold hover:bg-muted">
            Go to the start page
          </Link>
        </div>
      </div>
    </main>
  );
}
