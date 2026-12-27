/**
 * Runs the whole product on this machine with no accounts and no API keys.
 *
 *   npm run local               Next.js in development mode
 *   npm run local -- --prod     production build, then `next start` (what the end-to-end tests use)
 *   npm run local -- --reset    first rebuild the local database and delete the stored files
 *
 * Needs Docker's Postgres (the command is printed if it is not running), `psql` and `uv`. The product code runs with its
 * production configuration; only the network edge is replaced. See docs/scribe2/local-journey.md.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const flags = new Set(process.argv.slice(2));
const production = flags.has("--prod");
const engine = process.env.SCRIBE_ENGINE === "legacy" ? "legacy" : "python";

const appPort = Number(process.env.PORT ?? 3100);
const stackPort = Number(process.env.LOCAL_STACK_PORT ?? appPort + 1);
const appUrl = `http://localhost:${appPort}`;
const stackUrl = `http://localhost:${stackPort}`;
const databaseUrl = new URL(
  process.env.LOCAL_STACK_DATABASE_URL ?? "postgresql://scribe:scribe@localhost:54329/scribe_local_test",
);
const databaseName = databaseUrl.pathname.slice(1);
const dataDirectory = path.join(root, ".local-stack", databaseName);
const secret = (bytes = 24) => randomBytes(bytes).toString("hex");

function fail(message) {
  console.error(`\n[local] ${message}`);
  process.exit(1);
}

// ------------------------------------------------------------------ database

if (!["localhost", "127.0.0.1", "[::1]"].includes(databaseUrl.hostname) || !/^[a-z0-9_]*(local|test)[a-z0-9_]*$/.test(databaseName)) {
  fail("LOCAL_STACK_DATABASE_URL must be on localhost and its database name must contain 'local' or 'test'.");
}

function psql(url, sql) {
  const environment = { ...process.env, PGCONNECT_TIMEOUT: "15", PGOPTIONS: "-c client_min_messages=warning" };
  return execFileSync("psql", [String(url), "-v", "ON_ERROR_STOP=1", "-qAtc", sql], { encoding: "utf8", env: environment }).trim();
}

/** Changes whenever the schema or a migration changes, so an old local database is noticed instead of failing oddly. */
function schemaFingerprint() {
  const hash = createHash("sha256").update(readFileSync(path.join(root, "lib/db-schema.ts")));
  for (const file of readdirSync(path.join(root, "drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    hash.update(readFileSync(path.join(root, "drizzle", file)));
  }
  return hash.digest("hex").slice(0, 16);
}

function prepareDatabase() {
  const server = new URL(databaseUrl);
  server.pathname = "/postgres";
  try {
    psql(server, "select 1");
  } catch {
    fail(`No Postgres at ${databaseUrl.host}. Start one with:\n
  docker run -d --name scribe-local-db -e POSTGRES_USER=scribe -e POSTGRES_PASSWORD=scribe \\
    -p 127.0.0.1:54329:5432 pgvector/pgvector:0.8.7-pg17\n`);
  }
  if (!psql(server, `select 1 from pg_database where datname = '${databaseName}'`)) {
    psql(server, `create database "${databaseName}"`);
  }
  // The columns hold UTC without a zone. Neon and the Docker image run in UTC; a Postgres installed on a computer often runs in local time.
  psql(server, `alter database "${databaseName}" set timezone to 'UTC'`);
  const wanted = schemaFingerprint();
  const found = psql(databaseUrl, "select coalesce(shobj_description(oid, 'pg_database'), '') from pg_database where datname = current_database()");
  if (found && found !== wanted && !flags.has("--reset")) {
    fail("The local database was built from an older schema. Run `npm run local -- --reset` (this deletes local data only).");
  }
  if (found !== wanted || flags.has("--reset")) {
    console.log(`[local] building the database ${databaseName}`);
    rmSync(dataDirectory, { recursive: true, force: true });
    execFileSync(path.join(root, "scripts/apply-migrations.sh"), [String(databaseUrl)], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
    psql(databaseUrl, `comment on database "${databaseName}" is '${wanted}'`);
  }
  // The app connects as a login that is subject to row-level security, which is the target production setup.
  // Named after the database: its password changes on every start, and another copy may be running on the same server.
  const login = `app_of_${databaseName}`.slice(0, 63);
  const password = secret();
  if (!psql(databaseUrl, `select 1 from pg_roles where rolname = '${login}'`)) {
    psql(databaseUrl, `create role ${login} login nosuperuser nocreatedb nocreaterole nobypassrls`);
  }
  psql(databaseUrl, `alter role ${login} password '${password}'; grant scribe_app to ${login}`);
  return { login, password };
}

// ------------------------------------------------------------------ sign-in: a key pair and signed sessions for this run

const PEOPLE = [
  { id: "user_local_asha", name: "Asha Rao", email: "asha@example.test" },
  { id: "user_local_ben", name: "Ben Okoye", email: "ben@example.test" },
  { id: "user_local_admin", name: "Ines Admin", email: "ines@example.test", metadata: { role: "admin" } },
];

function createSessions() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const issuedAt = Math.floor(Date.now() / 1000) - 5;
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const sessions = PEOPLE.map((person) => {
    const unsigned = [
      encode({ alg: "RS256", typ: "JWT", kid: "local" }),
      encode({
        sub: person.id, sid: `sess_${person.id}`, azp: appUrl, iat: issuedAt, nbf: issuedAt, exp: issuedAt + 12 * 60 * 60,
        name: person.name, email: person.email, ...(person.metadata ? { metadata: person.metadata } : {}),
      }),
    ].join(".");
    const signature = sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url");
    return { id: person.id, name: person.name, email: person.email, issuedAt, token: `${unsigned}.${signature}` };
  });
  const signingKey = { ...publicKey.export({ format: "jwk" }), kid: "local", alg: "RS256", use: "sig" };
  return { sessions, signingKey };
}

// ------------------------------------------------------------------ environment

function environments() {
  const { login, password } = prepareDatabase();
  const { sessions, signingKey } = createSessions();
  const owner = `${databaseUrl.username}:${databaseUrl.password}`;
  const neonUrl = (credentials) => `postgresql://${credentials}@ep-local.scribe.invalid/${databaseName}`;
  // Every variable the app documents starts at its documented value, so nothing set in the shell or .env.local is used.
  const documented = Object.fromEntries(
    [...readFileSync(path.join(root, ".env.example"), "utf8").matchAll(/^([A-Z0-9_]+)=(.*)$/gm)].map(([, name, value]) => [name, value]),
  );
  const shared = {
    ...process.env,
    ...documented,
    BLOB_READ_WRITE_TOKEN: `vercel_blob_rw_localstore_${secret()}`,
    GOOGLE_GENERATIVE_AI_API_KEY: "local-stand-in",
    VOYAGE_API_KEY: "local-stand-in",
    INTERNAL_SERVICE_SECRET: secret(32),
  };
  const stack = {
    ...shared,
    DATABASE_URL: `postgresql://${login}:${password}@${databaseUrl.host}/${databaseName}`,
    LOCAL_STACK_PORT: String(stackPort),
    LOCAL_STACK_APP_URL: appUrl,
    LOCAL_STACK_DATABASE_URL: String(databaseUrl),
    LOCAL_STACK_DATA: dataDirectory,
    LOCAL_STACK_CLERK: JSON.stringify({ sessions, keys: [signingKey] }),
  };
  const web = {
    ...shared,
    PORT: String(appPort),
    NODE_OPTIONS: `--require "${path.join(here, "network-hook.cjs")}"`,
    NEXT_TELEMETRY_DISABLED: "1",
    LOCAL_STACK_URL: stackUrl,
    NEON_DATABASE_URL: neonUrl(`${login}:${password}`),
    NEON_ADMIN_DATABASE_URL: neonUrl(owner),
    CRON_SECRET: secret(),
    INGEST_ENGINE: engine,
    RETRIEVAL_ENGINE: engine,
    INTELLIGENCE_BASE_URL: appUrl,
    PYTHON_SERVICE_ORIGIN: stackUrl,
    NEXT_PUBLIC_APP_URL: appUrl,
    NEXT_PUBLIC_VERCEL_BLOB_API_URL: `${stackUrl}/vercel/api/blob`,
    NEXT_PUBLIC_CLERK_JS_URL: `${stackUrl}/clerk/clerk.browser.js`,
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_live_${Buffer.from("clerk.scribe.invalid$").toString("base64")}`,
    CLERK_SECRET_KEY: `sk_live_${secret()}`,
    FEATURE_PUBLIC_LANDING_ENABLED: "true",
  };
  return { stack, web };
}

// ------------------------------------------------------------------ processes

const children = [];
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => process.exit(code), 500);
}
// Also after fail(): a stand-in left behind would keep its port, and the next start would end there.
process.on("exit", () => {
  for (const child of children) child.kill("SIGTERM");
});

function start(command, args, env) {
  const child = spawn(command, args, { cwd: root, env, stdio: "inherit" });
  children.push(child);
  child.on("exit", (code) => stop(code ?? 1));
  return child;
}

async function waitFor(url, seconds) {
  for (let i = 0; i < seconds * 4; i++) {
    if (stopping) await new Promise(() => {}); // a child died: stop() ends the process
    if (await fetch(url).then((response) => response.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  fail(`${url} did not answer within ${seconds} seconds.`);
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

if (!existsSync(path.join(root, "node_modules/next"))) fail("Run `npm ci` first.");
const { stack, web } = environments();
const next = path.join(root, "node_modules/next/dist/bin/next");

start("uv", ["run", "--project", "intelligence", "python", path.join(here, "server.py")], stack);
await waitFor(`${stackUrl}/healthz`, 60);
if (production && !flags.has("--no-build")) {
  console.log("[local] building the web app");
  await new Promise((built) => {
    const child = spawn(process.execPath, [next, "build"], { cwd: root, env: web, stdio: ["ignore", "ignore", "inherit"] });
    children.push(child);
    child.on("exit", (code) => (code === 0 ? built() : stop(code ?? 1)));
  });
}
// Only this machine may connect: everyone who can open the page can sign in as anyone.
const address = ["-H", "localhost", "-p", String(appPort)];
start(process.execPath, production ? [next, "start", ...address] : [next, "dev", "--webpack", ...address], web);
await waitFor(`${appUrl}/api/health`, 120);
console.log(`\n[local] Scribe is running at ${appUrl} (${engine} engine). Sign in as ${PEOPLE.map((p) => p.name).join(", ")}.\n`);
