import type { Metadata } from "next";
import { AuthAside } from "@/components/auth-aside";
import { SignUp } from "@clerk/nextjs";

export const metadata: Metadata = { title: "Create an account" };

export default function SignUpPage() {
    return (
        <main className="grid min-h-dvh bg-background lg:grid-cols-[0.9fr_1.1fr]">
            <AuthAside />
            <div className="flex items-center justify-center px-5 py-12">
            <SignUp
                fallbackRedirectUrl="/chat"
                signInUrl="/sign-in"
                appearance={{
                    elements: {
                        rootBox: "mx-auto",
                        card: "shadow-none border border-border rounded-lg bg-paper",
                    },
                }}
            />
            </div>
        </main>
    );
}
