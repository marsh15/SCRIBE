import type { Metadata } from "next";
import { AuthAside } from "@/components/auth-aside";
import { AuthForm } from "@/components/auth-form";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
    return (
        <main className="grid min-h-dvh bg-background lg:grid-cols-[0.9fr_1.1fr]">
            <AuthAside />
            <div className="flex items-center justify-center px-5 py-12">
                <AuthForm mode="sign-in" />
            </div>
        </main>
    );
}
