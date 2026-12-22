"use client";

// Every screen, on one optional catch-all route: / (dashboard), /people/:id, /settings and /unlock; any other path is a
// 404. The root layout's Shell (components/app.tsx) frames all of them except /unlock.
import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { notFound, useParams, useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, CalendarCheck, CircleCheck, Flame, ImageOff, ImagePlus, LoaderCircle, Plus, RotateCw, Target, Trash2, TrendingUp, TriangleAlert, Trophy, UserPlus, Users, UserX } from "lucide-react";
import { Confirm, DayPanel, DeleteChallengeCopy, DeletePersonCopy, LoadingRows, NewChallenge, RecentlyDeleted, useApp, type Bin, type Row, type Tracked } from "@/components/app";
import { Calendar, Summit } from "@/components/visuals";
import { addDays, api, ApiError, challengeEnd, dayStatus, diffDays, errorMessage, fmtDate, goalDone, inChallenge, indexStats, plural, quoteFor, safeNext, shortDate as short, statsFromSubtasks, summarize, type Challenge, type ChallengeSummary, type Goal, type ISODate, type Person, type PersonData, type StatsIndex, type Subtask, type Trash } from "@/lib/shared";
import { Avatar, Badge, Button, buttonClass, Card, cardClass, cn, DayDot, Dialog, EmptyState, Field, Input, Logo, PageHeader, Pills, ProgressBar, ProgressRing, QuoteCard, Skeleton, Stat } from "@/components/ui";

// ---- Router ----
// useParams suspends while prerendering this dynamic route, hence the boundary.
export default function Page() {
  return (
    <Suspense fallback={null}>
      <Screen />
    </Suspense>
  );
}

// Next keeps visited screens alive (hidden) for Back, and useParams() always reads the current URL. So each screen keeps
// the slug it first rendered with: a hidden dashboard or settings screen stays one. (The person's id is live: PersonById.)
function Screen() {
  const { slug } = useParams<{ slug?: string[] }>();
  const [[screen, id, ...rest]] = useState(slug ?? []);
  if (!screen) return <DashboardPage />; // "/"
  if (screen === "settings" && id === undefined) return <SettingsPage />;
  if (screen === "unlock" && id === undefined) return <UnlockPage />;
  if (screen === "people" && id !== undefined && !rest.length) return <PersonById />;
  notFound();
}

// A hidden person screen follows the current URL: it resets for another person (key) and goes away off /people/:id,
// so it never keeps a stale person or an open dialog.
function PersonById() {
  const { slug } = useParams<{ slug?: string[] }>();
  const id = slug?.[0] === "people" ? slug[1] : undefined;
  return id === undefined ? null : <PersonPage key={id} id={id} />; // a new person starts from a clean slate
}

// ---- Dashboard: / ----
function DashboardPage() {
  const { today, data, error, refresh, addPerson } = useApp();
  const addButton = (
    <Button onClick={addPerson}>
      <UserPlus /> Add person
    </Button>
  );
  // A fragment, so the quote is the next child of each state's space-y-8
  const header = (
    <>
      <PageHeader
        title="Dashboard"
        description={today ? fmtDate(today, { weekday: "long", month: "long", day: "numeric" }) : "\u00a0"}
        actions={data && !data.rows.length ? undefined : addButton}
      />
      {today && <QuoteCard {...quoteFor(today)} />}
    </>
  );

  if (!data?.rows.length) {
    return (
      <div className="space-y-8">
        {header}
        {data && <EmptyState icon={<Users />} title="No one here yet" description="Add the first person to start a challenge." action={addButton} />}
        {!data && error && (
          <EmptyState
            icon={<TriangleAlert />}
            title="Couldn't load the dashboard"
            description={error}
            action={<Button variant="secondary" onClick={refresh}><RotateCw /> Try again</Button>}
          />
        )}
        {!data && !error && <DashboardSkeleton />}
      </div>
    );
  }

  const { rows, idx } = data;
  const tracked = rows.filter((r) => r.active.length);
  const top = rows
    .flatMap((r) => r.all.map((t) => ({ name: r.person.name, streak: t.s.streak })))
    .reduce((a, b) => (b.streak > a.streak ? b : a), { name: "", streak: 0 });

  return (
    <div className="animate-fade-in space-y-8">
      {header}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="People" icon={<Users />} value={rows.length} />
        <Stat label="Active challenges" icon={<Target />} value={rows.reduce((n, r) => n + r.active.length, 0)} />
        <Stat label="Done today" icon={<CircleCheck />} value={`${tracked.filter((r) => r.dot === "done").length} / ${tracked.length}`} hint="people finished today" />
        <Stat label="Top streak" icon={<Flame className="text-warning" />} value={plural(top.streak, "day")} hint={top.streak ? top.name : "No streaks yet"} />
      </div>
      <section className="space-y-4">
        <h2 className="text-sm font-semibold">
          People <span className="font-normal text-muted tabular-nums">{rows.length}</span>
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((r) => (
            <PersonCard key={r.person.id} row={r} idx={idx} today={data.today} />
          ))}
        </div>
      </section>
    </div>
  );
}

