import type { EvalRun } from "@/lib/eval/model";

/** Whether the numbers of a run mean anything, in words. The stamp is stored in capitals; on the page it is a sentence like any other. */
export function RunStamp({ run }: { run: Pick<EvalRun, "measurement" | "seeded" | "stamp"> }) {
  if (run.measurement) return <span className="text-quiet">Measurement</span>;
  return (
    <span className="inline-block font-semibold lowercase first-letter:uppercase" data-testid="run-stamp">
      {run.seeded ? "SEEDED TEST DATA - NOT A MEASUREMENT" : (run.stamp ?? "FAKE - NOT A MEASUREMENT")}
    </span>
  );
}

export function BestBadge() {
  return <span className="font-semibold">Best measured run</span>;
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}
export function shortHash(h: string | null): string {
  return h ? h.slice(0, 10) : "n/a";
}
export function shortCommit(c: string | null): string {
  return c && c !== "unknown" ? c.slice(0, 9) : "unknown";
}
export function formatWhen(iso: string | null): string {
  return iso ? iso.slice(0, 16).replace("T", " ") + " UTC" : "n/a";
}
export function modelList(ids: Record<string, string>): string {
  const e = Object.entries(ids);
  return e.length ? e.map(([k, v]) => `${k}: ${v}`).join(", ") : "none recorded";
}
