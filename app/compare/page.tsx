import type { Metadata } from "next";
import Link from "next/link";
import { CompareLab } from "@/components/compare-lab";
import { SIDE_LINK, SidePage } from "@/components/workspace/side-page";

export const metadata: Metadata = {
  title: "Retrieval lab",
  description: "Compare retrieval profiles side by side on one database snapshot.",
};

export default function ComparePage() {
  return (
    <SidePage
      action={
        <Link href="/chat" className={SIDE_LINK}>
          Back to chat
        </Link>
      }
    >
      <CompareLab />
    </SidePage>
  );
}