function PersonCard({ row: { person, active }, idx, today }: { row: Row; idx: StatsIndex; today: ISODate }) {
  const main = active[0];
  return (
    <Link href={`/people/${person.id}`} className={cn(cardClass, "block space-y-4 transition hover:border-border-strong hover:shadow-sm")}>
      <div className="flex items-center gap-3">
        <Avatar name={person.name} id={person.id} src={person.avatarUrl} />
        <div className="min-w-0">
          <p className="truncate font-semibold">{person.name}</p>
          <p className="text-xs text-muted">{active.length ? plural(active.length, "active challenge") : "No active challenge"}</p>
        </div>
        {main && <ProgressRing value={main.s.percent} label={`${main.c.title}: ${main.s.percent}% complete`} className="ml-auto" />}
      </div>
      {main ? <MainChallenge t={main} idx={idx} today={today} /> : <p className="text-sm text-muted">Start one →</p>}
    </Link>
  );
}

function MainChallenge({ t: { c, s }, idx, today }: { t: Tracked; idx: StatsIndex; today: ISODate }) {
  const goals = c.goals.filter((g) => goalDone(g.id, today, idx)).length;
  // Up to the last 14 days, never before the challenge started (main is active, so today is inside it).
  const from = c.startDate > addDays(today, -13) ? c.startDate : addDays(today, -13);
  const days = Array.from({ length: diffDays(from, today) + 1 }, (_, i) => dayStatus(c, addDays(from, i), idx, today));
  const count = (status: string) => days.filter((d) => d === status).length;
  const last = `Last ${plural(days.length, "day")}`;
  return (
    <>
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-sm font-medium">{c.title}</p>
          <Badge className="tabular-nums">Day {s.dayNumber} / {s.total}</Badge>
        </div>
        <div className="flex items-center justify-between gap-3 text-xs text-muted">
          <span>Today</span>
          <span className="flex min-w-0 items-center gap-2">
            {/* decorative: the goals' emojis, faded until done today */}
            <span aria-hidden className="flex gap-0.5 overflow-hidden">
              {c.goals.map((g) => g.emoji && <span key={g.id} className={goalDone(g.id, today, idx) ? undefined : "opacity-40 grayscale"}>{g.emoji}</span>)}
            </span>
            <span className="shrink-0 tabular-nums">{goals}/{c.goals.length} goals</span>
          </span>
        </div>
        <ProgressBar value={(goals / c.goals.length) * 100} label="Today's goals" />
      </div>
      <div className="space-y-2">
        <div className="flex justify-between text-xs text-muted">
          <span>{last}</span>
          <span className="flex items-center gap-1">
            <Flame className="size-3.5 text-warning" /> <span className="tabular-nums">{s.streak}</span> day streak
          </span>
        </div>
        <div role="img" aria-label={`${last}: ${count("done")} done, ${count("missed")} missed`} className="grid grid-cols-14">
          {days.map((d, i) => (
            <DayDot key={i} status={d} />
          ))}
        </div>
      </div>
    </>
  );
}

