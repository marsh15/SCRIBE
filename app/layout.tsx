import { headers } from "next/headers";
import { previewNonceEnabled } from "@/lib/csp";
import type { Metadata } from "next";
import "./globals.css";
import { ClerkProvider } from "@clerk/nextjs";
import { ThemeProvider } from "@/components/theme-provider";
import { JetBrains_Mono, Public_Sans } from "next/font/google";

const publicSans = Public_Sans({ subsets: ["latin"], variable: "--font-public-sans", display: "swap" });
const jetbrainsMono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-jetbrains-mono", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? "https://scribe-marsh.vercel.app"),
  title: {
    default: "Scribe | Evidence-first document intelligence",
    template: "%s | Scribe",
  },
  description:
    "Upload private documents, ask questions, and inspect cited evidence behind every answer. Built with Next.js, PostgreSQL, pgvector, and Gemini.",
  keywords: ["RAG", "document search", "knowledge base", "citations", "pgvector", "Next.js"],
  authors: [{ name: "Santosh Kumar", url: "https://github.com/marsh15" }],
  creator: "Santosh Kumar",
  openGraph: {
    title: "Scribe | Evidence-first document intelligence",
    description: "Ask private documents questions and inspect the evidence behind every answer.",
    type: "website",
    siteName: "Scribe",
  },
  twitter: {
    card: "summary_large_image",
    title: "Scribe | Evidence-first document intelligence",
    description: "Ask private documents questions and inspect the evidence behind every answer.",
  },
  robots: { index: true, follow: true },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const nonce = previewNonceEnabled() ? (await headers()).get("x-nonce") ?? undefined : undefined;
  return (
    <ClerkProvider
      nonce={nonce}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      appearance={{
        variables: {
          colorPrimary: "#16191f",
          colorText: "#16191f",
          colorBackground: "#fbfbf9",
          fontFamily: "var(--font-public-sans), system-ui, sans-serif",
          borderRadius: "4px",
        },
      }}
    >
      <html lang="en" suppressHydrationWarning className={`${publicSans.variable} ${jetbrainsMono.variable}`}>
        <body className="font-sans antialiased">
          <ThemeProvider
            nonce={nonce}
            attribute="class"
            defaultTheme="light"
            enableSystem
            disableTransitionOnChange={false}
          >
            {children}
          </ThemeProvider>
        </body>
      </html>
    </ClerkProvider>
  );
}
