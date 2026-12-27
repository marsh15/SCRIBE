import Link from "next/link";
import { AuthForm } from "@/components/auth-form";
import { ScribeName } from "@/components/scribe-mark";
import { ThemeToggle } from "@/components/theme-toggle";

/** Sign-in and sign-up. The form lies on Scribe's own mark: a white page with two flags on its edge. */
export function AuthPage({ mode }: { mode: "sign-in" | "sign-up" }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-16 items-center justify-between px-[18px] sm:h-20 sm:px-8">
        <Link href="/" className="flex min-h-11 items-center rounded-sm" aria-label="Scribe home">
          <ScribeName className="text-xl" />
        </Link>
        <ThemeToggle className="-mr-3" />
      </header>
      <main className="flex flex-1 flex-col items-center px-3 pb-[14vh] pt-6 sm:justify-center">
        {/* Clerk's form knows one set of colours, so its page is white in both themes, like the page of a document. */}
        <div className="original auth-page relative flex min-h-80 w-full max-w-[26rem] items-center justify-center py-3">
          <AuthForm mode={mode} />
        </div>
        <p className="mt-5 text-center text-desk-quiet">Your sources stay private to your workspace.</p>
      </main>
    </div>
  );
}