function DashboardSkeleton() {
  return (
    <>
      <p role="status" className="sr-only">Loading…</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i}>
            <Skeleton className="h-3 w-20" />
            <Skeleton className="mt-3 h-7 w-14" />
          </Card>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Card key={i} className="space-y-4">
            <div className="flex items-center gap-3">
              <Skeleton className="size-9" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-3 w-20" />
              </div>
            </div>
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-1.5 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </Card>
        ))}
      </div>
    </>
  );
}

// ---- Person: /people/:id ----
const byStart = (a: Challenge, b: Challenge) => b.startDate.localeCompare(a.startDate) || b.id - a.id; // same order as the API

function PersonPage({ id }: { id: string }) {
  const { today, refresh } = useApp();
  const [data, setData] = useState<PersonData | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [challengeId, setChallengeId] = useState<number | null>(null);
  const [picked, setPicked] = useState<{ challengeId: number; day: ISODate } | null>(null);
  const [dialog, setDialog] = useState<"new" | "delete-challenge" | null>(null);
  const close = () => setDialog(null);

  const load = useCallback(() => api<PersonData>(`/api/people/${id}`).then(setData, setError), [id]);
  useEffect(() => {
    load();
  }, [load]);

  if (error && !data) {
    const missing = error.status === 404 || error.status === 400;
    return (
      <EmptyState
        className="animate-fade-in"
        icon={missing ? <UserX /> : <TriangleAlert />}
        title={missing ? "Person not found" : "Couldn't load this page"}
        description={missing ? "They may have been deleted. Everyone else is on the dashboard." : error.message}
        action={
          missing ? (
            <Link href="/" className={buttonClass("secondary")}><ArrowLeft /> Back to dashboard</Link>
          ) : (
            <Button variant="secondary" onClick={() => { setError(null); load(); }}><RotateCw /> Try again</Button>
          )
        }
      />
    );
  }
  if (!data || !today) return <PersonSkeleton />;

  const { person, challenges, subtasks } = data;
  const idx = indexStats(statsFromSubtasks(subtasks));
  const challenge = challenges.find((c) => c.id === challengeId) ?? challenges.find((c) => inChallenge(c, today)) ?? challenges[0];
  const summary = challenge && summarize(challenge, idx, today);
  // The picked day, else today if it's in the challenge, otherwise the nearest challenge day.
  let day = today;
  if (challenge && picked?.challengeId === challenge.id) day = picked.day;
  else if (challenge && today < challenge.startDate) day = challenge.startDate;
  else if (challenge && today > challengeEnd(challenge)) day = challengeEnd(challenge);
  const setSubtasks = (update: (list: Subtask[]) => Subtask[]) => setData((d) => d && { ...d, subtasks: update(d.subtasks) });
  const setGoal = (goal: Goal) =>
    setData((d) => d && { ...d, challenges: d.challenges.map((c) => (c.id === goal.challengeId ? { ...c, goals: c.goals.map((g) => (g.id === goal.id ? goal : g)) } : c)) });
  const pillOrder = [...challenges].sort((a, b) => Number(inChallenge(b, today)) - Number(inChallenge(a, today))); // active first
  const pillHint = (c: Challenge) =>
    inChallenge(c, today) ? `Day ${summarize(c, idx, today).dayNumber}/${c.days}` : today > challengeEnd(c) ? "Ended" : `Starts ${short(c.startDate)}`;
  const newButton = (
    <Button onClick={() => setDialog("new")}>
      <Plus /> New challenge
    </Button>
  );

  return (
    <div className="animate-fade-in space-y-8">
      <PageHeader
        leading={<Avatar name={person.name} id={person.id} src={person.avatarUrl} size="lg" />}
        title={person.name}
        description={challenge ? `${short(challenge.startDate)} – ${short(challengeEnd(challenge))} · ${plural(challenge.days, "day")}` : "No challenges yet"}
        actions={newButton}
      />
      {/* The hero: where the climb stands, visible without scrolling. Keyed so a challenge switch doesn't glide. */}
      {challenge && summary && <Summit key={challenge.id} {...summary} />}
      <QuoteCard {...quoteFor(today, person.id)} />

      {!challenge || !summary ? (
        <EmptyState icon={<Target />} title="No challenges yet" description="Start a 30, 75 or 100 day challenge." action={newButton} />
      ) : (
        <>
          {challenges.length > 1 && (
            // wrapped: Pills' own -m-1 would cancel the space-y margin
            <div>
              <Pills
                label="Challenges"
                value={challenge.id}
                onChange={setChallengeId}
                options={pillOrder.map((c) => ({
                  value: c.id,
                  label: (
                    <>
                      <span title={c.title} className="max-w-32 truncate sm:max-w-48">{c.title}</span>
                      <span className="font-normal tabular-nums opacity-60">{pillHint(c)}</span>
                    </>
                  ),
                }))}
              />
            </div>
          )}
          <PersonStats s={summary} />
          {/* The calendar paper keeps its own height (self-start); the day panel card fills the row beside it. */}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-5">
            <div className="space-y-3 md:self-start xl:col-span-2">
              <Calendar
                key={challenge.id}
                challenge={challenge}
                idx={idx}
                today={today}
                selected={day}
                onSelect={(d) => setPicked({ challengeId: challenge.id, day: d })}
                onDelete={() => setDialog("delete-challenge")}
              />
            </div>
            <Card className="xl:col-span-3">
              <DayPanel challenge={challenge} day={day} today={today} idx={idx} subtasks={subtasks} setSubtasks={setSubtasks} setGoal={setGoal} onSaved={refresh} onStale={load} />
            </Card>
          </div>
        </>
      )}

      <Dialog open={dialog === "new"} onClose={close} title="New challenge">
        <NewChallenge
          personId={person.id}
          today={today}
          onCancel={close}
          onCreated={(c) => {
            setData((d) => d && { ...d, challenges: [c, ...d.challenges].sort(byStart) });
            setChallengeId(c.id);
            close();
            refresh();
          }}
        />
      </Dialog>
      {challenge && (
        <Dialog open={dialog === "delete-challenge"} onClose={close} title="Delete challenge">
          <Confirm
            action="Delete challenge"
            onCancel={close}
            onConfirm={async () => {
              await api(`/api/challenges/${challenge.id}`, "DELETE");
              setData((d) => d && { ...d, challenges: d.challenges.filter((c) => c.id !== challenge.id) });
              setChallengeId(null);
              close();
              refresh();
            }}
          >
            <DeleteChallengeCopy title={challenge.title} />
          </Confirm>
        </Dialog>
      )}
    </div>
  );
}

