// Server-only code for the route handlers and proxy.ts: the database, the shared-secret auth and the HTTP helpers.
// Never import this from a client component.
import postgres, { type ISql } from "postgres";
import { unstable_rethrow } from "next/navigation";
import { NextResponse, type NextRequest } from "next/server";
import type { Challenge } from "@/lib/shared";

// ---- Database ----
// postgres.js client: one pool per process (kept on globalThis so dev hot-reload doesn't leak connections),
// plus a schema bootstrap that runs once per process before the first query, so a fresh database just works.

// Bump VERSION with every change to SCHEMA. A cold start on a database already at VERSION skips the DDL and its
// ACCESS EXCLUSIVE locks. Otherwise the whole idempotent script runs. 1 = first schema, 2 = emojis, 3 = trash and throttle,
// 4 = profile photos.
const VERSION = 4;
const SCHEMA = `
select pg_advisory_xact_lock(727274); -- serialize concurrent migrations
create table if not exists people (
  id int generated always as identity primary key,
  name text not null,
  created_at timestamptz not null default now()
);
create table if not exists challenges (
  id int generated always as identity primary key,
  person_id int not null references people(id) on delete cascade,
  title text not null,
  days int not null check (days between 1 and 365),
  start_date date not null,
  created_at timestamptz not null default now()
);
create index if not exists challenges_person_id on challenges (person_id);
create table if not exists goals (
  id int generated always as identity primary key,
  challenge_id int not null references challenges(id) on delete cascade,
  title text not null,
  position int not null
);
create index if not exists goals_challenge_id on goals (challenge_id);
create table if not exists subtasks (
  id int generated always as identity primary key,
  goal_id int not null references goals(id) on delete cascade,
  day date not null,
  title text not null,
  done boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists subtasks_goal_day on subtasks (goal_id, day);
-- Migrations: only ever add columns, here rather than above, so fresh and upgraded databases end up identical.
alter table goals add column if not exists emoji text;
alter table subtasks add column if not exists emoji text;
alter table people add column if not exists deleted_at timestamptz; -- soft delete: in the trash for 30 days
alter table challenges add column if not exists deleted_at timestamptz;
alter table people add column if not exists avatar bytea; -- profile photo: PNG, JPEG or WebP, at most 100 KB
alter table people add column if not exists avatar_type text; -- its MIME type
alter table people add column if not exists avatar_at timestamptz; -- upload time, the version in avatarUrl
-- Challenges that aren't in the trash and whose person isn't either. Every read and lookup goes through it.
create or replace view live_challenges as
  select c.* from challenges c join people p on p.id = c.person_id where c.deleted_at is null and p.deleted_at is null;
create table if not exists auth_failures (at timestamptz not null default now(), ip text not null); -- ip: a keyed hash
create index if not exists auth_failures_at on auth_failures (at);
create table if not exists meta (version int not null);
delete from meta;
insert into meta (version) values (${VERSION});`;

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

const connect = (url: string) =>
  postgres(url, {
    prepare: false, // works behind transaction poolers (Neon's pooled URL)
    // A remote database (Neon) must show a valid certificate for its host name. postgres.js reads the URL's
    // sslmode=require as "encrypt, don't verify", and this option takes precedence over it. Local PGlite has no TLS.
    ssl: LOCAL.test(new URL(url).hostname) ? false : "verify-full",
    // One connection per instance; concurrent queries pipeline on it. Cheap on serverless cold starts, and correct
    // on PGlite (local dev), whose single session lets parallel connections clobber each other's statements.
    max: 1,
    idle_timeout: 20,
    connect_timeout: 10,
    fetch_types: false, // no array/custom types by name, so skip the extra lookup on each new connection
    onnotice: () => {}, // silence "relation already exists, skipping"
    transform: postgres.camel, // snake_case columns <-> camelCase keys (JSON keys too)
    types: { isoDate: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } }, // date stays 'YYYY-MM-DD'
  });

type Sql = ReturnType<typeof connect>;
// streaksWarned: proxy and routes share one APP_SECRET warning.
const g = globalThis as typeof globalThis & { streaksSql?: Sql; streaksSchema?: Promise<unknown>; streaksSchemaText?: string; streaksWarned?: boolean };

// A plain select first: on an up-to-date database that's all a cold start does. A missing meta table means a
// fresh or older database, so the DDL runs.
async function migrate(sql: Sql) {
  const [row] = await sql<{ version: number }[]>`select max(version) as version from meta`.catch(() => []);
  if ((row?.version ?? 0) < VERSION) await sql.unsafe(SCHEMA);
}

