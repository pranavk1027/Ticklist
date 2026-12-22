// The whole HTTP API (see docs/ARCHITECTURE.md): every handler, and a small router from path and method to handler.
import type { NextRequest } from "next/server";
import { api, appSecret, AUTH_COOKIE, authToken, cookieOptions, db, emoji, HttpError, id, int, ipHash, isObject, isoDate, json, keyMatches, LIMITS, noContent, notFound, paramId, PEOPLE_LOCK, personColumns, purge, readBody, selectChallenges, text, type IdContext } from "@/lib/server";
import { challengeEnd, inChallenge, type Challenge, type Goal, type GoalDay, type Overview, type Person, type PersonData, type Subtask, type Trash } from "@/lib/shared";

// ---- Auth: /api/auth ----
// Vercel sets x-real-ip itself, so it can't be spoofed there. Elsewhere, fall back to the first forwarded address.
const clientIp = (req: Request) =>
  req.headers.get("x-real-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";

// Unlock: check the shared key and set the auth cookie.
const unlock = api(async (req) => {
  const { key } = await readBody(req);
  if (typeof key !== "string" || !key.trim() || key.length > 500) throw new HttpError(400, "key is required");
  if (!appSecret()) throw new HttpError(503, "Server is not configured"); // why is logged once, server-side
  const wrong = !(await keyMatches(key));
  const ip = (await ipHash(clientIp(req)))!;
  const sql = await db();

  // Throttle: after 10 wrong keys from this IP, or 60 from anyone, within 15 minutes, every key gets a 429, right
  // or wrong, so guessing on can't reveal the key. The check and the failure record are one statement, so a burst
  // of parallel guesses can't all slip under the limit. Rows older than a day are cleared on the way.
  const [{ allowed }] = await sql<{ allowed: boolean }[]>`
    with recent as (select ip from auth_failures where at > now() - interval '15 minutes'),
      verdict as (select (select count(*) from recent where ip = ${ip}) < 10 and (select count(*) from recent) < 60 as allowed),
      gc as (delete from auth_failures where at < now() - interval '1 day'),
      failure as (insert into auth_failures (ip) select ${ip} from verdict where allowed and ${wrong})
    select allowed from verdict`;
  if (!allowed) throw new HttpError(429, "Too many attempts. Try again in a few minutes.");
  if (wrong) {
    await new Promise((r) => setTimeout(r, 400)); // a cheap brake on top of the throttle
    throw new HttpError(401, "Wrong key");
  }
  const res = noContent();
  res.cookies.set(AUTH_COOKIE, (await authToken())!, cookieOptions);
  return res;
}, true);

// Lock: clear the cookie.
const lock = api(async () => {
  const res = noContent();
  res.cookies.set(AUTH_COOKIE, "", { ...cookieOptions, maxAge: 0 });
  return res;
}, true);

// ---- People: /api/people ----
// Everyone, every challenge with its goals, and subtask counts per goal and day. The trash stays out of it.
const overview = api(async () => {
  const sql = await db();
  const [people, challenges, stats] = await Promise.all([
    sql<Person[]>`select ${personColumns(sql)} from people where deleted_at is null order by id`,
    selectChallenges(sql),
    sql<GoalDay[]>`
      select s.goal_id, s.day, count(*)::int as total, (count(*) filter (where s.done))::int as done
      from subtasks s join goals g on g.id = s.goal_id join live_challenges c on c.id = g.challenge_id
      group by s.goal_id, s.day order by s.goal_id, s.day`,
  ]);
  return json({ people, challenges, stats } satisfies Overview);
});

const addPerson = api(async (req) => {
  const name = text((await readBody(req)).name, "name", 60);
  const sql = await db();
  const person = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${PEOPLE_LOCK})`; // one insert or restore at a time, across instances too
    const [p] = await tx<Person[]>`
      insert into people (name) select ${name}::text
      where (select count(*) from people where deleted_at is null) < ${LIMITS.people.max}
      returning ${personColumns(tx)}`;
    return p;
  });
  if (!person) throw new HttpError(409, LIMITS.people.error);
  return json(person, 201);
});

// ---- /api/people/:id ----
// One person with their challenges and every subtask of those challenges. Trashed people are 404.
const personData = api(async (_req, ctx: IdContext) => {
  const id = await paramId(ctx);
  const sql = await db();
  const [person] = await sql<Person[]>`select ${personColumns(sql)} from people where id = ${id} and deleted_at is null`;
  if (!person) throw notFound("Person");
  const [challenges, subtasks] = await Promise.all([
    selectChallenges(sql, id),
    sql<Subtask[]>`
      select s.id, s.goal_id, s.day, s.title, s.emoji, s.done
      from subtasks s join goals g on g.id = s.goal_id join live_challenges c on c.id = g.challenge_id
      where c.person_id = ${id} order by s.id`,
  ]);
  return json({ person, challenges, subtasks } satisfies PersonData);
});

// Soft delete: the person and everything under them move to the trash for 30 days.
const deletePerson = api(async (_req, ctx: IdContext) => {
  const id = await paramId(ctx);
  const sql = await db();
  const rows = await sql`update people set deleted_at = now() where id = ${id} and deleted_at is null returning id`;
  if (!rows.length) throw notFound("Person");
  await purge(sql);
  return noContent();
});

// ---- /api/people/:id/avatar ----
// Profile photos, kept in people.avatar. The browser crops, resizes and re-encodes them before uploading; this side
// only takes PNG, JPEG or WebP whose bytes match the declared type, and serves them so they can't run as anything else.
const MAX_BYTES = 100 * 1024;
const MAX_BASE64 = Math.ceil(MAX_BYTES / 3) * 4; // 136,536 characters
const TOO_BIG = "image must be at most 100 KB";
const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/; // canonical, no whitespace
// Each type's magic number, as a pattern over the hex of the first 12 bytes.
const FORMATS: Record<string, { name: string; magic: RegExp }> = {
  "image/png": { name: "PNG", magic: /^89504e470d0a1a0a/ },
  "image/jpeg": { name: "JPEG", magic: /^ffd8ff/ },
  "image/webp": { name: "WebP", magic: /^52494646.{8}57454250/ }, // "RIFF", the file size, "WEBP"
};

// A data: URL to its type and bytes. The length is checked first, so an oversized string is never decoded.
function decodeImage(v: unknown): { type: string; bytes: Buffer } {
  if (typeof v !== "string" || !v) throw new HttpError(400, "image is required");
  const m = DATA_URL.exec(v);
  if (!m) throw new HttpError(400, "image must be a PNG, JPEG or WebP data URL");
  const base64 = v.slice(m[0].length);
  if (base64.length > MAX_BASE64) throw new HttpError(413, TOO_BIG);
  if (!BASE64.test(base64)) throw new HttpError(400, "image must be valid base64");
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > MAX_BYTES) throw new HttpError(413, TOO_BIG);
  const { name, magic } = FORMATS[m[1]];
  if (!magic.test(bytes.subarray(0, 12).toString("hex"))) throw new HttpError(400, `image is not a valid ${name} file`);
  return { type: m[1], bytes };
}

// The photo itself. avatarUrl changes with every upload, so it can be cached for good. The CSP sandbox and nosniff
// keep a crafted file from ever running as a page, and CORP keeps other sites from embedding it. On a clash, Next
// sends next.config.ts's header instead of a handler's, so that file gives this path the same CSP.
const getAvatar = api(async (_req, ctx: IdContext) => {
  const id = await paramId(ctx);
  const sql = await db();
  const [row] = await sql<{ avatar: Buffer | null; avatarType: string | null }[]>`
    select avatar, avatar_type from people where id = ${id} and deleted_at is null`;
  if (!row) throw notFound("Person");
  if (!row.avatar || !row.avatarType) throw notFound("Photo");
  return new Response(new Uint8Array(row.avatar), {
    headers: {
      "content-type": row.avatarType,
      "cache-control": "private, max-age=31536000, immutable",
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "content-disposition": "inline",
      "cross-origin-resource-policy": "same-origin",
    },
  });
});

// Set or replace the photo: { image: "data:image/webp;base64,..." }. Returns the Person with its new avatarUrl.
const putAvatar = api(async (req, ctx: IdContext) => {
  const id = await paramId(ctx);
  const { type, bytes } = decodeImage((await readBody(req, MAX_BASE64 + 4096)).image);
  const sql = await db();
  const [person] = await sql<Person[]>`
    update people set avatar = ${bytes}, avatar_type = ${type}, avatar_at = now() where id = ${id} and deleted_at is null
    returning ${personColumns(sql)}`;
  if (!person) throw notFound("Person");
  return json(person);
});

// Remove the photo (back to initials). Idempotent.
const deleteAvatar = api(async (_req, ctx: IdContext) => {
  const id = await paramId(ctx);
  const sql = await db();
  const [person] = await sql<Person[]>`
    update people set avatar = null, avatar_type = null, avatar_at = null where id = ${id} and deleted_at is null
    returning ${personColumns(sql)}`;
  if (!person) throw notFound("Person");
  return json(person);
});

// ---- /api/people/:id/restore ----
// Bring a person back from the trash, with every challenge they had when deleted, if the people cap allows.
const restorePerson = api(async (_req, ctx: IdContext) => {
  const id = await paramId(ctx);
  const sql = await db();
  const person = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${PEOPLE_LOCK})`; // serialized with inserts, so the count below holds
    const [p] = await tx<Person[]>`
      update people set deleted_at = null where id = ${id} and deleted_at is not null returning ${personColumns(tx)}`;
    if (!p) throw notFound("Person");
    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from people where deleted_at is null`;
    if (n > LIMITS.people.max) throw new HttpError(409, LIMITS.people.error); // rolls the restore back
    return p;
  });
  return json(person);
});

// ---- /api/challenges ----
// Create a challenge and its goals atomically.
const addChallenge = api(async (req) => {
  const body = await readBody(req);
  const personId = id(body.personId, "personId");
  const title = text(body.title, "title", 120);
  const days = int(body.days, "days", 1, 365);
  const startDate = isoDate(body.startDate, "startDate");
  if (!Array.isArray(body.goals) || body.goals.length < 1 || body.goals.length > 10) {
    throw new HttpError(400, "goals must be a list of 1 to 10 goals");
  }
  const goals = body.goals.map((g: unknown, i) => {
    if (!isObject(g)) throw new HttpError(400, `goals[${i}] must be an object with a title`);
    return { title: text(g.title, `goals[${i}].title`, 120), emoji: emoji(g.emoji, `goals[${i}].emoji`) ?? null };
  });

  const sql = await db();
  const challenge = await sql.begin(async (tx) => {
    // Locking the person serializes their new challenges (and restores and their own delete), so the cap holds.
    const [person] = await tx`select 1 from people where id = ${personId} and deleted_at is null for update`;
    if (!person) throw notFound("Person");
    const [{ n }] = await tx<{ n: number }[]>`
      select count(*)::int as n from challenges where person_id = ${personId} and deleted_at is null`;
    if (n >= LIMITS.challenges.max) throw new HttpError(409, LIMITS.challenges.error);
    const [c] = await tx<Omit<Challenge, "goals">[]>`
      insert into challenges (person_id, title, days, start_date) values (${personId}, ${title}, ${days}, ${startDate})
      returning id, person_id, title, days, start_date, created_at`;
    const rows = await tx<Goal[]>`
      insert into goals ${tx(goals.map((g, position) => ({ challengeId: c.id, ...g, position })))}
      returning id, challenge_id, title, emoji, position`;
    return { ...c, goals: rows.sort((a, b) => a.position - b.position) } satisfies Challenge;
  });
  return json(challenge, 201);
});

// ---- /api/challenges/:id ----
// Soft delete: the challenge moves to the trash for 30 days. One already gone, or whose person is, is a 404.
const deleteChallenge = api(async (_req, ctx: IdContext) => {
  const id = await paramId(ctx);
  const sql = await db();
  const rows = await sql`
    update challenges set deleted_at = now() where id = ${id} and id in (select id from live_challenges) returning id`;
  if (!rows.length) throw notFound("Challenge");
  await purge(sql);
  return noContent();
});

// ---- /api/challenges/:id/restore ----
// Bring a challenge back from the trash. Its person must not be in the trash, and must have room under the cap.
const restoreChallenge = api(async (_req, ctx: IdContext) => {
  const id = await paramId(ctx);
  const sql = await db();
  const personId = await sql.begin(async (tx) => {
    // Locks the challenge and its person, so this is serialized with the person's new challenges and delete.
    const [c] = await tx<{ personId: number; name: string; personDeleted: boolean }[]>`
      select c.person_id, p.name, p.deleted_at is not null as person_deleted
      from challenges c join people p on p.id = c.person_id where c.id = ${id} and c.deleted_at is not null
      for update`;
    if (!c) throw notFound("Challenge");
    if (c.personDeleted) throw new HttpError(409, `Restore ${c.name} first`);
    const [{ n }] = await tx<{ n: number }[]>`
      select count(*)::int as n from challenges where person_id = ${c.personId} and deleted_at is null`;
    if (n >= LIMITS.challenges.max) throw new HttpError(409, LIMITS.challenges.error);
    await tx`update challenges set deleted_at = null where id = ${id}`;
    return c.personId;
  });
  const challenge = (await selectChallenges(sql, personId)).find((c) => c.id === id);
  if (!challenge) throw notFound("Challenge"); // trashed again in the meantime
  return json(challenge);
});

// ---- /api/goals/:id ----
// Rename a goal and/or set its emoji (null clears it). Fields left out keep their value. Goals in the trash are 404.
const patchGoal = api(async (req, ctx: IdContext) => {
  const id = await paramId(ctx);
  const body = await readBody(req);
  const changes: Partial<Pick<Goal, "title" | "emoji">> = {};
  if (body.title !== undefined) changes.title = text(body.title, "title", 120);
  if (body.emoji !== undefined) changes.emoji = emoji(body.emoji);
  if (!Object.keys(changes).length) throw new HttpError(400, "Nothing to update: send title and/or emoji");

  const sql = await db();
  const [goal] = await sql<Goal[]>`
    update goals set ${sql(changes)} where id = ${id} and challenge_id in (select id from live_challenges)
    returning id, challenge_id, title, emoji, position`;
  if (!goal) throw notFound("Goal");
  return json(goal);
});

// ---- /api/goals/:id/repeat ----
// "Repeat yesterday": copy the goal's subtasks from its latest earlier day that has any onto `day`, all unticked.
// Locking the goal row serializes repeats (double taps, two devices), so only one of them can fill an empty day.
const repeatGoal = api(async (req, ctx: IdContext) => {
  const goalId = await paramId(ctx);
  const day = isoDate((await readBody(req)).day, "day");

  const sql = await db();
  const copied = await sql.begin(async (tx) => {
    const [span] = await tx<Pick<Challenge, "startDate" | "days">[]>`
      select c.start_date, c.days from goals g join live_challenges c on c.id = g.challenge_id where g.id = ${goalId}
      for update of g`;
    if (!span) throw notFound("Goal");
    if (!inChallenge(span, day)) {
      throw new HttpError(400, `day must be within the challenge (${span.startDate} to ${challengeEnd(span)})`);
    }
    const [taken] = await tx`select 1 from subtasks where goal_id = ${goalId} and day = ${day} limit 1`;
    if (taken) throw new HttpError(409, "This day already has subtasks");
    return tx<Subtask[]>`
      with copied as (
        insert into subtasks (goal_id, day, title, emoji)
        select goal_id, ${day}::date, title, emoji from subtasks
        where goal_id = ${goalId} and day = (select max(day) from subtasks
          where goal_id = ${goalId} and day < ${day} and day >= ${span.startDate})
        order by id limit ${LIMITS.subtasks.max}
        returning id, goal_id, day, title, emoji, done)
      select * from copied order by id`;
  });
  if (!copied.length) throw new HttpError(409, "Nothing to repeat yet");
  return json(copied, 201);
});

// ---- /api/subtasks ----
// Add a subtask to a goal on a day that lies inside the goal's challenge, up to 20 a day.
const addSubtask = api(async (req) => {
  const body = await readBody(req);
  const goalId = id(body.goalId, "goalId");
  const day = isoDate(body.day, "day");
  const title = text(body.title, "title", 120);
  const icon = emoji(body.emoji) ?? null;

  const sql = await db();
  const subtask = await sql.begin(async (tx) => {
    // Locking the goal serializes adds to it (and repeats), so the per-day cap holds under parallel requests.
    const [span] = await tx<Pick<Challenge, "startDate" | "days">[]>`
      select c.start_date, c.days from goals g join live_challenges c on c.id = g.challenge_id where g.id = ${goalId}
      for update of g`;
    if (!span) throw notFound("Goal");
    if (!inChallenge(span, day)) {
      throw new HttpError(400, `day must be within the challenge (${span.startDate} to ${challengeEnd(span)})`);
    }
    const [s] = await tx<Subtask[]>`
      insert into subtasks (goal_id, day, title, emoji) select ${goalId}::int, ${day}::date, ${title}::text, ${icon}::text
      where (select count(*) from subtasks where goal_id = ${goalId} and day = ${day}) < ${LIMITS.subtasks.max}
      returning id, goal_id, day, title, emoji, done`;
    if (!s) throw new HttpError(409, LIMITS.subtasks.error);
    return s;
  });
  return json(subtask, 201);
});

// ---- /api/subtasks/:id ----
// Toggle, rename and/or set the emoji of a subtask (emoji null clears it). Fields left out keep their value.
// Subtasks under a trashed challenge or person are 404, here and in DELETE.
const patchSubtask = api(async (req, ctx: IdContext) => {
  const id = await paramId(ctx);
  const body = await readBody(req);
  const changes: Partial<Pick<Subtask, "done" | "title" | "emoji">> = {};
  if (body.done !== undefined) {
    if (typeof body.done !== "boolean") throw new HttpError(400, "done must be true or false");
    changes.done = body.done;
  }
  if (body.title !== undefined) changes.title = text(body.title, "title", 120);
  if (body.emoji !== undefined) changes.emoji = emoji(body.emoji);
  if (!Object.keys(changes).length) throw new HttpError(400, "Nothing to update: send done, title and/or emoji");

  const sql = await db();
  const [subtask] = await sql<Subtask[]>`
    update subtasks set ${sql(changes)}
    where id = ${id} and goal_id in (select g.id from goals g join live_challenges c on c.id = g.challenge_id)
    returning id, goal_id, day, title, emoji, done`;
  if (!subtask) throw notFound("Subtask");
  return json(subtask);
});

const deleteSubtask = api(async (_req, ctx: IdContext) => {
  const id = await paramId(ctx);
  const sql = await db();
  const rows = await sql`
    delete from subtasks
    where id = ${id} and goal_id in (select g.id from goals g join live_challenges c on c.id = g.challenge_id)
    returning id`;
  if (!rows.length) throw notFound("Subtask");
  return noContent();
});

// ---- /api/trash ----
// The trash, newest first. Reading it also clears out anything kept past its 30 days.
const trash = api(async () => {
  const sql = await db();
  await purge(sql);
  const [people, challenges] = await Promise.all([
    sql<Trash["people"]>`
      select ${personColumns(sql)}, deleted_at from people where deleted_at is not null order by deleted_at desc, id desc`,
    sql<Trash["challenges"]>`
      select c.id, c.person_id, p.name as person_name, c.title, c.deleted_at
      from challenges c join people p on p.id = c.person_id where c.deleted_at is not null
      order by c.deleted_at desc, c.id desc`,
  ]);
  return json({ people, challenges } satisfies Trash);
});

// ---- Router ----
type Handler = (req: NextRequest, ctx: IdContext) => Promise<Response>;

// Every path after /api/, where ":id" stands for one segment, with its handlers by method.
const ROUTES: [string, Partial<Record<string, Handler>>][] = [
  ["auth", { POST: unlock, DELETE: lock }],
  ["people", { GET: overview, POST: addPerson }],
  ["people/:id", { GET: personData, DELETE: deletePerson }],
  ["people/:id/avatar", { GET: getAvatar, PUT: putAvatar, DELETE: deleteAvatar }],
  ["people/:id/restore", { POST: restorePerson }],
  ["challenges", { POST: addChallenge }],
  ["challenges/:id", { DELETE: deleteChallenge }],
  ["challenges/:id/restore", { POST: restoreChallenge }],
  ["goals/:id", { PATCH: patchGoal }],
  ["goals/:id/repeat", { POST: repeatGoal }],
  ["subtasks", { POST: addSubtask }],
  ["subtasks/:id", { PATCH: patchSubtask, DELETE: deleteSubtask }],
  ["trash", { GET: trash }],
];

function route(path: string[]) {
  for (const [pattern, methods] of ROUTES) {
    const parts = pattern.split("/");
    if (parts.length === path.length && parts.every((p, i) => p === ":id" || p === path[i])) {
      return { methods, id: path[parts.indexOf(":id")] };
    }
  }
}

// What one route file per path used to give: an unknown path is a 404 (now JSON), another method a 405 (now with Allow),
// OPTIONS lists the path's methods and HEAD runs its GET. Each handler does its own auth, CSRF and error checks (api()).
async function handle(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const match = route((await ctx.params).path);
  if (!match) return json({ error: "Not found" }, 404);
  const allow = ["OPTIONS", ...Object.keys(match.methods), ...(match.methods.GET ? ["HEAD"] : [])].sort().join(", ");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { Allow: allow } });
  const handler = match.methods[req.method === "HEAD" ? "GET" : req.method];
  if (!handler) return new Response(null, { status: 405, headers: { Allow: allow } });
  return handler(req, { params: Promise.resolve({ id: match.id }) });
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as OPTIONS };
