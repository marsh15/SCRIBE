import type { Metadata } from "next";
import { UploadPage } from "./upload-page";

export const metadata: Metadata = { title: "Sources" };

export default function Page() {
  return <UploadPage />;
}