/** The stat tiles: progress, the live streak (it glows from 3 days), the record, and the share of past days on track. */
function PersonStats({ s }: { s: ChallengeSummary }) {
  const days = (n: number) => (n === 1 ? "day" : "days");
  const record = s.best > 0 && s.streak === s.best, past = s.done + s.missed;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Progress" icon={<TrendingUp />} tone={s.percent >= 100 ? "success" : "accent"} highlight={s.percent >= 100}
        value={s.percent} unit="%" progress={s.percent} hint={`${s.done} of ${plural(s.total, "day")}`} />
      <Stat label="Current streak" icon={<Flame />} tone={s.streak ? "warning" : "neutral"} highlight={s.streak >= 3} value={s.streak} unit={days(s.streak)}
        hint={!s.streak ? "Finish today to start one" : record ? <span className="font-medium text-warning">🔥 New record!</span> : `Best is ${s.best} · ${s.best - s.streak + 1} to beat it`} />
      <Stat label="Best streak" icon={<Trophy />} tone={record ? "success" : "accent"} value={s.best} unit={days(s.best)}
        visual={record && <Badge tone="success" className="max-sm:hidden">Record</Badge>} hint={!s.best ? "No streak yet" : record ? "Set by this run" : "Your longest run"} />
      <Stat label="On track" icon={<CalendarCheck />} tone="success" value={past ? Math.round((s.done / past) * 100) : "–"} unit={past ? "%" : undefined}
        progress={past ? (s.done / past) * 100 : undefined} hint={s.missed ? plural(s.missed, "missed day") : "No missed days"} />
    </div>
  );
}

