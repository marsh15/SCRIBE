import Link from "next/link";
import { ScribeMark } from "@/components/scribe-mark";

/** The docket-navy panel beside sign-in and sign-up: what you are signing in to. Desktop only. */
export function AuthAside() {
  return (
    <aside className="rail-surface hidden flex-col justify-between bg-rail p-10 text-rail-foreground lg:flex">
      <Link href="/" className="flex min-h-11 w-fit items-center gap-2.5 text-[17px] font-semibold tracking-[-0.015em]">
        <ScribeMark className="size-7" />
        Scribe
      </Link>
      <div className="max-w-[26rem]">
        <p className="text-[clamp(1.75rem,2.6vw,2.4rem)] font-semibold leading-[1.1] tracking-[-0.03em]">
          Every answer, on the record.
        </p>
        <p className="mt-5 text-[15px] leading-7 text-rail-muted">
          A confirmed incident goes to the Security Lead within 24 hours of discovery
          <span className="exhibit-tag cursor-default">E1</span>
        </p>
        <p className="mt-1 font-mono text-[11px] text-rail-muted">E1 · Security policy.pdf · p. 8 (example)</p>
      </div>
      <p className="text-sm text-rail-muted">Your sources stay private to your workspace.</p>
    </aside>
  );
}
