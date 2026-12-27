import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { PageTitle, SidePage } from "@/components/workspace/side-page";
import { isAdmin } from "@/lib/auth";
import { paidPeriodIsOpen } from "@/lib/billing/current-plan";
// ROLE: platform-wide counts across every workspace: owner connection (see __tests__/security/db-boundary.test.ts).
import { adminDb as db } from "@/lib/db-config";
import { chats, files, ingestionJobs, subscriptions } from "@/lib/db-schema";

export const metadata: Metadata = { title: "Analytics" };
export const dynamic = "force-dynamic";

async function getMetrics() {
  const [activeSubs] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(subscriptions)
    .where(paidPeriodIsOpen());

  const [totalUsers] = await db
    .select({ count: sql<number>`count(distinct ${files.userId})::int` })
    .from(files);

  const [totalFiles] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(files);

  const [failedIngestions] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(ingestionJobs)
    .where(sql`${ingestionJobs.status} = 'failed'`);

  const [totalChats] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(chats);

  return {
    activeSubs: activeSubs?.count ?? 0,
    totalUsers: totalUsers?.count ?? 0,
    totalFiles: totalFiles?.count ?? 0,
    failedIngestions: failedIngestions?.count ?? 0,
    totalChats: totalChats?.count ?? 0,
  };
}

export default async function AdminAnalyticsPage() {
  // These are instance-wide counts, so a plain sign-in is not enough: non-admins get the same 404 as an unknown path.
  if (!(await isAdmin())) notFound();
  const metrics = await getMetrics();

  const counts: [string, number][] = [
    ["Active subscriptions", metrics.activeSubs],
    ["People with at least one file", metrics.totalUsers],
    ["Files", metrics.totalFiles],
    ["Failed indexing jobs", metrics.failedIngestions],
    ["Conversations", metrics.totalChats],
  ];

  return (
    <SidePage>
      <PageTitle intro="Core launch metrics for billing and ingestion health.">Admin Analytics</PageTitle>
      <dl className="sheet mt-7 grid max-w-[34rem] grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-8 gap-y-3 px-6 py-6 sm:px-8">
        {counts.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-base">{name}</dt>
            <dd className="text-right font-serif text-xl tabular-nums">{value.toLocaleString("en-US")}</dd>
          </div>
        ))}
      </dl>
    </SidePage>
  );
}
