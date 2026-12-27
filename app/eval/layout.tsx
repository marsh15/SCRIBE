import Link from "next/link";
import { notFound } from "next/navigation";
import { SIDE_LINK, SidePage } from "@/components/workspace/side-page";
import { getUserId } from "@/lib/auth";
import { canViewEval } from "@/lib/eval/queries";

/**
 * Access gate for every /eval page: anyone who is not the owner or a member of the eval workspace (or who is signed out)
 * gets the same 404 as a path that does not exist.
 */
export default async function EvalLayout({ children }: { children: React.ReactNode }) {
  let allowed = false;
  try {
    allowed = await canViewEval(await getUserId());
  } catch {
    allowed = false;
  }
  if (!allowed) notFound();
  return (
    <SidePage
      action={
        <div className="flex gap-6">
          <nav aria-label="Eval" className="flex gap-6">
            <Link href="/eval" className={SIDE_LINK}>
              Runs
            </Link>
            <Link href="/eval/compare" className={SIDE_LINK}>
              Compare
            </Link>
          </nav>
          <Link href="/chat" className={SIDE_LINK}>
            Back to chat
          </Link>
        </div>
      }
    >
      {children}
    </SidePage>
  );
}
