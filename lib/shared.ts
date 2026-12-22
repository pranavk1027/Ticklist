// Shared by the browser and the server: the API's types, the day/progress logic, the quote of the day, and the UI's
// fetch and formatting helpers. Client-safe: nothing here imports server code.

// ---- Types ----
// Shared contract between backend (API) and frontend (UI). Owned by the orchestrator.
// Every date is a local calendar date string 'YYYY-MM-DD' — never a JS Date on the wire.

export type ISODate = string;

// avatarUrl: a same-origin URL of the person's photo, which includes a version so it can be cached forever; null shows initials.
export type Person = { id: number; name: string; createdAt: string; avatarUrl: string | null };

// emoji: one emoji (e.g. "📚") or null. Goals and subtasks can both carry one.
export type Goal = { id: number; challengeId: number; title: string; emoji: string | null; position: number };

export type Challenge = {
  id: number;
  personId: number;
  title: string;
  days: number; // length of the challenge, e.g. 30 or 75
  startDate: ISODate; // day 1
  createdAt: string;
  goals: Goal[]; // ordered by position
};

export type Subtask = { id: number; goalId: number; day: ISODate; title: string; emoji: string | null; done: boolean };

// How many subtasks a goal has on a day, and how many are done.
export type GoalDay = { goalId: number; day: ISODate; total: number; done: number };

// GET /api/people
export type Overview = { people: Person[]; challenges: Challenge[]; stats: GoalDay[] };

// GET /api/people/:id
export type PersonData = { person: Person; challenges: Challenge[]; subtasks: Subtask[] };

// done = every goal complete (green) · missed = past and incomplete (red)
// today = today, not complete yet · upcoming = future · outside = not in the challenge
export type DayStatus = "done" | "missed" | "today" | "upcoming" | "outside";

export type ChallengeSummary = {
  total: number; // challenge length in days
  elapsed: number; // days from start up to and including today, clamped to [0, total]
  done: number; // completed days
  missed: number; // past days not completed
  streak: number; // current run of done days ending today (or yesterday if today isn't done yet)
  best: number; // longest run of done days
  percent: number; // Math.round(done / total * 100)
  dayNumber: number; // today's day number within the challenge (1-based), clamped to [0, total]
  active: boolean; // today falls inside the challenge
  todayStatus: DayStatus;
};

// GET /api/trash: soft-deleted people and challenges, newest first. They're kept for 30 days, then purged.
export type Trash = {
  people: (Person & { deletedAt: string })[];
  challenges: { id: number; personId: number; personName: string; title: string; deletedAt: string }[];
};

// The body of every error response. (`ApiError`, its name in the old lib/types.ts, is now the client's error class below.)
export type ApiErrorBody = { error: string };

// ---- Progress ----
// Pure, client-safe domain logic. Dates are 'YYYY-MM-DD' strings; all math is done in UTC so DST can't shift a day.

export type StatsIndex = Map<string, GoalDay>; // key: `${goalId}:${day}`
type Span = Pick<Challenge, "startDate" | "days">;

const DAY_MS = 86_400_000;
const ms = (day: ISODate) => Date.parse(`${day}T00:00:00Z`);
const pad = (n: number) => String(n).padStart(2, "0");

// A day runs from 4:00 AM to 3:59 AM: until 4 AM it's still the previous date, so late-night work counts for it.
export const DAY_START_HOUR = 4;

