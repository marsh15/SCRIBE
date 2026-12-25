/**
 * Browser stand-in for Clerk's hosted script, used only by the local stack (NEXT_PUBLIC_CLERK_JS_URL).
 *
 * It implements the part of `window.Clerk` that @clerk/nextjs calls for this app. Signing in stores a signed session token in
 * the same cookies Clerk uses. The server checks it with Clerk's own code, against signing keys it downloads from the stand-in
 * for api.clerk.com. There is no bypass: without a valid token, every protected page and route still refuses the request.
 */
(() => {
  const stack = new URL(document.currentScript.src).origin;
  const listeners = new Set();
  let options = {};
  let people = [];

  const readCookie = (name) => document.cookie.split("; ").find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
  const writeCookie = (name, value, maxAge) => {
    document.cookie = `${name}=${value}; path=/; max-age=${maxAge}; samesite=lax`;
  };

  function decode(token) {
    const base64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))));
  }

  function currentSession() {
    const token = readCookie("__session");
    if (!token || !Number(readCookie("__client_uat"))) return null;
    const claims = decode(token);
    if (claims.exp * 1000 < Date.now()) return null;
    const user = {
      id: claims.sub,
      fullName: claims.name,
      firstName: claims.name.split(" ")[0],
      primaryEmailAddress: { emailAddress: claims.email },
      publicMetadata: claims.metadata ?? {},
      organizationMemberships: [],
    };
    return { id: claims.sid, status: "active", user, lastActiveToken: { jwt: { claims } }, getToken: async () => token };
  }

  const element = (tag, properties = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), properties);
    node.append(...children);
    return node;
  };

  function destination(props = {}) {
    const wanted = new URLSearchParams(window.location.search).get("redirect_url");
    const target = new URL(wanted || props.forceRedirectUrl || props.fallbackRedirectUrl || "/", window.location.href);
    return target.origin === window.location.origin ? target.href : "/";
  }

  function mountSignIn(node, props) {
    const buttons = people.map(({ name, email, issuedAt, token }) =>
      element("button", {
        type: "button",
        textContent: `Continue as ${name}`,
        title: email,
        className: "h-11 w-full rounded-md border border-border bg-background px-4 text-sm font-medium hover:bg-muted",
        onclick: () => {
          writeCookie("__client_uat", issuedAt, 60 * 60 * 12);
          writeCookie("__session", token, 60 * 60 * 12);
          window.location.assign(destination(props));
        },
      }),
    );
    node.replaceChildren(
      element(
        "section",
        { className: "grid w-80 max-w-full gap-3 rounded-lg border border-border bg-paper p-6", ariaLabel: "Local sign-in" },
        element("h1", { className: "text-lg font-semibold", textContent: "Sign in to the local stack" }),
        element("p", {
          className: "text-sm text-muted-foreground",
          textContent: "Clerk is replaced by a local stand-in. Each person has a separate workspace.",
        }),
        ...buttons,
      ),
    );
  }

  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- there is no Next.js router in here
  const goTo = (path) => window.location.assign(`${path}?redirect_url=${encodeURIComponent(window.location.href)}`);
  const clear = (node) => node.replaceChildren();

  window.Clerk = {
    version: "local-stand-in",
    loaded: false,
    status: "loading",
    client: null,
    session: null,
    user: null,
    organization: null,
    isSignedIn: false,
    async load(givenOptions) {
      options = givenOptions ?? {};
      // Like Clerk's script, this is ready only after a network round trip, i.e. after React has hydrated the page.
      people = await (await fetch(`${stack}/clerk/sessions`)).json();
      this.session = currentSession();
      this.user = this.session?.user ?? null;
      this.isSignedIn = Boolean(this.user);
      this.client = { sessions: this.session ? [this.session] : [], signedInSessions: this.session ? [this.session] : [] };
      this.loaded = true;
      this.status = "ready";
      listeners.forEach((listener) => listener(this));
    },
    addListener(listener) {
      listeners.add(listener);
      if (this.loaded) listener({ client: this.client, session: this.session, user: this.user, organization: null });
      return () => listeners.delete(listener);
    },
    on(event, handler, { notify } = {}) {
      if (event === "status" && notify) handler(this.status);
    },
    off() {},
    __unstable__updateProps() {},
    __internal_getOption: (key) => options[key],
    mountSignIn,
    unmountSignIn: clear,
    mountSignUp: mountSignIn,
    unmountSignUp: clear,
    mountUserButton(node) {
      const initials = (this.user?.fullName ?? "?").split(" ").map((word) => word[0]).join("").slice(0, 2);
      node.replaceChildren(
        element("span", {
          textContent: initials,
          className: "grid size-8 place-items-center rounded-full bg-rail-raised text-xs font-medium text-rail-foreground",
        }),
      );
    },
    unmountUserButton: clear,
    redirectToSignIn: async () => goTo(options.signInUrl || "/sign-in"),
    redirectToSignUp: async () => goTo(options.signUpUrl || "/sign-up"),
    async signOut({ redirectUrl = "/" } = {}) {
      writeCookie("__session", "", 0);
      writeCookie("__client_uat", "0", 60 * 60 * 12);
      window.location.assign(redirectUrl);
    },
  };
})();
