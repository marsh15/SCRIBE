"use client";

import { SignIn, SignUp, useClerk } from "@clerk/nextjs";
import { useEffect, useState } from "react";

const APPEARANCE = {
  elements: { rootBox: "mx-auto w-full", cardBox: "w-full max-w-none shadow-none", card: "bg-transparent shadow-none border-none", footer: "bg-none" },
};

const Loading = () => <p role="status" className="caret text-quiet">Loading the form</p>;

/** Shown until Clerk's form is there. Clerk tries for up to half a minute before it gives up on its script. */
function Waiting() {
  if (useClerk().status !== "error") return <Loading />;
  return (
    <p role="alert" className="max-w-[34ch] px-6 text-base">
      The sign-in service could not be loaded. Check your network and turn off content blockers for this site, then reload the
      page.
    </p>
  );
}

/**
 * Clerk's sign-in or sign-up form. It is added only once React has taken over the page: Clerk's script can be ready before
 * that, and React would then find a form that the server did not send and build the whole page again.
 */
export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (!mounted) return <Loading />;
  const props = { fallbackRedirectUrl: "/chat", appearance: APPEARANCE, fallback: <Waiting /> };
  return mode === "sign-in" ? <SignIn signUpUrl="/sign-up" {...props} /> : <SignUp signInUrl="/sign-in" {...props} />;
}
