"use client";

// The app around the screens: the frame the root layout puts every page in, the shell (data, sidebar, drawer), and the
// pieces of the person and settings pages that save data: the day panel, the new-challenge form, the delete confirms and
// the Recently deleted list.
import { createContext, Suspense, use, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArchiveRestore, Circle, CircleCheck, LayoutDashboard, Lock, Menu, Plus, Repeat, RotateCcw, RotateCw, Settings, Target, TriangleAlert, X } from "lucide-react";
import { addDays, api, ApiError, DAY_START_HOUR, dayStatus, diffDays, errorMessage, fmtDate, goalDone, indexStats, plural, shortDate, statsFromSubtasks, summarize, todayISO, type Challenge, type ChallengeSummary, type DayStatus, type Goal, type ISODate, type Overview, type Person, type StatsIndex, type Subtask, type Trash } from "@/lib/shared";
import { bounce, celebrate, pop } from "@/components/visuals";
import { Avatar, Badge, Button, Card, Checkbox, cn, DayDot, dayMeta, Dialog, EmojiPicker, EmptyState, Field, Input, Logo, Pills, ProgressBar, Skeleton } from "@/components/ui";

// ---- Frame ----
// The root layout puts every page in this. The shell frames the screens at /, /settings and /people/:id and stays mounted
// while moving between them (they're all one catch-all route, whose page remounts on every navigation); /unlock and the
// 404 page render bare. usePathname suspends while prerendering the catch-all route, so the static shell is empty and
// the screen renders as soon as the path is known.
const FRAMED = /^\/(?:settings|people\/[^/]+)?$/;