export async function db(): Promise<Sql> {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error("DATABASE_URL (or POSTGRES_URL) is not set");
  const sql = (g.streaksSql ??= connect(url));
  // A dev hot reload keeps this process and cache, so a changed schema (a new VERSION) must be checked again.
  if (g.streaksSchemaText !== SCHEMA) g.streaksSchema = undefined;
  g.streaksSchemaText = SCHEMA;
  g.streaksSchema ??= migrate(sql).catch((e) => {
    g.streaksSchema = undefined; // let the next request retry
    throw e;
  });
  await g.streaksSchema;
  return sql;
}

// Anti-abuse caps: a write past one gets a 409 with this message. Deleted (trashed) rows don't count.
export const LIMITS = {
  people: { max: 50, error: "You can have at most 50 people" },
  challenges: { max: 20, error: "A person can have at most 20 challenges" }, // per person
  subtasks: { max: 20, error: "A goal can have at most 20 subtasks a day" },
} as const;
export const PEOPLE_LOCK = 727275; // advisory lock that serializes people inserts and restores, so the cap holds

// Writes stop at 400 MB, well before the free tier's hard limit. The size is cached for a minute per instance.
// STORAGE_LIMIT_MB overrides the limit (the tests set a tiny one).
const STORAGE_LIMIT = (Number(process.env.STORAGE_LIMIT_MB) || 400) * 2 ** 20;
let storage: { at: number; full: Promise<boolean> } | undefined;

export function storageFull(): Promise<boolean> {
  if (!storage || Date.now() - storage.at > 60_000) {
    const full = db()
      .then((sql) => sql<{ bytes: number }[]>`select pg_database_size(current_database())::float8 as bytes`)
      .then(([r]) => r.bytes > STORAGE_LIMIT);
    storage = { at: Date.now(), full };
    full.catch(() => (storage = undefined)); // don't cache a failure
  }
  return storage.full;
}

// Trashed rows go for good after 30 days; the hard delete cascades to everything under them.
export async function purge(sql: Sql) {
  await sql`delete from people where deleted_at < now() - interval '30 days'`;
  await sql`delete from challenges where deleted_at < now() - interval '30 days'`;
}

// The columns of a Person, for a select or returning clause on people. avatarUrl carries the upload time as a version,
// so the browser can cache the photo forever; it's null without a photo (|| with null is null). Never the bytes.
export const personColumns = (sql: ISql) => sql`
  id, name, created_at, '/api/people/' || id || '/avatar?v=' || (extract(epoch from avatar_at) * 1000)::bigint as avatar_url`;

// Live challenges (newest first) with their goals ordered by position, optionally for one person.
export function selectChallenges(sql: Sql, personId?: number) {
  return sql<Challenge[]>`
    select c.id, c.person_id, c.title, c.days, c.start_date, c.created_at,
      coalesce((select json_agg(json_build_object('id', g.id, 'challenge_id', g.challenge_id, 'title', g.title,
        'emoji', g.emoji, 'position', g.position) order by g.position, g.id)
        from goals g where g.challenge_id = c.id), '[]') as goals
    from live_challenges c
    ${personId === undefined ? sql`` : sql`where c.person_id = ${personId}`}
    order by c.start_date desc, c.id desc`;
}

// ---- Auth ----
// Shared-secret auth. The cookie holds hex(HMAC-SHA256(APP_SECRET, "streaks-auth-v1")), never the secret.
// Web Crypto only, so the same code runs in proxy.ts and in route handlers. Fails closed without a valid APP_SECRET.
export const AUTH_COOKIE = "streaks_auth";

export const cookieOptions = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: 60 * 60 * 24 * 30,
} as const;

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));

// The shared key, or null when it's missing or too short to resist guessing: then every check denies access.
// Only the server log says why; clients just get "Server is not configured".
export function appSecret(): string | null {
  const secret = process.env.APP_SECRET?.trim() ?? "";
  if (secret.length >= 16) return secret;
  if (!g.streaksWarned) console.error("[auth] APP_SECRET must be at least 16 characters: all access is denied");
  g.streaksWarned = true;
  return null;
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmac(message: string): Promise<string | null> {
  const secret = appSecret();
  if (!secret) return null;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}

export const authToken = () => hmac("streaks-auth-v1");

// The unlock throttle stores a keyed hash of the client IP, never the IP itself.
export const ipHash = (ip: string) => hmac(`ip:${ip}`);

// Compares fixed-length digests so the time taken doesn't depend on where the key differs.
export async function keyMatches(key: string): Promise<boolean> {
  const secret = appSecret();
  return !!secret && safeEqual(await sha256(key.trim()), await sha256(secret));
}

type HasCookies = { cookies: { get(name: string): { value: string } | undefined } };

// Reads the cookie first: touching request data is also what keeps GET handlers out of build-time prerendering.
export async function isAuthed(req: HasCookies): Promise<boolean> {
  const cookie = req.cookies.get(AUTH_COOKIE)?.value;
  const token = cookie ? await authToken() : null;
  return !!cookie && !!token && safeEqual(cookie, token);
}

// ---- HTTP ----
// Tiny helpers for route handlers: JSON responses, an auth + error wrapper, body parsing and validation.

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const headers = { "cache-control": "no-store" }; // private, live data: never cache
export const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers });
export const noContent = () => new NextResponse(null, { status: 204, headers });
const fail = (status: number, error: string) => json({ error }, status);
const bad = (message: string) => new HttpError(400, message);
export const notFound = (what: string) => new HttpError(404, `${what} not found`);

