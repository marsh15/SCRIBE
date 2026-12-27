import type { Metadata } from "next";
import { BillingPage } from "./billing-page";

export const metadata: Metadata = { title: "Usage and billing" };

export default function Page() {
  return <BillingPage />;
}