function PersonSkeleton() {
  return (
    <div className="space-y-8">
      <p role="status" className="sr-only">Loading…</p>
      <div className="flex items-center gap-4">
        <Skeleton className="size-12" />
        <div className="space-y-2">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-4 w-56" />
        </div>
      </div>
      <Skeleton className="h-44 rounded-2xl sm:h-48 lg:h-52" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} className="space-y-3">
            <div className="flex items-center gap-2">
              <Skeleton className="size-7" />
              <Skeleton className="h-3 w-16" />
            </div>
            <Skeleton className="h-8 w-16" />
            <Skeleton className="h-3 w-24" />
          </Card>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-5">
        <Card className="space-y-4 md:self-start xl:col-span-2">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="aspect-square w-full" />
        </Card>
        <Card className="space-y-4 xl:col-span-3">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-10 w-full" />
        </Card>
      </div>
    </div>
  );
}

// ---- Settings: /settings ----
// Manage the people who share this space. An add shows its row at once; a delete asks first; a new or removed
// photo shows at once everywhere. All of them update the sidebar. Deletes are soft: "Recently deleted" brings people and
// challenges back for 30 days.

let tempId = 0; // rows being added get negative ids until the server answers

function SettingsPage() {
  const { today, data, error, refresh, update } = useApp();
  const [name, setName] = useState("");
  const [addError, setAddError] = useState("");
  const [adding, setAdding] = useState<{ id: number; name: string }[]>([]);
  const [doomed, setDoomed] = useState<Row | null>(null);
  const [bin, setBin] = useState<Bin | null>(null);
  const [binError, setBinError] = useState("");
  const loadBin = useCallback(
    () =>
      api<Trash>("/api/trash").then(
        (trash) => {
          setBin({ trash, at: Date.now() });
          setBinError("");
        },
        (e) => setBinError(errorMessage(e)),
      ),
    [],
  );
  useEffect(() => {
    refresh(); // the list may have changed on another device since the shell loaded it
    loadBin();
  }, [refresh, loadBin]);

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setAddError("Enter a name.");
    const temp = { id: --tempId, name: trimmed };
    setName("");
    setAddError("");
    setAdding((list) => [...list, temp]);
    try {
      const person = await api<Person>("/api/people", "POST", { name: trimmed });
      update((o) => ({ ...o, people: [...o.people, person] }));
      refresh();
    } catch (err) {
      setName((n) => n || trimmed); // give the name back, unless a new one is being typed
      setAddError(errorMessage(err));
    }
    setAdding((list) => list.filter((x) => x !== temp));
  }

  async function remove({ id }: Person) {
    // Already gone (deleted on another device) counts as done.
    await api(`/api/people/${id}`, "DELETE").catch((e) => {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
    });
    update((o) => ({ ...o, people: o.people.filter((p) => p.id !== id), challenges: o.challenges.filter((c) => c.personId !== id) }));
    setDoomed(null);
    refresh();
    loadBin();
  }

  const added = (p: Person) => {
    const d = new Date(p.createdAt);
    return `added ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: String(d.getFullYear()) === today?.slice(0, 4) ? undefined : "numeric" })}`;
  };
  const count = data && data.rows.length + adding.length;

  return (
    <div className="max-w-3xl animate-fade-in space-y-8">
      <PageHeader title="Settings" description="Add or remove the people who share this space, and set their photos." />
      <Card className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold">
            People {count != null && <span className="font-normal text-muted tabular-nums">{count}</span>}
          </h2>
          <p className="mt-0.5 text-xs text-muted">Everyone with the key can see and edit every person. Photos can be PNG, JPEG or WebP, up to 10 MB.</p>
        </div>
        <form className="flex items-start gap-2" onSubmit={add}>
          <div className="min-w-0 flex-1">
            <Input
              maxLength={60}
              placeholder="Add a person…"
              aria-label="Name"
              autoComplete="off"
              value={name}
              aria-invalid={!!addError || undefined}
              aria-describedby={addError ? "add-error" : undefined}
              onChange={(e) => {
                setName(e.target.value);
                setAddError("");
              }}
            />
            {addError && <p id="add-error" role="alert" className="mt-1.5 text-sm text-danger">{addError}</p>}
          </div>
          <Button type="submit">
            <UserPlus /> Add
          </Button>
        </form>

        {data ? (
          count ? (
            <ul className="divide-y">
              {data.rows.map((row) => (
                <PersonRow key={row.person.id} row={row} caption={`${plural(row.all.length, "challenge")} · ${added(row.person)}`} onDelete={() => setDoomed(row)} />
              ))}
              {adding.map((p) => (
                <li key={p.id} className="flex items-center gap-3 py-3 opacity-60 last:pb-0">
                  <Avatar name={p.name} id={0} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{p.name}</p>
                    <p className="text-xs text-muted">Adding…</p>
                  </div>
                  <div className="flex items-center">
                    <Button variant="ghost" size="sm" className={narrowIcon} aria-label={`Add photo for ${p.name}`} disabled>
                      <ImagePlus /> <span className="max-sm:hidden">Add photo</span>
                    </Button>
                    <Button variant="ghost" size="icon" aria-label={`Delete ${p.name}`} disabled>
                      <Trash2 />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Users />} title="No one here yet" description="Add the first person above to start a challenge." />
          )
        ) : error ? (
          <EmptyState
            icon={<TriangleAlert />}
            title="Couldn't load people"
            description={error}
            action={<Button variant="secondary" onClick={refresh}><RotateCw /> Try again</Button>}
          />
        ) : (
          <LoadingRows label="Loading people" />
        )}
      </Card>

      <RecentlyDeleted bin={bin} error={binError} reload={loadBin} onRestored={refresh} />

      <Dialog open={!!doomed} onClose={() => setDoomed(null)} title="Delete person">
        {doomed && (
          <Confirm action="Delete person" onCancel={() => setDoomed(null)} onConfirm={() => remove(doomed.person)}>
            <DeletePersonCopy name={doomed.person.name} challenges={doomed.all.length} />
          </Confirm>
        )}
      </Dialog>
    </div>
  );
}

const narrowIcon = "max-sm:size-9 max-sm:px-0"; // photo buttons drop their text below sm and match the icon buttons

// A person with their photo controls. A new photo is cropped and encoded here, shown at once (sidebar and dashboard
// too), then swapped for the server's copy; a failure puts the old one back and says why under the row.
function PersonRow({ row: { person }, caption, onDelete }: { row: Row; caption: string; onDelete: () => void }) {
  const { update, refresh } = useApp();
  const { id, name, avatarUrl } = person;
  const file = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Shows `to` everywhere, unless the photo has moved on from `from` since (a newer change, or a refresh).
  const swap = (from: string | null, to: string | null) =>
    update((o) => ({ ...o, people: o.people.map((p) => (p.id === id && p.avatarUrl === from ? { ...p, avatarUrl: to } : p)) }));

  async function save(next: string | null, request: () => Promise<Person>) {
    swap(avatarUrl, next);
    try {
      swap(next, (await request()).avatarUrl);
      refresh();
    } catch (e) {
      swap(next, avatarUrl);
      setError(errorMessage(e));
    }
    setBusy(false);
  }

  async function upload(chosen: File | undefined) {
    if (!chosen || busy) return;
    setError("");
    setBusy(true);
    try {
      const image = await squarePhoto(chosen);
      await save(image, () => api<Person>(`/api/people/${id}/avatar`, "PUT", { image }));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  function remove() {
    setError("");
    setBusy(true);
    pick.current?.focus(); // this button is about to go
    save(null, () => api<Person>(`/api/people/${id}/avatar`, "DELETE"));
  }

  return (
    <li className="py-3 last:pb-0">
      <div className="flex items-center gap-3">
        <Avatar name={name} id={id} src={avatarUrl} />
        <div className="min-w-0 flex-1">
          <Link href={`/people/${id}`} className="block truncate font-medium hover:underline">{name}</Link>
          <p className="text-xs text-muted tabular-nums">{caption}</p>
        </div>
        <input
          ref={file}
          type="file"
          accept={PHOTO_TYPES.join(",")}
          hidden
          onChange={(e) => {
            upload(e.currentTarget.files?.[0]);
            e.currentTarget.value = ""; // so picking the same file again still counts
          }}
        />
        {/* Ghost buttons side by side, no gap: their own padding spaces them, which leaves the name more room. */}
        <div className="flex items-center">
          {/* Not disabled while busy, so keyboard focus stays put; a second pick waits for the first. */}
          <Button ref={pick} variant="ghost" size="sm" className={narrowIcon} aria-label={`${avatarUrl ? "Change" : "Add"} photo for ${name}`} aria-busy={busy || undefined} onClick={() => busy || file.current?.click()}>
            {busy ? <LoaderCircle className="animate-spin" /> : <ImagePlus />} <span className="max-sm:hidden">{avatarUrl ? "Change photo" : "Add photo"}</span>
          </Button>
          {avatarUrl && (
            <Button variant="ghost" size="sm" className={narrowIcon} aria-label={`Remove photo for ${name}`} disabled={busy} onClick={remove}>
              <ImageOff /> <span className="max-sm:hidden">Remove photo</span>
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label={`Delete ${name}`} onClick={onDelete}>
            <Trash2 />
          </Button>
        </div>
      </div>
      {error && <p role="alert" className="mt-2 pl-12 text-sm text-danger">{error}</p>}
    </li>
  );
}

const PHOTO_TYPES = ["image/png", "image/jpeg", "image/webp"];
const SIDE = 256;

// A 256×256 centre-cropped square, re-encoded (which also drops EXIF metadata such as GPS) as WebP, or as JPEG where the
// browser can't encode WebP, at the best of three qualities whose data URL stays under about 90 KB (the server takes 100 KB).
async function squarePhoto(file: File) {
  if (!PHOTO_TYPES.includes(file.type)) throw new Error("Choose a PNG, JPEG or WebP image.");
  if (file.size > 10 * 1024 * 1024) throw new Error("That image is over 10 MB. Choose a smaller one.");
  const img = await decode(file).catch(() => {
    throw new Error("Couldn't read that image. Try another one.");
  });
  const crop = Math.min(img.width, img.height);
  const canvas = Object.assign(document.createElement("canvas"), { width: SIDE, height: SIDE });
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, (img.width - crop) / 2, (img.height - crop) / 2, crop, crop, 0, 0, SIDE, SIDE);
  if ("close" in img) img.close();
  let url = "";
  for (const quality of [0.85, 0.7, 0.55]) {
    url = canvas.toDataURL("image/webp", quality);
    if (!url.startsWith("data:image/webp")) {
      ctx.globalCompositeOperation = "destination-over"; // JPEG has no transparency: white behind the photo, not black
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, SIDE, SIDE);
      url = canvas.toDataURL("image/jpeg", quality);
    }
    if (url.length < 90 * 1024) break;
  }
  return url;
}

// createImageBitmap (which applies EXIF orientation), else an <img> on an object URL.
async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file);
  } catch {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    try {
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(img.src);
    }
  }
}