// Blocks cross-site writes, checks auth (unless `open`) and turns thrown errors into JSON.
// Unexpected errors are logged, never leaked. Next's own control-flow errors (such as the build's "bail out of
// prerendering" signal) go back to Next untouched.
export function api<C>(fn: (req: NextRequest, ctx: C) => Promise<Response>, open = false) {
  return async (req: NextRequest, ctx: C): Promise<Response> => {
    try {
      const site = req.headers.get("sec-fetch-site"); // set by browsers; absent for curl and old browsers
      if (req.method !== "GET" && site && site !== "same-origin" && site !== "none") {
        return fail(403, "Cross-site request blocked");
      }
      if (!open && !(await isAuthed(req))) return fail(401, "Unauthorized");
      // Writes stop before the database fills up. Reads, unlock and lock keep working.
      if (!open && req.method !== "GET" && (await storageFull())) return fail(507, "Storage is almost full");
      return await fn(req, ctx);
    } catch (e) {
      unstable_rethrow(e);
      if (e instanceof HttpError) return fail(e.status, e.message);
      if ((e as { code?: string })?.code === "23503") return fail(404, "Not found"); // parent row deleted meanwhile
      console.error(`[api] ${req.method} ${req.nextUrl.pathname}`, e);
      return fail(500, "Something went wrong. Please try again.");
    }
  };
}

export const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// Requiring JSON also stops HTML forms (text/plain, urlencoded) from posting here. A body whose declared length is
// over maxBytes is refused unread; one without a length is bounded by proxy's 10 MB buffer.
export async function readBody(req: Request, maxBytes = Infinity): Promise<Record<string, unknown>> {
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new HttpError(415, "Content-Type must be application/json");
  }
  if (Number(req.headers.get("content-length")) > maxBytes) throw new HttpError(413, "The request body is too large");
  const body: unknown = await req.json().catch(() => undefined);
  if (!isObject(body)) throw bad("The request body must be a JSON object");
  return body;
}

// Bidi embeddings, overrides and isolates can make text display differently from what it is ("Trojan Source").
const BIDI = /[\u202A-\u202E\u2066-\u2069]/;
// At least one letter, digit or symbol (emoji are symbols), so a name can't be invisible, like a lone "\u200B".
const VISIBLE = new RegExp("[\\p{L}\\p{N}\\p{So}]", "u");

// A name or title: trimmed, 1 to max characters, with something visible in it.
export function text(v: unknown, field: string, max: number): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) throw bad(`${field} is required`);
  if (s.length > max) throw bad(`${field} must be at most ${max} characters`);
  if (s.includes("\0") || BIDI.test(s)) throw bad(`${field} contains an invalid character`);
  if (!VISIBLE.test(s)) throw bad(`${field} must contain a letter, number or symbol`);
  return s;
}

// Exactly one emoji: skin tones, ZWJ sequences (🧑‍💻), keycaps and flags count as one. A RegExp object because
// the `v` flag postdates the ES2017 target. The longest RGI emoji is 15 UTF-16 units, so 32 is a safe cap.
const ONE_EMOJI = new RegExp("^\\p{RGI_Emoji}$", "v");

// undefined = not sent (keep), null = clear, otherwise a single emoji.
export function emoji(v: unknown, field = "emoji"): string | null | undefined {
  if (v === undefined || v === null) return v;
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length > 32 || !ONE_EMOJI.test(s)) throw bad(`${field} must be a single emoji`);
  return s;
}

export function int(v: unknown, field: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw bad(`${field} must be a whole number from ${min} to ${max}`);
  }
  return v;
}

export function id(v: unknown, field = "id"): number {
  const n = typeof v === "string" && /^\d{1,10}$/.test(v) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 2_147_483_647) {
    throw bad(`${field} must be a positive integer`);
  }
  return n;
}

export type IdContext = { params: Promise<{ id: string }> };
export const paramId = async (ctx: IdContext) => id((await ctx.params).id);

// A real calendar date between 1970 and 2100, as 'YYYY-MM-DD'.
export function isoDate(v: unknown, field: string): string {
  const s = typeof v === "string" ? v : "";
  const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00Z`) : NaN;
  // Round-tripping rejects days that roll over, like 2026-02-30.
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s || s < "1970-01-01" || s > "2100-12-31") {
    throw bad(`${field} must be a valid date (YYYY-MM-DD)`);
  }
  return s;
}
