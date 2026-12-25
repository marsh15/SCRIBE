import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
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

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-5xl px-6 py-10">
        <h1 className="font-semibold tracking-[-0.02em] text-4xl">Admin Analytics</h1>
        <p className="mt-2 text-sm text-muted-foreground">Core launch metrics for billing and ingestion health.</p>

        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-sm border border-border bg-card p-4">
            <p className="text-[11px] font-mono text-muted-foreground">Active Subs</p>
            <p className="mt-2 text-3xl font-semibold tracking-[-0.02em]">{metrics.activeSubs}</p>
          </div>
          <div className="rounded-sm border border-border bg-card p-4">
            <p className="text-[11px] font-mono text-muted-foreground">Active Users</p>
            <p className="mt-2 text-3xl font-semibold tracking-[-0.02em]">{metrics.totalUsers}</p>
          </div>
          <div className="rounded-sm border border-border bg-card p-4">
            <p className="text-[11px] font-mono text-muted-foreground">Files</p>
            <p className="mt-2 text-3xl font-semibold tracking-[-0.02em]">{metrics.totalFiles}</p>
          </div>
          <div className="rounded-sm border border-border bg-card p-4">
            <p className="text-[11px] font-mono text-muted-foreground">Failed Ingest</p>
            <p className="mt-2 text-3xl font-semibold tracking-[-0.02em]">{metrics.failedIngestions}</p>
          </div>
          <div className="rounded-sm border border-border bg-card p-4">
            <p className="text-[11px] font-mono text-muted-foreground">Chats</p>
            <p className="mt-2 text-3xl font-semibold tracking-[-0.02em]">{metrics.totalChats}</p>
          </div>
        </div>
      </div>
    </main>
  );
}