// ---- Unlock: /unlock ----
function UnlockPage() {
  const router = useRouter();
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!key.trim()) return setError("Enter the secret key.");
    setBusy(true);
    setError("");
    try {
      await api("/api/auth", "POST", { key });
      router.replace(safeNext(new URLSearchParams(location.search).get("next")));
    } catch (err) {
      // 429 ("Too many attempts…") and 401 ("Wrong key") read fine as they are; 503 means APP_SECRET isn't set.
      setError(err instanceof ApiError && err.status === 503 ? "This server isn't set up yet. Ask whoever runs it to set the secret key." : errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <Card className="w-full max-w-sm animate-fade-in">
        <Logo className="size-10" />
        <h1 className="mt-4 text-xl font-semibold tracking-tight">Welcome to Ticklist</h1>
        <p className="text-sm text-muted">Enter the shared secret key to continue.</p>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <Field label="Secret key" error={error}>
            <Input
              type="password"
              autoFocus
              autoComplete="current-password"
              value={key}
              aria-invalid={!!error || undefined}
              onChange={(e) => {
                setKey(e.target.value);
                setError("");
              }}
            />
          </Field>
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            Unlock <ArrowRight />
          </Button>
        </form>
        <p className="mt-6 text-center text-xs text-muted">No account needed. Anyone with the key can view and edit.</p>
      </Card>
    </main>
  );
}
