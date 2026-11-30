import { STATUS_META, type ClaimStatus, type VerificationData, type VerifyPhase } from "@/lib/evidence/verification";

const TONE: Record<ClaimStatus, string> = {
  VERIFIED: "text-ok",
  PARTIAL: "text-warn",
  UNSUPPORTED: "text-bad",
  UNCITED: "border-dashed text-muted-foreground",
  UNVERIFIED: "border-dotted text-muted-foreground",
  INVALID_CITATION: "text-bad",
};

/** Per-claim status. Text plus icon plus border style, never colour alone. */
export function ClaimBadge({ status }: { status: ClaimStatus }) {
  const meta = STATUS_META[status];
  return (
    <span
      data-testid="claim-badge"
      data-status={status}
      title={meta.description}
      className={`stamp ml-1 align-[0.12em] text-[9.5px] ${TONE[status]}`}
    >
      <span aria-hidden="true">{meta.icon}</span>
      {meta.label}
    </span>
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
      className={text ? "mt-4 text-xs text-muted-foreground" : "sr-only"}
    >
      {text}
    </div>
  );
}
