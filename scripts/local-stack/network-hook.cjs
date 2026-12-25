/**
 * Loaded into the Next.js process by run.mjs (`NODE_OPTIONS=--require`). It sends every request for a hosted provider to
 * the local stack and refuses every other outbound request, so a real key left in the shell can never be used by accident.
 *
 * Node's own `fetch` and the npm `undici` that @vercel/blob uses read the same global dispatcher, so one hook covers both.
 * The product code is untouched: it still asks for https://generativelanguage.googleapis.com, https://api.<neon host>/sql
 * and https://<store>.private.blob.vercel-storage.com, exactly as it does in production.
 */
const { Agent, Dispatcher, setGlobalDispatcher } = require("undici");
const routes = require("./provider-routes.json");

const stack = process.env.LOCAL_STACK_URL;
if (!stack) throw new Error("network-hook.cjs needs LOCAL_STACK_URL (start the app with scripts/local-stack/run.mjs)");

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
// Public font files that next/font downloads while it compiles. Nothing about the app or its data is sent.
const BUILD_HOSTS = new Set(["fonts.googleapis.com", "fonts.gstatic.com"]);

function routeFor(hostname) {
  if (routes[hostname]) return routes[hostname];
  const wildcard = Object.keys(routes).find((key) => key.startsWith("*.") && hostname.endsWith(key.slice(1)));
  return wildcard ? routes[wildcard].replace("{host}", hostname) : null;
}

/** The URL a request really goes to, or an error when the host is neither local nor a known provider. */
function resolveTarget(url) {
  if (LOCAL_HOSTS.has(url.hostname) || BUILD_HOSTS.has(url.hostname)) return url;
  const prefix = routeFor(url.hostname);
  if (!prefix) throw new Error(`The local stack blocked a request to ${url.hostname}`);
  return new URL(`${prefix}${url.pathname}${url.search}`, stack);
}

class LocalStackDispatcher extends Dispatcher {
  #agent = new Agent();

  dispatch(options, handler) {
    const target = resolveTarget(new URL(options.path, options.origin));
    return this.#agent.dispatch({ ...options, origin: target.origin, path: target.pathname + target.search }, handler);
  }

  close(...args) {
    return this.#agent.close(...args);
  }

  destroy(...args) {
    return this.#agent.destroy(...args);
  }
}

setGlobalDispatcher(new LocalStackDispatcher());

module.exports = { resolveTarget };
