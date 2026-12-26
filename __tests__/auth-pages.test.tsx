// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ status: "loading" }));
vi.mock("@clerk/nextjs", () => {
  // Like Clerk's own components: only the fallback until its script is ready, which never happens on the server.
  const form = (name: string) => function ClerkForm({ fallback, ...props }: { fallback?: ReactNode }) {
    return clerk.status === "ready" ? <form aria-label={name} data-props={JSON.stringify(props)} /> : fallback;
  };
  return { SignIn: form("Sign in"), SignUp: form("Sign up"), useClerk: () => clerk };
});

import SignInPage from "@/app/sign-in/[[...sign-in]]/page";
import SignUpPage from "@/app/sign-up/[[...sign-up]]/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root | undefined;
const rebuilt = vi.fn();

/** The page as the server sends it, then taken over by React once Clerk's script has reached `status`. */
function open(Page: () => ReactNode, status: string) {
  host.innerHTML = renderToString(<Page />);
  clerk.status = status;
  act(() => void (root = hydrateRoot(host, <Page />, { onRecoverableError: rebuilt })));
}

beforeEach(() => {
  clerk.status = "loading";
  rebuilt.mockClear();
  host = document.body.appendChild(document.createElement("div"));
});
afterEach(() => {
  act(() => root?.unmount());
  host.remove();
});

describe.each([
  ["Sign in", SignInPage, { signUpUrl: "/sign-up" }],
  ["Sign up", SignUpPage, { signInUrl: "/sign-in" }],
])("%s", (name, Page, link) => {
  it("keeps the page of the server when Clerk is ready before React", () => {
    open(Page, "ready");
    expect(rebuilt).not.toHaveBeenCalled();
    const form = host.querySelector<HTMLElement>(`form[aria-label="${name}"]`);
    expect(JSON.parse(form!.dataset.props!)).toMatchObject({ fallbackRedirectUrl: "/chat", ...link });
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it("shows that the form is loading, and what to do when it cannot be loaded", () => {
    open(Page, "loading");
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Loading");
    act(() => root?.unmount());
    open(Page, "error");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("reload the page");
    expect(host.querySelector('[role="status"]')).toBeNull();
  });
});