export function Shell({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Frame>{children}</Frame>
    </Suspense>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return FRAMED.test(usePathname()) ? <AppShell>{children}</AppShell> : children;
}

// ---- Shell ----
// App shell: loads GET /api/people once and shares it (plus "today") through context; sidebar, mobile drawer, add-person dialog.

export type Tracked = { c: Challenge; s: ChallengeSummary };
export type Row = { person: Person; all: Tracked[]; active: Tracked[]; dot?: DayStatus };
type App = {
  today: ISODate | null; // null on the server: "today" is always the browser's local date
  lateNight: boolean; // past midnight but before DAY_START_HOUR: "today" is still yesterday's date
  data: { rows: Row[]; idx: StatsIndex; today: ISODate } | null; // null until the first load
  error: string | null;
  refresh: () => Promise<void>;
  update: (change: (o: Overview) => Overview) => void; // merge a saved change at once, before refresh() confirms it
  addPerson: () => void;
};

const AppContext = createContext<App | null>(null);
export const useApp = () => use(AppContext)!;

// Re-read the date every minute and on focus, so a tab left open overnight rolls over to the new day.
function subscribe(onChange: () => void) {
  const timer = setInterval(onChange, 60_000);
  window.addEventListener("focus", onChange);
  return () => {
    clearInterval(timer);
    window.removeEventListener("focus", onChange);
  };
}

const isLateNight = () => new Date().getHours() < DAY_START_HOUR;

function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const today = useSyncExternalStore(subscribe, todayISO, () => null);
  const lateNight = useSyncExternalStore(subscribe, isLateNight, () => false);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState(false);
  const seq = useRef(0);

  const refresh = useCallback(() => {
    const n = ++seq.current; // ignore responses that arrive after a newer request
    return api<Overview>("/api/people").then(
      (o) => {
        if (n !== seq.current) return;
        setOverview(o);
        setError(null);
      },
      (e) => {
        if (n === seq.current) setError(errorMessage(e));
      },
    );
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const app = useMemo<App>(() => {
    let data: App["data"] = null;
    if (overview && today) {
      const idx = indexStats(overview.stats);
      const rows = overview.people.map((person) => {
        const all = overview.challenges.filter((c) => c.personId === person.id).map((c) => ({ c, s: summarize(c, idx, today) }));
        const active = all.filter((t) => t.s.active);
        const dot: DayStatus | undefined = active.length ? (active.every((t) => t.s.todayStatus === "done") ? "done" : "today") : undefined;
        return { person, all, active, dot };
      });
      data = { rows, idx, today };
    }
    return { today, lateNight, data, error, refresh, update: (change) => setOverview((o) => o && change(o)), addPerson: () => setAdding(true) };
  }, [overview, today, lateNight, error, refresh]);

  function added(p: Person) {
    setAdding(false);
    setOverview((o) => o && { ...o, people: [...o.people, p] });
    refresh();
    router.push(`/people/${p.id}`);
  }

  return (
    <AppContext value={app}>
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-64 flex-col border-r bg-surface lg:flex">
        <Sidebar onAdd={() => setAdding(true)} />
      </aside>
      <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur lg:hidden">
        <Button variant="ghost" size="icon" aria-label="Open menu" className="-ml-2" onClick={() => setMenu(true)}>
          <Menu />
        </Button>
        <Logo className="size-7" />
        <span className="font-semibold">Ticklist</span>
      </header>
      <Dialog open={menu} onClose={() => setMenu(false)} title="Menu" side="left">
        <Sidebar
          onClose={() => setMenu(false)}
          onAdd={() => {
            setMenu(false);
            setAdding(true);
          }}
        />
      </Dialog>
      <main className="lg:pl-64">
        <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-10">{children}</div>
      </main>
      <Dialog open={adding} onClose={() => setAdding(false)} title="Add person">
        <AddPerson onCancel={() => setAdding(false)} onAdded={added} />
      </Dialog>
    </AppContext>
  );
}

const rowClass = "flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-sm [&_svg]:size-4 [&_svg]:shrink-0";
const idleClass = "text-muted hover:bg-subtle hover:text-foreground";

// onClose is set only in the mobile drawer: its X button and every link close it.
function Sidebar({ onAdd, onClose }: { onAdd: () => void; onClose?: () => void }) {
  const [locking, setLocking] = useState(false);
  const [lockError, setLockError] = useState("");
  async function lock() {
    setLocking(true);
    try {
      await api("/api/auth", "DELETE");
      location.replace("/unlock"); // a full load also drops every bit of in-memory data
    } catch (e) {
      setLockError(errorMessage(e));
      setLocking(false);
    }
  }
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center gap-2 px-4">
        <Logo className="size-7" />
        <span className="font-semibold">Ticklist</span>
        {onClose && (
          <Button variant="ghost" size="icon-sm" aria-label="Close menu" className="ml-auto" onClick={onClose}>
            <X />
          </Button>
        )}
      </div>
      <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {/* usePathname suspends while prerendering /people/[id]: the fallback is the same list without an active row */}
        <Suspense fallback={<NavLinks pathname={null} onNavigate={onClose} />}>
          <ActiveNavLinks onNavigate={onClose} />
        </Suspense>
        <button type="button" className={cn(rowClass, idleClass)} onClick={onAdd}>
          <Plus /> Add person
        </button>
      </nav>
      <div className="mt-auto border-t p-3">
        {lockError && <p role="alert" className="mb-2 px-2 text-sm text-danger">{lockError}</p>}
        <Button variant="ghost" className="w-full" loading={locking} onClick={lock}>
          <Lock /> Lock
        </Button>
      </div>
    </div>
  );
}

function ActiveNavLinks({ onNavigate }: { onNavigate?: () => void }) {
  return <NavLinks pathname={usePathname()} onNavigate={onNavigate} />;
}

function NavLinks({ pathname, onNavigate }: { pathname: string | null; onNavigate?: () => void }) {
  const { data, error } = useApp();
  const link = (href: string, children: ReactNode) => {
    const active = pathname === href;
    return (
      <Link
        key={href}
        href={href}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={cn(rowClass, active ? "bg-subtle font-medium text-foreground" : idleClass)}
      >
        {children}
      </Link>
    );
  };
  return (
    <>
      {link("/", <><LayoutDashboard /> Dashboard</>)}
      {link("/settings", <><Settings /> Settings</>)}
      <p className="px-2 pt-6 pb-2 text-xs font-medium text-muted">People</p>
      {data
        ? data.rows.map(({ person, dot }) =>
            link(
              `/people/${person.id}`,
              <>
                <Avatar name={person.name} id={person.id} src={person.avatarUrl} size="sm" />
                <span className="truncate">{person.name}</span>
                {dot && <DayDot status={dot} className="ml-auto" />}
                {dot && <span className="sr-only">{dot === "done" ? ", done today" : ", not done today"}</span>}
              </>,
            ),
          )
        : error
          ? <p className="px-2 py-2 text-xs text-muted">Couldn&apos;t load people.</p>
          : [0, 1].map((i) => (
              <div key={i} className="flex h-9 items-center gap-2.5 px-2">
                <Skeleton className="size-6" />
                <Skeleton className="h-3 w-24" />
              </div>
            ))}
    </>
  );
}

function AddPerson({ onCancel, onAdded }: { onCancel: () => void; onAdded: (p: Person) => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!name.trim()) return setError("Enter a name.");
    setBusy(true);
    try {
      onAdded(await api<Person>("/api/people", "POST", { name: name.trim() }));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <Field label="Name" error={error}>
        <Input
          autoFocus
          maxLength={60}
          placeholder="e.g. Alex"
          value={name}
          aria-invalid={!!error || undefined}
          onChange={(e) => {
            setName(e.target.value);
            setError("");
          }}
        />
      </Field>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" loading={busy}>Add</Button>
      </div>
    </form>
  );
}

// ---- Day panel ----
// The selected day: each goal with its subtasks. Add, toggle, delete and emoji changes are optimistic and roll back with
// an inline error. A completing tick cheers (DESIGN.md), and "Repeat yesterday" copies a goal's latest earlier day.

let tempId = 0; // optimistic rows get negative ids (and are disabled) until the server answers
const MAX_SUBTASKS = 20; // per goal and day, as the server enforces

// Put a row back where it was: rows are ordered by id, and pending (negative) ones sit at the end.
const restore = (list: Subtask[], s: Subtask) => {
  const i = list.findIndex((x) => x.id < 0 || x.id > s.id);
  return i < 0 ? [...list, s] : [...list.slice(0, i), s, ...list.slice(i)];
};

type DayPanelProps = {
  challenge: Challenge;
  day: ISODate;
  today: ISODate;
  idx: StatsIndex;
  subtasks: Subtask[];
  setSubtasks: (update: (list: Subtask[]) => Subtask[]) => void;
  setGoal: (goal: Goal) => void;
  onSaved: () => void;
  onStale: () => void; // the server disagrees with what's shown: re-fetch
};

export function DayPanel({ challenge, day, today, idx, subtasks, setSubtasks, setGoal, onSaved, onStale }: DayPanelProps) {
  const { lateNight } = useApp();
  const [error, setError] = useState<{ goalId: number; message: string } | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string | null>>({}); // the emoji for each goal's next subtask
  const [repeating, setRepeating] = useState<number[]>([]); // goals with a repeat in flight
  // Per goal: the latest emoji change issued, how many are in flight, and the last value the server confirmed.
  const emojiReqs = useRef(new Map<number, { seq: number; pending: number; server: string | null }>());
  const status = dayStatus(challenge, day, idx, today);
  const future = day > today; // plan ahead: add and delete, but ticking waits for the day itself
  const isGoalDone = (goalId: number) => !future && goalDone(goalId, day, idx); // a future day can't be complete yet
  const goalsDone = challenge.goals.filter((g) => isGoalDone(g.id)).length;

  async function mutate(goalId: number, optimistic: () => void, request: () => Promise<unknown>, rollback: () => void) {
    setError(null);
    optimistic();
    try {
      await request();
      onSaved();
    } catch (e) {
      rollback();
      setError({ goalId, message: errorMessage(e) });
    }
  }

  function add(e: FormEvent<HTMLFormElement>, goalId: number) {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem("title") as HTMLInputElement;
    const title = input.value.trim();
    if (!title) return;
    const emoji = drafts[goalId] ?? null;
    input.value = "";
    setDrafts((d) => ({ ...d, [goalId]: null }));
    const temp: Subtask = { id: --tempId, goalId, day, title, emoji, done: false };
    mutate(
      goalId,
      () => setSubtasks((l) => [...l, temp]),
      async () => {
        const saved = await api<Subtask>("/api/subtasks", "POST", { goalId, day, title, emoji });
        setSubtasks((l) => l.map((s) => (s.id === temp.id ? saved : s)));
      },
      () => {
        setSubtasks((l) => l.filter((s) => s.id !== temp.id));
        // Give back what was typed, unless something new has been started since.
        if (!input.value) input.value = title;
        setDrafts((d) => ({ ...d, [goalId]: d[goalId] ?? emoji }));
      },
    );
  }

  function toggle(s: Subtask, box: HTMLInputElement) {
    if (!s.done) cheer(s, box);
    mutate(
      s.goalId,
      () => setSubtasks((l) => l.map((x) => (x.id === s.id ? { ...x, done: !s.done } : x))),
      () => api(`/api/subtasks/${s.id}`, "PATCH", { done: !s.done }),
      () => setSubtasks((l) => l.map((x) => (x.id === s.id ? { ...x, done: s.done } : x))),
    );
  }

  // Only from the user's own false → true tick, decided before the optimistic update. The tiers stack.
  function cheer(s: Subtask, box: HTMLInputElement) {
    const after = indexStats(statsFromSubtasks(subtasks.map((x) => (x.id === s.id ? { ...x, done: true } : x))));
    pop(box);
    if (!goalDone(s.goalId, day, idx) && goalDone(s.goalId, day, after)) bounce(document.querySelector(`[data-cheer="${s.goalId}"]`));
    if (status !== "done" && dayStatus(challenge, day, after, today) === "done") {
      celebrate(box, summarize(challenge, after, today).done === challenge.days ? "Challenge complete. Summit reached!" : undefined);
    }
  }

  const remove = (s: Subtask) =>
    mutate(
      s.goalId,
      () => setSubtasks((l) => l.filter((x) => x.id !== s.id)),
      () => api(`/api/subtasks/${s.id}`, "DELETE"),
      () => setSubtasks((l) => restore(l, s)),
    );

  // Overlapping changes: only the latest one may roll back or report, and once none is in flight, show what the server has.
  async function setEmoji(g: Goal, emoji: string | null) {
    if (emoji === g.emoji) return;
    const reqs = emojiReqs.current;
    const r = reqs.get(g.id) ?? { seq: 0, pending: 0, server: g.emoji };
    reqs.set(g.id, r);
    const n = ++r.seq;
    r.pending++;
    setError(null);
    setGoal({ ...g, emoji });
    try {
      await api(`/api/goals/${g.id}`, "PATCH", { emoji });
      r.server = emoji;
      onSaved();
    } catch (e) {
      if (n === r.seq) {
        setGoal({ ...g, emoji: r.server });
        setError({ goalId: g.id, message: errorMessage(e) });
      }
    }
    if (--r.pending === 0) {
      reqs.delete(g.id);
      setGoal({ ...g, emoji: r.server });
    }
  }

  async function repeat(g: Goal) {
    setError(null);
    setRepeating((r) => [...r, g.id]);
    try {
      const copies = await api<Subtask[]>(`/api/goals/${g.id}/repeat`, "POST", { day });
      setSubtasks((l) => [...l, ...copies.filter((c) => !l.some((s) => s.id === c.id))]);
      onSaved();
    } catch (e) {
      setError({ goalId: g.id, message: errorMessage(e) });
      if (e instanceof ApiError && e.status === 409) onStale(); // e.g. another device filled the day first
    }
    setRepeating((r) => r.filter((id) => id !== g.id));
  }

  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="font-semibold">{fmtDate(day, { weekday: "long", month: "long", day: "numeric" })}</h2>
          <Badge tone={dayMeta[status].tone}>{dayMeta[status].label}</Badge>
        </div>
        <p className="mt-0.5 text-xs text-muted tabular-nums">
          Day {diffDays(challenge.startDate, day) + 1} of {challenge.days} · {goalsDone}/{challenge.goals.length} goals
        </p>
      </div>
      {status === "done" && (
        <p className="flex animate-fade-in items-center gap-2 rounded-xl bg-success-soft px-3 py-2 text-sm font-medium text-success">
          <CircleCheck className="size-4 shrink-0" /> Day complete. Nice work!
        </p>
      )}
      {future && status !== "outside" && <p className="text-sm text-muted">Planned. You can tick these off on the day.</p>}
      {lateNight && day === today && status === "today" && (
        <p className="text-sm text-muted">
          It&apos;s past midnight. You have until {DAY_START_HOUR}:00 AM to finish {fmtDate(today, { weekday: "long" })}.
        </p>
      )}
      {status === "outside" ? (
        <p className="text-sm text-muted">This day isn&apos;t part of the challenge.</p>
      ) : (
        <ul className="divide-y">
          {challenge.goals.map((g) => {
            const list = subtasks.filter((s) => s.goalId === g.id && s.day === day);
            const done = list.filter((s) => s.done).length;
            // Repeat source: the goal's latest earlier day with subtasks (only offered while this day has none).
            const earlier = list.length ? [] : subtasks.filter((s) => s.goalId === g.id && s.day < day);
            const from = earlier.reduce((m, s) => (s.day > m ? s.day : m), "");
            const copies = earlier.filter((s) => s.day === from).length;
            return (
              <li key={g.id} className="py-4 first:pt-0 last:pb-0">
                <div className="flex items-center gap-2">
                  <span data-cheer={g.id} className="flex items-center gap-2">
                    {isGoalDone(g.id) ? <CircleCheck className="size-4 shrink-0 text-success" /> : <Circle className="size-4 shrink-0 text-muted" />}
                    <EmojiPicker size="sm" value={g.emoji} label={`Emoji for ${g.title}`} onChange={(emoji) => setEmoji(g, emoji)} />
                  </span>
                  <h3 className="min-w-0 flex-1 font-medium wrap-anywhere">{g.title}</h3>
                  <span className="text-xs text-muted tabular-nums">{done}/{list.length}</span>
                </div>
                <ProgressBar className="mt-2" value={list.length ? (done / list.length) * 100 : 0} label={`${g.title}: ${done} of ${list.length} done`} />
                {list.length > 0 && (
                  <ul className="mt-3 space-y-1">
                    {list.map((s) => (
                      <li key={s.id} className="-mx-2 flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-subtle">
                        <Checkbox
                          label={<>{s.emoji && <span className="mr-1.5 inline-block">{s.emoji}</span>}{s.title}</>}
                          checked={s.done}
                          disabled={s.id < 0 || (future && !s.done)}
                          onChange={(e) => toggle(s, e.currentTarget)}
                        />
                        <Button variant="ghost" size="icon-sm" aria-label={`Delete subtask: ${s.title}`} disabled={s.id < 0} onClick={() => remove(s)}>
                          <X />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                {copies > 0 && (
                  <div className="mt-3">
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={repeating.includes(g.id)}
                      aria-label={`Repeat ${plural(copies, "subtask")} from ${shortDate(from)} for ${g.title}`}
                      onClick={() => repeat(g)}
                    >
                      <Repeat />
                      <span>
                        {from === addDays(day, -1) ? "Repeat yesterday" : `Repeat ${shortDate(from)}`} <span className="text-muted tabular-nums">({copies})</span>
                      </span>
                    </Button>
                  </div>
                )}
                {list.length >= MAX_SUBTASKS ? (
                  <p className="mt-2 text-xs text-muted">That&apos;s {MAX_SUBTASKS} subtasks, the most a goal can have in a day.</p>
                ) : (
                  <form className="mt-2 flex items-center gap-2" onSubmit={(e) => add(e, g.id)}>
                    <EmojiPicker value={drafts[g.id] ?? null} onChange={(emoji) => setDrafts((d) => ({ ...d, [g.id]: emoji }))} label={`Emoji for a new ${g.title} subtask`} />
                    <Input name="title" placeholder="Add a subtask…" aria-label={`Add a subtask to ${g.title}`} maxLength={120} autoComplete="off" />
                    <Button type="submit" variant="secondary" size="icon" aria-label={`Add subtask to ${g.title}`}>
                      <Plus />
                    </Button>
                  </form>
                )}
                {error?.goalId === g.id && <p role="alert" className="mt-2 text-sm text-danger">{error.message}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ---- New challenge ----
// The "New challenge" form (rendered inside a Dialog, so its state resets on every open).

const PRESETS = ["30", "75", "100", "custom"].map((value) => ({ value, label: value === "custom" ? "Custom" : value }));
type Errors = { title?: string; days?: string; start?: string; goals?: string; form?: string };

type NewChallengeProps = { personId: number; today: ISODate; onCancel: () => void; onCreated: (c: Challenge) => void };

export function NewChallenge({ personId, today, onCancel, onCreated }: NewChallengeProps) {
  const [title, setTitle] = useState("");
  const [preset, setPreset] = useState("30");
  const [custom, setCustom] = useState("");
  const [start, setStart] = useState(today);
  const [goals, setGoals] = useState([{ title: "", emoji: null as string | null }]);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const clear = (key: keyof Errors) => setErrors((x) => ({ ...x, [key]: undefined, form: undefined }));
  const setGoal = (i: number, patch: Partial<(typeof goals)[number]>) => setGoals(goals.map((g, j) => (j === i ? { ...g, ...patch } : g)));

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const days = Number(preset === "custom" ? custom : preset);
    const list = goals.map((g) => ({ ...g, title: g.title.trim() })).filter((g) => g.title);
    const errs: Errors = {
      title: title.trim() ? undefined : "Give your challenge a name.",
      days: Number.isInteger(days) && days >= 1 && days <= 365 ? undefined : "Choose from 1 to 365 days.",
      start: start ? undefined : "Pick a start date.",
      goals: list.length ? undefined : "Add at least one goal.",
    };
    setErrors(errs);
    if (Object.values(errs).some(Boolean)) return;
    setBusy(true);
    try {
      onCreated(await api<Challenge>("/api/challenges", "POST", { personId, title: title.trim(), days, startDate: start, goals: list }));
    } catch (err) {
      // The API names goals by their index among the sent (non-empty) ones: "Goals[1].title …" → "Goal 3 …". (ApiError
      // has already capitalised the message.)
      const rows = goals.flatMap((g, i) => (g.title.trim() ? [i + 1] : []));
      setErrors({ form: errorMessage(err).replace(/^goals\[(\d+)\]\.title/i, (_, k) => `Goal ${rows[+k]}`) });
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <Field label="Title" error={errors.title}>
        <Input autoFocus maxLength={120} placeholder="75 Hard" value={title} aria-invalid={!!errors.title || undefined} onChange={(e) => { setTitle(e.target.value); clear("title"); }} />
      </Field>
      <Field group label="Duration" error={errors.days} hint="Days, counting the start date.">
        <Pills label="Duration" options={PRESETS} value={preset} onChange={(v) => { setPreset(v); clear("days"); }} />
        {preset === "custom" && (
          <div className="flex items-center gap-2">
            <div className="w-28">
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={365}
                autoFocus
                aria-label="Number of days"
                aria-invalid={!!errors.days || undefined}
                value={custom}
                onChange={(e) => { setCustom(e.target.value); clear("days"); }}
              />
            </div>
            <span className="text-sm text-muted">days</span>
          </div>
        )}
      </Field>
      <Field label="Start date" error={errors.start}>
        <Input type="date" value={start} aria-invalid={!!errors.start || undefined} onChange={(e) => { setStart(e.target.value); clear("start"); }} />
      </Field>
      <Field group label="Goals" error={errors.goals} hint="Each day, you'll add subtasks under every goal.">
        <div className="space-y-2">
          {goals.map((g, i) => (
            <div key={i} className="flex items-center gap-2">
              <EmojiPicker value={g.emoji} onChange={(emoji) => setGoal(i, { emoji })} label={`Goal ${i + 1} emoji`} />
              <Input
                maxLength={120}
                placeholder={i === 0 ? "e.g. Self study" : "Another goal"}
                aria-label={`Goal ${i + 1}`}
                autoFocus={i > 0 && i === goals.length - 1}
                value={g.title}
                onChange={(e) => { setGoal(i, { title: e.target.value }); clear("goals"); }}
              />
              <Button variant="ghost" size="icon-sm" aria-label={`Remove goal ${i + 1}`} disabled={goals.length === 1} onClick={() => setGoals(goals.filter((_, j) => j !== i))}>
                <X />
              </Button>
            </div>
          ))}
        </div>
        {goals.length < 10 && (
          <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setGoals([...goals, { title: "", emoji: null }])}>
            <Plus /> Add goal
          </Button>
        )}
      </Field>
      {errors.form && <p role="alert" className="text-sm text-danger">{errors.form}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" loading={busy}>Create challenge</Button>
      </div>
    </form>
  );
}

// ---- Confirm ----
// The body of a destructive confirm Dialog: the message, an inline error, then Cancel and a danger button that waits for onConfirm.

export function Confirm({ action, onCancel, onConfirm, children }: { action: string; onCancel: () => void; onConfirm: () => Promise<void>; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await onConfirm();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <>
      <p className="text-sm text-muted wrap-anywhere">{children}</p>
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button variant="danger" loading={busy} onClick={confirm}>{action}</Button>
      </div>
    </>
  );
}

// Deletes are soft (kept 30 days), so the copy says where to get things back. People are deleted in Settings, challenges
// on the person page.
const strong = (s: string) => <strong className="font-medium text-foreground">{s}</strong>;
const restoreHint = (it: string) => ` You can restore ${it} from Settings → Recently deleted for 30 days.`;

export const DeletePersonCopy = ({ name, challenges }: { name: string; challenges: number }) => (
  <>
    Delete {strong(name)}?{challenges > 0 && ` Their ${plural(challenges, "challenge")} ${challenges === 1 ? "goes" : "go"} with them.`}
    {restoreHint("them")}
  </>
);

export const DeleteChallengeCopy = ({ title }: { title: string }) => (
  <>
    Delete {strong(title)}?{restoreHint("it")}
  </>
);

// ---- Recently deleted (Settings) ----
export type Bin = { trash: Trash; at: number }; // `at`: when it was loaded, so "2 h ago" stays put between loads
const ago = (iso: string, now: number) => {
  const min = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : min < 1440 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} d ago`;
};

// Soft-deleted people and challenges, newest first, each with Restore. A failed restore (say "Restore Maria first",
// or a cap) shows under its row; a 404 means it's already back or purged, so the reload just drops it.
export function RecentlyDeleted({ bin, error, reload, onRestored }: { bin: Bin | null; error: string; reload: () => Promise<void>; onRestored: () => void }) {
  const [busy, setBusy] = useState("");
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);
  async function restore(key: string, url: string) {
    setBusy(key);
    setFailed(null);
    let message = "";
    try {
      await api(url, "POST");
      onRestored();
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) message = errorMessage(e);
    }
    await reload();
    setBusy(""); // together with the error, once the list is current
    if (message) setFailed({ key, message });
  }
  const rows = bin
    ? [
        ...bin.trash.people.map((p) => ({ key: `p${p.id}`, url: `/api/people/${p.id}/restore`, title: p.name, what: `Person · deleted ${ago(p.deletedAt, bin.at)}`, deletedAt: p.deletedAt, icon: <Avatar name={p.name} id={p.id} /> })), // no photo: a trashed person's returns 404
        ...bin.trash.challenges.map((c) => ({ key: `c${c.id}`, url: `/api/challenges/${c.id}/restore`, title: c.title, what: `${c.personName}'s challenge · deleted ${ago(c.deletedAt, bin.at)}`, deletedAt: c.deletedAt, icon: <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-subtle text-muted [&_svg]:size-4"><Target /></span> })),
      ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
    : null;

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold">
          Recently deleted {rows && <span className="font-normal text-muted tabular-nums">{rows.length}</span>}
        </h2>
        <p className="mt-0.5 text-xs text-muted">Deleted items are kept for 30 days.</p>
      </div>
      {rows ? (
        rows.length ? (
          <ul className="divide-y">
            {rows.map((r) => (
              <li key={r.key} className="py-3 last:pb-0">
                <div className="flex items-center gap-3">
                  {r.icon}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{r.title}</p>
                    <p className="text-xs text-muted tabular-nums wrap-anywhere">{r.what}</p>
                  </div>
                  <Button variant="secondary" size="sm" aria-label={`Restore ${r.title}`} loading={busy === r.key} disabled={!!busy} onClick={() => restore(r.key, r.url)}>
                    <RotateCcw /> Restore
                  </Button>
                </div>
                {failed?.key === r.key && <p role="alert" className="mt-2 pl-12 text-sm text-danger">{failed.message}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={<ArchiveRestore />} title="Nothing deleted" description="People and challenges you delete show up here, so you can bring them back." />
        )
      ) : error ? (
        <EmptyState
          icon={<TriangleAlert />}
          title="Couldn't load deleted items"
          description={error}
          action={<Button variant="secondary" onClick={reload}><RotateCw /> Try again</Button>}
        />
      ) : (
        <LoadingRows label="Loading deleted items" />
      )}
    </Card>
  );
}

export function LoadingRows({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="divide-y">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center gap-3 py-3 last:pb-0">
          <Skeleton className="size-9" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-40" />
          </div>
        </div>
      ))}
    </div>
  );
}