// The local date of the current day. Wall-clock math (before 4 AM, step back one calendar day), never "now minus
// 4 hours", so a DST night can't shift it.
export function todayISO(now = new Date()): ISODate {
  const d = new Date(now);
  if (d.getHours() < DAY_START_HOUR) d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const addDays = (day: ISODate, n: number): ISODate => new Date(ms(day) + n * DAY_MS).toISOString().slice(0, 10);
export const diffDays = (a: ISODate, b: ISODate): number => Math.round((ms(b) - ms(a)) / DAY_MS);
export const challengeEnd = (c: Span): ISODate => addDays(c.startDate, c.days - 1);
export const inChallenge = (c: Span, day: ISODate): boolean => day >= c.startDate && day <= challengeEnd(c);

export function statsFromSubtasks(subtasks: Subtask[]): GoalDay[] {
  const idx: StatsIndex = new Map();
  for (const s of subtasks) {
    const key = `${s.goalId}:${s.day}`;
    const g = idx.get(key) ?? { goalId: s.goalId, day: s.day, total: 0, done: 0 };
    g.total++;
    if (s.done) g.done++;
    idx.set(key, g);
  }
  return [...idx.values()];
}

export const indexStats = (stats: GoalDay[]): StatsIndex => new Map(stats.map((s) => [`${s.goalId}:${s.day}`, s]));

export function goalDone(goalId: number, day: ISODate, idx: StatsIndex): boolean {
  const s = idx.get(`${goalId}:${day}`);
  return !!s && s.total > 0 && s.done === s.total;
}

// Future days stay "upcoming" even if their subtasks are ticked: planning ahead is fine, but a day counts once it arrives.
export function dayStatus(c: Challenge, day: ISODate, idx: StatsIndex, today: ISODate): DayStatus {
  if (!inChallenge(c, day)) return "outside";
  if (day > today) return "upcoming";
  if (c.goals.length > 0 && c.goals.every((g) => goalDone(g.id, day, idx))) return "done";
  return day < today ? "missed" : "today";
}

export function summarize(c: Challenge, idx: StatsIndex, today: ISODate): ChallengeSummary {
  const total = c.days;
  const statuses = Array.from({ length: total }, (_, i) => dayStatus(c, addDays(c.startDate, i), idx, today));
  let done = 0, missed = 0, best = 0, run = 0;
  for (const s of statuses) {
    run = s === "done" ? run + 1 : 0;
    best = Math.max(best, run);
    if (s === "done") done++;
    if (s === "missed") missed++;
  }
  // Count back from today, or from yesterday if today isn't done yet. Indexes outside the challenge are undefined.
  let i = diffDays(c.startDate, today);
  if (statuses[i] !== "done") i--;
  let streak = 0;
  for (; statuses[i] === "done"; i--) streak++;
  const dayNumber = Math.min(Math.max(diffDays(c.startDate, today) + 1, 0), total);
  return {
    total,
    elapsed: dayNumber,
    done,
    missed,
    streak,
    best,
    percent: total ? Math.round((done / total) * 100) : 0,
    dayNumber,
    active: inChallenge(c, today),
    todayStatus: dayStatus(c, today, idx, today),
  };
}

// ---- Quotes ----
// Quote of the day. Orchestrator-owned content: 100 quotes, chosen for reliable attribution and fact-checked by the verifier.

export type Quote = { text: string; author: string };

export const QUOTES: [text: string, author: string][] = [
  ["We are what we repeatedly do. Excellence, then, is not an act, but a habit.", "Will Durant"],
  ["The journey of a thousand miles begins with a single step.", "Lao Tzu"],
  ["Well done is better than well said.", "Benjamin Franklin"],
  ["Lost time is never found again.", "Benjamin Franklin"],
  ["Dost thou love life? Then do not squander time, for that's the stuff life is made of.", "Benjamin Franklin"],
  ["You miss 100% of the shots you don't take.", "Wayne Gretzky"],
  ["Do. Or do not. There is no try.", "Yoda"],
  ["The best time to plant a tree was 20 years ago. The second best time is now.", "Proverb"],
  ["Fall seven times, stand up eight.", "Japanese proverb"],
  ["Discipline is the bridge between goals and accomplishment.", "Jim Rohn"],
  ["Whatever you do, do it with all your might.", "P. T. Barnum"],
  ["We must all suffer one of two things: the pain of discipline or the pain of regret.", "Jim Rohn"],
  ["Either you run the day or the day runs you.", "Jim Rohn"],
  ["Success is the sum of small efforts, repeated day in and day out.", "Robert Collier"],
  ["A man who dares to waste one hour of time has not discovered the value of life.", "Charles Darwin"],
  ["Nothing in the world is worth having or worth doing unless it means effort, pain, difficulty.", "Theodore Roosevelt"],
  ["The credit belongs to the man who is actually in the arena.", "Theodore Roosevelt"],
  ["Action may not always bring happiness; but there is no happiness without action.", "Benjamin Disraeli"],
  ["Well begun is half done.", "Greek proverb"],
  ["I am not a product of my circumstances. I am a product of my decisions.", "Stephen R. Covey"],
  ["Begin with the end in mind.", "Stephen R. Covey"],
  ["You do not rise to the level of your goals. You fall to the level of your systems.", "James Clear"],
  ["Every action you take is a vote for the type of person you wish to become.", "James Clear"],
  ["Habits are the compound interest of self-improvement.", "James Clear"],
  ["Hard choices, easy life. Easy choices, hard life.", "Jerzy Gregorek"],
  ["The impediment to action advances action. What stands in the way becomes the way.", "Marcus Aurelius"],
  ["Waste no more time arguing about what a good man should be. Be one.", "Marcus Aurelius"],
  ["We suffer more often in imagination than in reality.", "Seneca"],
  ["It is not that we have a short time to live, but that we waste a lot of it.", "Seneca"],
  ["First say to yourself what you would be; and then do what you have to do.", "Epictetus"],
  ["No man is free who is not master of himself.", "Epictetus"],
  ["Knowing is not enough; we must apply. Willing is not enough; we must do.", "Johann Wolfgang von Goethe"],
  ["The only way to do great work is to love what you do.", "Steve Jobs"],
  ["Your time is limited, so don't waste it living someone else's life.", "Steve Jobs"],
  ["Stay hungry. Stay foolish.", "Whole Earth Catalog (quoted by Steve Jobs)"],
  ["Life is like riding a bicycle. To keep your balance you must keep moving.", "Albert Einstein"],
  ["Genius is one percent inspiration and ninety-nine percent perspiration.", "Thomas Edison"],
  ["Strength does not come from physical capacity. It comes from an indomitable will.", "Mahatma Gandhi"],
  ["An ounce of practice is worth more than tons of preaching.", "Mahatma Gandhi"],
  ["The best way out is always through.", "Robert Frost"],
  ["What you do every day matters more than what you do once in a while.", "Gretchen Rubin"],
  ["Small deeds done are better than great deeds planned.", "Peter Marshall"],
  ["A year from now you may wish you had started today.", "Karen Lamb"],
  ["Champions keep playing until they get it right.", "Billie Jean King"],
  ["Hard work beats talent when talent doesn't work hard.", "Tim Notke"],
  ["Don't watch the clock; do what it does. Keep going.", "Sam Levenson"],
  ["Inspiration is for amateurs — the rest of us just show up and get to work.", "Chuck Close"],
  ["Rome wasn't built in a day.", "Proverb"],
  ["We may encounter many defeats but we must not be defeated.", "Maya Angelou"],
  [
    "If you can't fly then run, if you can't run then walk, if you can't walk then crawl, but whatever you do you have to keep moving forward.",
    "Martin Luther King Jr.",
  ],
  ["The time is always right to do what is right.", "Martin Luther King Jr."],
  ["Perfection is not attainable, but if we chase perfection we can catch excellence.", "Vince Lombardi"],
  ["It's not whether you get knocked down; it's whether you get up.", "Vince Lombardi"],
  ["Plans are worthless, but planning is everything.", "Dwight D. Eisenhower"],
  ["Until we can manage time, we can manage nothing else.", "Peter Drucker"],
  ["Little by little, one travels far.", "Spanish proverb"],
  ["A river cuts through rock not because of its power, but because of its persistence.", "Jim Watkins"],
  ["Start where you are. Use what you have. Do what you can.", "Arthur Ashe"],
  ["Grace under pressure.", "Ernest Hemingway"],
  ["Do the thing, and you shall have the power.", "Ralph Waldo Emerson"],
  ["Write it on your heart that every day is the best day in the year.", "Ralph Waldo Emerson"],
  ["Nothing great was ever achieved without enthusiasm.", "Ralph Waldo Emerson"],
  ["Dripping water hollows out stone.", "Ovid"],
  ["People often say that motivation doesn't last. Well, neither does bathing — that's why we recommend it daily.", "Zig Ziglar"],
  ["Character consists of what you do on the third and fourth tries.", "James A. Michener"],
  ["I've failed over and over and over again in my life. And that is why I succeed.", "Michael Jordan"],
  ["I can accept failure, everyone fails at something. But I can't accept not trying.", "Michael Jordan"],
  ["Dreams don't work unless you do.", "John C. Maxwell"],
  ["You'll never change your life until you change something you do daily.", "John C. Maxwell"],
  ["He who has a why to live can bear almost any how.", "Friedrich Nietzsche"],
  ["When we are no longer able to change a situation, we are challenged to change ourselves.", "Viktor E. Frankl"],
  ["If one advances confidently in the direction of his dreams… he will meet with a success unexpected in common hours.", "Henry David Thoreau"],
  ["Concentrate all your thoughts upon the work at hand. The sun's rays do not burn until brought to a focus.", "Alexander Graham Bell"],
  ["There are no shortcuts to any place worth going.", "Beverly Sills"],
  ["You just can't beat the person who never gives up.", "Babe Ruth"],
  ["Discipline equals freedom.", "Jocko Willink"],
  ["Don't stop when you're tired. Stop when you're done.", "David Goggins"],
  ["Mastery is not a function of genius or talent. It is a function of time and intense focus applied to a particular field of knowledge.", "Robert Greene"],
  ["Be not afraid of growing slowly; be afraid only of standing still.", "Chinese proverb"],
  ["A smooth sea never made a skilled sailor.", "English proverb"],
  ["The expert in anything was once a beginner.", "Helen Hayes"],
  ["Optimism is the faith that leads to achievement. Nothing can be done without hope and confidence.", "Helen Keller"],
  ["Life is either a daring adventure or nothing at all.", "Helen Keller"],
  ["If you hear a voice within you say “you cannot paint,” then by all means paint, and that voice will be silenced.", "Vincent van Gogh"],
  ["Great things are done by a series of small things brought together.", "Vincent van Gogh"],
  ["Be so good they can't ignore you.", "Steve Martin"],
  ["Courage doesn't always roar. Sometimes courage is the quiet voice at the end of the day saying, “I will try again tomorrow.”", "Mary Anne Radmacher"],
  ["Drop by drop is the water pot filled.", "The Dhammapada"],
  ["Arise, awake, and stop not till the goal is reached.", "Swami Vivekananda"],
  ["Take up one idea. Make that one idea your life.", "Swami Vivekananda"],
  ["If you want to shine like a sun, first burn like a sun.", "A. P. J. Abdul Kalam"],
  ["You have a right to perform your prescribed duty, but you are not entitled to the fruits of action.", "Bhagavad Gita"],
  ["Show up, show up, show up, and after a while the muse shows up, too.", "Isabel Allende"],
  ["How we spend our days is, of course, how we spend our lives.", "Annie Dillard"],
  ["The scariest moment is always just before you start.", "Stephen King"],
  ["Eighty percent of success is showing up.", "Woody Allen"],
  ["Ever tried. Ever failed. No matter. Try again. Fail again. Fail better.", "Samuel Beckett"],
  ["It ain't about how hard you hit. It's about how hard you can get hit and keep moving forward.", "Rocky Balboa"],
  ["Get busy living, or get busy dying.", "The Shawshank Redemption"],
  ["One day or day one. You decide.", "Unknown"],
];

/** The quote for a calendar day. A `salt` (e.g. a person's id) gives each person a different quote on the same day. */
export function quoteFor(day: ISODate, salt = 0): Quote {
  // 37 and 13 are coprime with 100: each quote shows once per 100 days, same-author neighbours in the list never land
  // on consecutive days, and different people (salts) get different quotes on the same day.
  const n = Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000) * 37 + salt * 13;
  const [text, author] = QUOTES[((n % QUOTES.length) + QUOTES.length) % QUOTES.length];
  return { text, author };
}

