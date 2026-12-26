import { STATUS_META, type ClaimStatus, type VerificationData, type VerifyPhase } from "@/lib/evidence/verification";

/**
 * The verdict on a sentence, in words. A sentence that stands is calm: the tick on its flag says so, and the word is there for screen
 * readers. Anything a reader must know about is written out, beside the sentence or in the margin (see .verdict in globals.css).
 */
export function ClaimBadge({ status }: { status: ClaimStatus }) {
  const meta = STATUS_META[status];
  return (
    <>
      {status !== "VERIFIED" && <span className="verdict-space"> </span>}
      <span data-testid="claim-badge" data-status={status} title={meta.description} className={status === "VERIFIED" ? "sr-only" : "verdict"}>
        <span className="sr-only">{meta.icon}</span>
        {meta.label}
      </span>
    </>
  );
}

export function verificationSummary(data: VerificationData | undefined): string {
  if (!data) return "";
  if (data.state === "verifying") return "Verifying citations…";
  if (data.state === "unavailable") return "Verification unavailable";
  if (data.claims.length === 0) return "";
  const counts = new Map<ClaimStatus, number>();
  for (const c of data.claims) counts.set(c.status, (counts.get(c.status) ?? 0) + 1);
  const parts = [...counts].map(([s, n]) => `${n} ${STATUS_META[s].label.toLowerCase()}`);
  return `Verification complete: ${parts.join(", ")}`;
}

/** Live region: announced politely when verification starts and when it completes. Always mounted so screen readers see the change. */
export function VerificationStatus({ phase, data }: { phase: VerifyPhase; data: VerificationData | undefined }) {
  const text = phase === "final" || phase === "unavailable" || phase === "verifying" ? verificationSummary(data) : "";
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="verification-status"
      data-phase={phase}
      className={text ? "answer-foot mt-6 text-xs text-quiet" : "sr-only"}
    >
      {text}
    </div>
  );
}
