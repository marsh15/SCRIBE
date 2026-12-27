import { headers } from "next/headers";
import { previewNonceEnabled } from "@/lib/csp";
import type { Metadata } from "next";
import "./globals.css";
import { ClerkProvider } from "@clerk/nextjs";
import { ThemeProvider } from "@/components/theme-provider";
import { Literata, Schibsted_Grotesk } from "next/font/google";

// Literata for everything that is said: questions, answers, passages. Schibsted Grotesk for the interface around it.
const literata = Literata({ subsets: ["latin"], variable: "--font-literata", display: "swap" });
const schibsted = Schibsted_Grotesk({ subsets: ["latin"], variable: "--font-schibsted", display: "swap" });
// Only an answer with emphasis needs it, so it is loaded when it is used.
const literataItalic = Literata({ subsets: ["latin"], style: "italic", variable: "--font-literata-italic", display: "swap", preload: false });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? "https://scribe-marsh.vercel.app"),
  title: {
    default: "Scribe, answers you can check against your documents",
    template: "%s | Scribe",
  },
  description:
    "Ask your own PDF, Word, Markdown, text and CSV files. Each sentence of the answer shows the passage it cites, or that it cites none.",
  keywords: ["document search", "citations", "questions about documents", "RAG", "pgvector", "Next.js"],
  authors: [{ name: "Santosh Kumar", url: "https://github.com/marsh15" }],
  creator: "Santosh Kumar",
  openGraph: {
    title: "Scribe, answers you can check against your documents",
    description: "Ask your own documents, and check the answer sentence by sentence.",
    type: "website",
    siteName: "Scribe",
  },
  twitter: {
    card: "summary_large_image",
    title: "Scribe, answers you can check against your documents",
    description: "Ask your own documents, and check the answer sentence by sentence.",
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
          colorPrimary: "#1b3fb5",
          colorText: "#16181a",
          colorBackground: "#ffffff",
          fontFamily: "var(--font-schibsted), system-ui, sans-serif",
          borderRadius: "5px",
        },
      }}
    >
      <html lang="en" suppressHydrationWarning className={`${literata.variable} ${literataItalic.variable} ${schibsted.variable}`}>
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