// ---- Fetch and formatting ----
// Same-origin JSON fetch for the UI. 204 → undefined · 401 → /unlock · any other error throws ApiError(message, status).
// The server's messages start with the field ("name must contain…"); they're shown as sentences ("Name must contain…").
export class ApiError extends Error {
  constructor(message: string, public status = 0) {
    super(message.charAt(0).toUpperCase() + message.slice(1));
  }
}

let clockOffset = 0; // server clock − device clock, from the last response's HTTP `Date` header (1 s resolution)
/** The server's current time (UTC instant), so a wrong device clock can't move the Summit's sun. Not used for "today". */
export const serverNow = () => new Date(Date.now() + clockOffset);

export async function api<T = void>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      cache: "no-store",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your connection and try again.");
  }
  const serverDate = Date.parse(res.headers.get("date") ?? "");
  if (serverDate) clockOffset = serverDate - Date.now();
  if (res.status === 401 && path !== "/api/auth") {
    // The session is gone. A full load (not a client navigation) drops all in-memory data, and replace() keeps the
    // dead page out of history, since /unlock sends the user back to it.
    location.replace(`/unlock?next=${encodeURIComponent(location.pathname + location.search)}`);
    return new Promise<never>(() => {}); // the page is going away: never settle, so nothing flashes an error
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error || "Something went wrong. Please try again.", res.status);
  return data as T;
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");

/** Formats a 'YYYY-MM-DD' date in UTC, so the calendar day never shifts with the time zone. */
export const fmtDate = (day: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });

/** "Dec 19" */
export const shortDate = (day: string) => fmtDate(day, { month: "short", day: "numeric" });

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * `next` from /unlock?next=…, reduced to a same-origin path (no open redirect). Parsing like the browser does catches
 * "//x", "/\x", "/<tab>/x", "javascript:…"; collapsing leading slashes catches "/..//x", which resolves to the path "//x".
 */
export function safeNext(next: string | null) {
  try {
    const u = new URL(next || "/", location.origin);
    return u.origin === location.origin ? u.pathname.replace(/^\/+/, "/") + u.search + u.hash : "/";
  } catch {
    return "/";
  }
}
