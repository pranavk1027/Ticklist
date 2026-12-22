"use client";

// The person page's visuals: the challenge's wall calendar, the Summit, and the celebration effects.
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ComponentProps, type CSSProperties, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import { addDays, challengeEnd, dayStatus, diffDays, fmtDate, goalDone, inChallenge, plural, serverNow, type Challenge, type DayStatus, type ISODate, type StatsIndex } from "@/lib/shared";
import { Button, cn, dayMeta } from "@/components/ui";

// ---- Calendar ----
// One sheet of a hanging wall calendar for a challenge: Monday-first, steps through the challenge's months with a page
// flip, and days outside it are disabled. The printed parts (header, ruled grid, numerals) stay crisp; status is
// hand-drawn ink: a marker ✓ on a highlighter swipe (joined through streak runs), a red-pen ✗ across the box, a circle
// round today, and a pencil fraction for partial days. Arrow keys move the selection (across months too), with one tab stop.

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/** Shifts a 'YYYY-MM' month by n months. */
function shift(month: string, n: number) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}
const weekday = (day: ISODate) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0

// ---------- Ink: hand-drawn marks. pathLength=1 lets one keyframe draw any stroke in (dash 1, gap 2: fully hidden at 1.02). ----------
// The ✓ is cropped tight so it can be centred on its swipe; ✗ and ◯ are drawn in a 40×40 box stretched over the day.
const CHECK = ["M7 21C10 23 13 26.5 15.5 30.5 20 21.5 26 13 34 6.5", "M8 19.5C11 22.5 13.5 25.5 16 30 21 20 27 12.5 33 7.5"];
const CROSS = ["M7.5 7C14 13 23.5 23 33 33.5", "M31.5 7.5C25 14 17 22.5 9 33"]; // two strokes, a little different in angle and length
const CIRCLE = "M29 4.5C19 1.5 4 5 2.8 18.5 1.8 30 11 38.6 21.5 37.8 32 37 38.6 28.5 37.3 18 36.3 10 30 4.4 19.5 5.6";
const INK = {
  check: { tone: "text-success", w: 4.5, box: "4.5 4 32 29" },
  cross: { tone: "text-danger opacity-90", w: 3, box: "0 0 40 40" },
  circle: { tone: "text-accent", w: 2.25, box: "0 0 40 40" },
} as const;
type Mark = keyof typeof INK;
/** A steady hand: every day's mark sits a little differently, but the same on every render. */
const hand = (d: number): CSSProperties => ({ rotate: `${((d * 37) % 13) - 6}deg`, scale: String(0.94 + ((d * 17) % 7) / 60) });

/** A decorative ink mark. `seed` (the day of the month) picks the stroke and the hand; `draw` animates it in (✗'s second stroke .18s later). */
function Ink({ mark, seed = 0, draw, weight, className, ...props }: ComponentProps<"svg"> & { mark: Mark; seed?: number; draw?: boolean; weight?: number }) {
  const { tone, w, box } = INK[mark];
  const paths = mark === "check" ? [CHECK[seed % 2]] : mark === "cross" ? CROSS : [CIRCLE];
  const anim = draw ? "animate-ink" : undefined;
  return (
    <svg
      viewBox={box}
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={weight ?? w}
      preserveAspectRatio={mark === "check" ? undefined : "none"}
      className={cn("pointer-events-none overflow-visible mix-blend-multiply dark:mix-blend-normal", tone, className)}
      style={seed ? hand(seed) : undefined}
      {...props}
    >
      {paths.map((p, i) => (
        <path key={p} d={p} pathLength={1} strokeDasharray="1 2" className={anim} style={i ? { animationDelay: ".18s" } : undefined} />
      ))}
      {/* felt-tip streak down the middle of the marker stroke */}
      {mark === "check" && <path d={paths[0]} pathLength={1} strokeDasharray="1 2" strokeWidth={1.3} stroke="var(--color-paper)" opacity={0.35} transform="translate(.8 -.6)" className={anim} />}
    </svg>
  );
}

// ---------- Binding: twin-loop wire through punched holes, a V hanger over a notch. Stays put while pages flip. ----------
function Binding() {
  const wire = `wire${useId().replace(/[^\w-]/g, "")}`;
  const loops = (
    <div className="flex flex-1 justify-evenly">
      {Array.from({ length: 9 }, (_, i) => (
        <svg key={i} viewBox="0 0 12 28" className="h-7 w-3 overflow-visible">
          <rect x="2.5" y="17" width="7" height="4.5" rx="2.25" fill="var(--color-background)" stroke="rgb(0 0 0 / .12)" strokeWidth=".5" />
          <path d="M4 19.5V7.5a2 2 0 0 1 4 0v12" fill="none" stroke={`url(#${wire})`} strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      ))}
    </div>
  );
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-3 -top-3 z-10 flex h-7 [view-transition-name:cal-rings]">
      <svg className="absolute size-0">
        <linearGradient id={wire} x2="0" y2="1">
          <stop offset="0" className="[stop-color:var(--color-border-strong)] dark:[stop-color:var(--color-muted)]" />
          <stop offset="1" className="[stop-color:var(--color-muted)] dark:[stop-color:var(--color-border-strong)]" />
        </linearGradient>
      </svg>
      {loops}
      <div className="relative w-10 shrink-0">
        <span className="absolute inset-x-2.5 top-3 h-2.5 rounded-b-full bg-background shadow-[inset_0_1px_1px_rgb(0_0_0/.08)]" />
        <svg viewBox="0 0 40 28" className="relative h-7 w-10 overflow-visible">
          <path d="M8 20L20 1.5 32 20" fill="none" stroke={`url(#${wire})`} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      {loops}
    </div>
  );
}

// ---------- Day: one ruled box ----------
type DayProps = ComponentProps<"button"> & {
  d: number; status: DayStatus; done: number; goals: number; col: number;
  selected: boolean; today: boolean; circle: false | "draw" | "still"; onCircled: () => void;
  /** Done days: which sides join the neighbouring box's swipe (a streak run in the same week). */
  swipe: false | { prev: boolean; next: boolean };
};
const PAPER_HALO = "[text-shadow:0_0_2px_var(--color-paper),0_0_2px_var(--color-paper),0_0_3px_var(--color-paper)]";

/**
 * Layers, back to front: highlighter swipe (`.cal-swipe::before`), ink, numeral, pencil fraction, today's circle,
 * selection ring, sr-only status. Done: a ✓ centred on the swipe. Missed: a ✗ across the box, under a haloed numeral.
 * A mark draws in only when this day's status changes while the page is open, never on load or a month flip.
 */
function Day({ d, status, done, goals, col, selected, today, swipe, circle, onCircled, className, ...props }: DayProps) {
  const [ink, setInk] = useState({ status, fresh: false });
  if (ink.status !== status) setInk({ status, fresh: true });
  const missed = status === "missed";
  const partial = (missed || status === "today") && done > 0;
  const sunday = col === 6;
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-current={today ? "date" : undefined}
      disabled={status === "outside"}
      data-join={swipe ? [swipe.prev && "prev", swipe.next && "next"].filter(Boolean).join(" ") || undefined : undefined}
      className={cn(
        "group/day relative aspect-[8/7] border-r border-b border-paper-rule text-left transition-colors focus-visible:outline-hidden enabled:hover:bg-foreground/[.04]",
        col > 4 && "bg-foreground/[.025]",
        swipe && "cal-swipe",
        className,
      )}
      {...props}
    >
      {/* ✓ on the swipe, which covers the numeral too (6–90% of the box); ✗ corner to corner, a little shorter when a fraction sits below it */}
      {status === "done" && <Ink key="check" mark="check" seed={d} draw={ink.fresh} className="absolute top-[38%] left-[24%] h-[54%] w-[52%]" />}
      {missed && <Ink key="cross" mark="cross" seed={d} draw={ink.fresh} className={cn("absolute top-0", partial ? "left-[3%] h-[86%] w-[94%]" : "left-0 size-full")} />}
      <span
        className={cn(
          "absolute top-1.5 left-2 text-[11px]/none tabular-nums @[24rem]:text-xs",
          today ? "font-bold text-accent" : "font-semibold",
          !today && (status === "outside" ? (sunday ? "text-ink-sunday/45" : "text-muted/45") : sunday ? "text-ink-sunday" : missed ? "text-muted" : status === "upcoming" ? "text-foreground/75" : ""),
          missed && PAPER_HALO,
        )}
      >
        {d}
      </span>
      {/* partial progress: a pencilled "1/2", bottom centre, below the ✗'s legs (and inside today's circle) */}
      {partial && (
        <span aria-hidden className={cn("absolute bottom-[5%] left-1/2 -translate-x-1/2 text-[9px]/none font-semibold text-muted tabular-nums @[24rem]:text-[10px]", PAPER_HALO)}>
          {done}/{goals}
        </span>
      )}
      {circle && (
        <span aria-hidden className="pointer-events-none absolute -inset-[3px] z-20">
          <Ink mark="circle" seed={d} draw={circle === "draw"} className="size-full [&_path]:[animation-delay:.3s]" onAnimationEnd={onCircled} />
        </span>
      )}
      {/* Selection and focus ring: focus wins over selection. */}
      <span aria-hidden className={cn("pointer-events-none absolute inset-[2px] rounded-[4px] ring-2 group-focus-visible/day:ring-accent", selected ? "ring-foreground" : "ring-transparent")} />
      <span className="sr-only">, {dayMeta[status].label}</span>
    </button>
  );
}

// ---------- Calendar ----------
type Props = { challenge: Challenge; idx: StatsIndex; today: ISODate; selected: ISODate; onSelect: (day: ISODate) => void; onDelete: () => void };

export function Calendar({ challenge, idx, today, selected, onSelect, onDelete }: Props) {
  const [month, setMonth] = useState(selected.slice(0, 7));
  // When `selected` moves to another month without our navigation (e.g. today rolls over at midnight), follow it.
  // ‹ › leave `selected` alone, so they never snap back; and this follow doesn't flip the page.
  const [shown, setShown] = useState(selected);
  if (selected !== shown) {
    setShown(selected);
    if (!selected.startsWith(month)) setMonth(selected.slice(0, 7));
  }
  const [slide, setSlide] = useState<string>(); // fallback without View Transitions: the new month slides in from its side
  const [circled, setCircled] = useState(false); // today's circle draws in once per mount
  const grid = useRef<HTMLDivElement>(null);
  const flip = useRef<ViewTransition>(null);
  const focusDay = (day: ISODate) => grid.current?.querySelector<HTMLElement>(`[data-day="${day}"]`)?.focus();

  /** Shows month m (selecting `day` with it) by flipping the page; `focus` then moves focus to that day. */
  function go(m: string, day?: ISODate, focus?: boolean) {
    const update = () => {
      if (day) onSelect(day);
      setMonth(m);
    };
    const html = document.documentElement;
    // The global reduced-motion rule can't reach view-transition pseudo-elements, hence the check here.
    if (!("startViewTransition" in document) || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setSlide(m > month ? "animate-month-next" : "animate-month-prev");
      update();
      if (focus && day) requestAnimationFrame(() => focusDay(day));
      return;
    }
    html.dataset.flip = m > month ? "next" : "prev";
    const t = document.startViewTransition(() => flushSync(update));
    flip.current = t;
    t.ready.catch(() => {}); // skipped by a newer flip: nothing to do
    t.finished.finally(() => flip.current === t && delete html.dataset.flip);
    if (focus && day) t.updateCallbackDone.then(() => focusDay(day));
  }
  const jump = (day: ISODate, focus?: boolean) => {
    if (!day.startsWith(month)) return go(day.slice(0, 7), day, focus);
    onSelect(day);
    if (focus) requestAnimationFrame(() => focusDay(day));
  };

  const first = `${month}-01`;
  const lead = weekday(first);
  const goals = challenge.goals.length;
  const days = Array.from({ length: diffDays(first, `${shift(month, 1)}-01`) }, (_, i) => {
    const day = addDays(first, i);
    return { day, status: dayStatus(challenge, day, idx, today), done: challenge.goals.filter((g) => goalDone(g.id, day, idx)).length };
  });
  const isDone = (i: number) => days[i]?.status === "done";
  const tabStop = selected.startsWith(month) ? selected : first < challenge.startDate ? challenge.startDate : first;
  const label = fmtDate(first, { month: "long", year: "numeric" });
  const todayCol = today.startsWith(month) ? weekday(today) : -1;
  const count = (s: DayStatus) => days.filter((d) => d.status === s).length;

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const from = (e.target as HTMLElement).dataset.day;
    if (!from || !(e.key in STEPS)) return;
    e.preventDefault();
    const next = addDays(from, STEPS[e.key]);
    if (inChallenge(challenge, next)) jump(next, true);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate font-semibold">{challenge.title}</h2>
        <Button variant="ghost" size="icon-sm" aria-label="Delete challenge" onClick={onDelete}>
          <Trash2 />
        </Button>
      </div>

      <div className="cal-paper relative mt-7">
        <div className="cal-sheet @container">
          <div className="flex items-end justify-between gap-2 px-3.5 pt-6">
            <p aria-live="polite" className="flex min-w-0 flex-col-reverse">
              <span className="text-[26px]/none font-bold tracking-[0.06em] uppercase @[22rem]:text-3xl">{fmtDate(first, { month: "long" })}</span>{" "}
              <span className="mb-1.5 text-xs/none font-medium tracking-[0.2em] text-muted tabular-nums">{month.slice(0, 4)}</span>
            </p>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon-sm" aria-label="Previous month" disabled={month <= challenge.startDate.slice(0, 7)} onClick={() => go(shift(month, -1))}>
                <ChevronLeft />
              </Button>
              <Button variant="ghost" size="sm" className="border border-paper-rule" disabled={!inChallenge(challenge, today)} onClick={() => jump(today)}>
                Today
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label="Next month" disabled={month >= challengeEnd(challenge).slice(0, 7)} onClick={() => go(shift(month, 1))}>
                <ChevronRight />
              </Button>
            </div>
          </div>

          <div className="px-3.5 pt-4 pb-5">
            <div aria-hidden className="grid h-6 grid-cols-7 items-center text-center text-[10px] font-semibold tracking-[0.14em] uppercase">
              {WEEKDAYS.map((w, i) => (
                <span key={w} className={i === todayCol ? "text-accent" : i === 6 ? "text-ink-sunday" : "text-muted"}>
                  <span className="@[18rem]:hidden">{w[0]}</span>
                  <span className="hidden @[18rem]:inline">{w}</span>
                </span>
              ))}
            </div>
            {/* Always 6 ruled weeks, so the sheet keeps its height for the flip. */}
            <div ref={grid} role="group" aria-label={label} onKeyDown={onKeyDown} className="grid grid-cols-7 border-t border-l border-paper-rule">
              {Array.from({ length: 42 }, (_, box) => {
                const i = box - lead;
                const col = box % 7;
                const info = days[i];
                if (!info) return <div key={`${month}:${box}`} aria-hidden className={cn("aspect-[8/7] border-r border-b border-paper-rule bg-foreground/[.02]", slide)} />;
                const { day, status, done } = info;
                const counted = status === "done" || status === "missed" || status === "today";
                return (
                  <Day
                    key={day}
                    data-day={day}
                    d={i + 1}
                    status={status}
                    done={done}
                    goals={goals}
                    col={col}
                    selected={day === selected}
                    today={day === today}
                    swipe={status === "done" && { prev: col > 0 && isDone(i - 1), next: col < 6 && isDone(i + 1) }}
                    circle={day === today && (circled ? "still" : "draw")}
                    onCircled={() => setCircled(true)}
                    tabIndex={day === tabStop ? 0 : -1}
                    aria-label={`${fmtDate(day, { weekday: "short", month: "short", day: "numeric" })}: ${dayMeta[status].label}${counted ? `, ${done} of ${plural(goals, "goal")}` : ""}`}
                    className={slide}
                    onClick={() => onSelect(day)}
                  />
                );
              })}
            </div>
          </div>
        </div>
        <Binding />
      </div>

      <ul aria-label={`${label} summary`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1 text-xs text-muted">
        <li className="flex items-center gap-1.5">
          <span className="cal-swipe relative h-4 w-5">
            <Ink mark="check" className="absolute top-0.5 left-0.5 h-3.5 w-4" />
          </span>{" "}
          {dayMeta.done.label} <span className="font-semibold text-foreground tabular-nums">{count("done")}</span>
        </li>
        <li className="flex items-center gap-1.5">
          <Ink mark="cross" weight={4.5} className="size-4" /> {dayMeta.missed.label} <span className="font-semibold text-foreground tabular-nums">{count("missed")}</span>
        </li>
        <li className="flex items-center gap-1.5">
          <Ink mark="circle" weight={4} className="size-4" /> {dayMeta.today.label}
        </li>
      </ul>
    </div>
  );
}

// ---- Summit ----
// Summit: the challenge as a climb up Everest's South Col route (see DESIGN.md), under the real sky. The climber sits on
// the trail at done / total; camps 1–3 and the named waypoints light up once passed, and the flag is planted at 100%.
// When `done` changes, the climber glides and a waypoint or the summit reached on the way gets a one-time flourish.
// The sun and moon are computed for SKY_PLACE from the server's clock, on the client only (the server renders a neutral
// sky). Scene positions come from the trail's own point list, never from measuring the DOM.

type Pt = [number, number];
type Body = { altitude: number; azimuth: number; noon: number };
type SummitProps = { done: number; total: number; missed?: number; className?: string };

// ---------- The route: [fraction of the challenge, waypoint, altitude in metres]. Camps 1–3 are drawn as tents. ----------
const ROUTE: [number, string, number][] = [
  [0, "Base Camp", 5364], [0.12, "Khumbu Icefall", 5800], [0.25, "Camp 1", 6065], [0.38, "Western Cwm", 6250],
  [0.5, "Camp 2", 6400], [0.62, "Lhotse Face", 6800], [0.75, "Camp 3", 7200], [0.88, "South Col · Camp 4", 7950],
  [0.96, "Hillary Step", 8790], [1, "Summit", 8849],
];

/** The last waypoint reached at fraction f, the altitude interpolated toward the next waypoint, and that next one. */
function milestoneAt(f: number) {
  const i = ROUTE.findLastIndex(([q]) => f >= q - 1e-9), [q, name, m] = ROUTE[i], next = ROUTE[i + 1];
  return { name, metres: Math.round(next ? m + ((next[2] - m) * (f - q)) / (next[0] - q) : m), next };
}

// ---------- The sky ----------
const SKY_PLACE = { name: "New Delhi", lat: 28.6139, lon: 77.209 }; // where the sun and moon are computed for: change freely
const RAD = Math.PI / 180;
const clamp = (n: number, lo = 0, hi = 1) => Math.min(Math.max(n, lo), hi);

/** NOAA's simplified solar position: altitude and azimuth in degrees (azimuth clockwise from north), plus noon altitude. */
function sunAt(date: Date, { lat, lon } = SKY_PLACE): Body {
  const y = date.getUTCFullYear(), day = (date.getTime() - Date.UTC(y, 0, 1)) / 864e5; // days since Jan 1, 00:00 UTC
  const g = ((2 * Math.PI) / (y % 4 ? 365 : 366)) * (day - 0.5); // 1. fractional year
  const [c1, s1, c2, s2] = [Math.cos(g), Math.sin(g), Math.cos(2 * g), Math.sin(2 * g)];
  const eqTime = 229.18 * (0.000075 + 0.001868 * c1 - 0.032077 * s1 - 0.014615 * c2 - 0.040849 * s2); // 2. minutes
  const decl = 0.006918 - 0.399912 * c1 + 0.070257 * s1 - 0.006758 * c2 + 0.000907 * s2 - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g); // 3.
  const solarMinutes = (day % 1) * 1440 + eqTime + 4 * lon; // 4. true solar time
  const ha = (solarMinutes / 4 - 180) * RAD, phi = lat * RAD; // 5. hour angle
  const altitude = Math.asin(Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(ha)) / RAD; // 6.
  const azimuth = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(phi) - Math.tan(decl) * Math.cos(phi)) / RAD + 180;
  return { altitude, azimuth, noon: 90 - Math.abs(lat - decl / RAD) };
}

/** Lunar phase from 0 to 1 (0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter), from the mean synodic month. */
const moonPhase = (date: Date) => ((((date.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / 864e5 / 29.530588853) % 1) + 1) % 1;

/** The lit part of a unit moon, waxing (lit on the right): the bright limb, then an elliptical terminator back. */
function moonPath(phase: number) {
  const k = Math.cos(2 * Math.PI * Math.min(phase, 1 - phase));
  return `M0-1A1 1 0 0 1 0 1A${Math.abs(k).toFixed(3)} 1 0 0 ${k > 0 ? 0 : 1} 0-1z`;
}

// The sky keyed on the sun's altitude: [degrees, sky top, sky middle, horizon, land in shadow, sunlight]. Night below
// −18°, astronomical / nautical / civil twilight to −12 / −6 / −0.833°, sunrise or sunset to 0°, golden hour to 6°.
const KEYS: [number, string, string, string, string, string][] = [
  [-18, "#04071a", "#0a112e", "#121a40", "#0b1028", "#7c88b8"],
  [-12, "#070b26", "#141a48", "#2c2a62", "#0e1432", "#8590c0"],
  [-6, "#121546", "#3a2d70", "#7a4a8a", "#1c1a48", "#a093c8"],
  [-3, "#172462", "#4c4c8c", "#c97a8e", "#252959", "#d0a1c0"],
  [-0.833, "#253f86", "#8f6a9c", "#ff8b5c", "#363162", "#ffad8a"],
  [0, "#2e4c92", "#ad7d98", "#ff9a5a", "#403866", "#ffb88a"],
  [3, "#6f97d2", "#e3b190", "#ffc47c", "#4f4e7c", "#ffd09a"],
  [6, "#73a2da", "#e6c6a2", "#ffd9a3", "#56618f", "#ffe2bd"],
  [15, "#64a2e6", "#a2caef", "#d9ebf8", "#5a6ba5", "#f6f8ff"],
  [40, "#5c9de6", "#93c4f1", "#d8ecfa", "#5b6dab", "#ffffff"],
];
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mixHex = (a: string, b: string, t: number) => "#" + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * t).toString(16).padStart(2, "0")).join("");
const lum = (h: string) => rgb(h).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
/** Where a body sits in the banner: x from its east–west direction (east on the left; eased so a high body stays clear
 *  of the caption), and h = altitude / today's noon altitude (0 on the ridgeline, 1 at the top of the arc). */
function place(b: Body) {
  const east = Math.cos(b.altitude * RAD) * Math.sin(b.azimuth * RAD);
  const h = b.altitude / b.noon;
  return { x: 50 - 46 * Math.sign(east) * Math.abs(east) ** 1.8, h: h > 0 ? h ** 0.6 : h }; // a low body clears the ridges sooner
}

/** Everything the scene needs for one instant: sky colours, sun, moon, stars and a caption ink that passes AA. */
function skyAt(date: Date) {
  const sun = sunAt(date), a = sun.altitude, phase = moonPhase(date);
  const moon = sunAt(new Date(date.getTime() - phase * 24.84 * 36e5)); // the moon trails the sun's path by phase × 24.84 h
  const i = KEYS.findIndex((k) => k[0] >= a), k1 = KEYS.at(i)!, k0 = KEYS[Math.max(i - 1, 0)];
  const t = k1 === k0 ? 0 : clamp((a - k0[0]) / (k1[0] - k0[0]));
  const [top, mid, hz, land, lit] = [1, 2, 3, 4, 5].map((j) => mixHex(k0[j] as string, k1[j] as string, t));
  // The caption sits on frosted glass over the top third of the sky: dark glass and white text when that sky is dark
  // enough (luminance ≤ 0.25; 40% navy glass keeps ≥ 4.8:1 even with the sunrise glow behind the chip), else light glass and dark ink (≥ 6.5:1 behind 25% white, dimmed).
  const night = Math.max(lum(top), lum(mixHex(top, mid, 0.66))) <= 0.25;
  const s = place(sun), m = place(moon), lunarLit = (1 - Math.cos(2 * Math.PI * phase)) / 2;
  return {
    top, mid, hz, land, lit, phase, ink: night ? "#ffffff" : "#0b1020", glass: night ? "rgb(8 12 32/.40)" : "rgb(255 255 255/.25)",
    stars: clamp((-a - 3) / 9), lift: clamp((4 - a) / 12) * 45,
    glow: { x: clamp(s.x, 4, 96), y: 58 - 44 * clamp(s.h), a: Math.max(a > 0 ? 0.35 : 0, clamp(1 - Math.abs(a - 1) / 12) * 0.8) },
    sun: a > -2 && { ...s, core: a < 6 ? mixHex("#ff6f2e", "#ffc65c", clamp(a / 6)) : mixHex("#ffc65c", "#fff8e1", clamp((a - 6) / 14)) },
    moon: moon.altitude > 0 && lunarLit > 0.03 && { ...m, opacity: 0.4 + 0.6 * clamp((2 - a) / 6) },
  };
}

// The clock: the server's time, re-read every minute and on focus. The server snapshot is null (a neutral sky).
const minuteNow = () => Math.floor(serverNow().getTime() / 60_000);
function subscribe(onChange: () => void) {
  const id = setInterval(onChange, 60_000);
  addEventListener("focus", onChange);
  document.addEventListener("visibilitychange", onChange);
  return () => { clearInterval(id); removeEventListener("focus", onChange); document.removeEventListener("visibilitychange", onChange); };
}

// ---------- The mountain (viewBox x −40…360 is the core; scenery runs from −800 to 1200 for wide banners) ----------
const H = 200;
const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const r1 = (n: number) => Math.round(n * 10) / 10;
const pts = (list: Pt[]) => list.map((p) => p.map(r1).join(" ")).join("L");

// Switchbacks from the trailhead to the summit. Each corner becomes a short sampled curve, so the drawn path and the
// climber's position share the same points.
const WAY: Pt[] = [[52, 195], [244, 176], [134, 150], [268, 126], [176, 102], [266, 84], [226, 64], [262, 37]];
const TRAIL = WAY.flatMap((p, i): Pt[] => {
  if (i === 0 || i === WAY.length - 1) return [p];
  const a = lerp(p, WAY[i - 1], 0.24), b = lerp(p, WAY[i + 1], 0.24);
  return Array.from({ length: 7 }, (_, k) => lerp(lerp(a, p, k / 6), lerp(p, b, k / 6), k / 6));
});
const CUM = TRAIL.map((_, i) => TRAIL.slice(1, i + 1).reduce((s, p, j) => s + Math.hypot(p[0] - TRAIL[j][0], p[1] - TRAIL[j][1]), 0));
const D = "M" + pts(TRAIL);

/** The point at fraction f (0–1) of the trail's length. */
function at(f: number): Pt {
  const d = f * CUM[CUM.length - 1];
  const i = Math.max(1, CUM.findIndex((c) => c >= d));
  return lerp(TRAIL[i - 1], TRAIL[i], (d - CUM[i - 1]) / (CUM[i] - CUM[i - 1] || 1)).map(r1) as Pt;
}

// A low-poly ridgeline across the whole width (alternating peaks and saddles), and snow caps on its tallest peaks.
const ridge = (base: number, amp: number, step: number, seed: number): Pt[] =>
  Array.from({ length: 2000 / step + 1 }, (_, i) => [-800 + i * step, Math.round(base - amp * (i % 2 ? 0.6 + 0.4 * Math.sin(i * seed) : 0.12 + 0.1 * Math.cos(i * seed)))]);
const fill = (r: Pt[]) => `M-800 ${H}L${pts(r)}L1200 ${H}Z`;
const caps = (r: Pt[], below: number) =>
  r.map((p, i) => (i % 2 && p[1] < below ? `M${pts([lerp(p, r[i - 1], 0.3), p, lerp(p, r[i + 1], 0.3), lerp(p, [p[0], H], 0.12)])}z` : "")).join("");
const FAR = ridge(126, 56, 50, 1.05), MID = ridge(164, 46, 40, 2.1);
const GROUND = "M-800 200V191Q-750 181-700 191" + Array.from({ length: 19 }, (_, i) => `T${-600 + i * 100} 191`).join("") + "V200Z";
const PINES = [-290, -272, -150, -128, -112, 6, 20, 34, 340, 356, 374, 392, 470, 488, 590, 606];
const STARS = Array.from({ length: 70 }, (_, i) => [1, 2, 3].map((k) => { const s = Math.sin(i * 91.7 + k * 47.3) * 43758.5; return s - Math.floor(s); }));
const CAMPS = [0.25, 0.5, 0.75];
const MARKS = ROUTE.map(([q]) => q).filter((q) => q > 0 && q < 1 && !CAMPS.includes(q));
const FLAG = "M262.8 14l17 5.5-17 5.5z";
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

const mix = (a: string, pct: number, b: string) => `color-mix(in oklab,${a} ${pct}%,${b})`;
const CSS = `
.sm{--top:var(--color-accent-soft);--mid:var(--color-surface);--hz:var(--color-surface);--land:${mix("var(--color-accent)", 45, "var(--color-muted)")};--lit:var(--color-surface);--ink:var(--color-foreground);--lift:0%;
--l:${mix("var(--color-accent)", 16, "var(--land)")};--far:${mix("var(--hz)", 55, "var(--l)")};--ridge:${mix("var(--hz)", 26, "var(--l)")};--peak:${mix("var(--lit)", 44, "var(--l)")};--shade:${mix("var(--l)", 84, "#0a0f24")};
--ground:${mix("var(--l)", 80, "#0a0f24")};--pine:${mix("var(--l)", 62, "#0a0f24")};--dots:${mix("var(--lit)", 70, "var(--l)")};--tone:color-mix(in oklab,var(--color-accent),#fff var(--lift));--win:color-mix(in oklab,var(--color-success),#fff var(--lift))}
@media (prefers-color-scheme:dark){.sm-scene{filter:brightness(.8) saturate(.75)}}
.sm-sky{transition:left 2s ease,top 2s ease,opacity 2s ease}
.sm-tw{animation:sm-tw 3s ease-in-out infinite alternate}
.sm-pop{transform-box:fill-box;transform-origin:50% 100%;animation:sm-pop .5s cubic-bezier(.2,.9,.3,1.4) both}
.sm-ring{opacity:0;transform-box:fill-box;transform-origin:center;animation:sm-ring .9s ease-out}
.sm-plant{animation:sm-plant .6s cubic-bezier(.3,.9,.3,1.2) both}
.sm-wave{transform-box:fill-box;transform-origin:0 50%;animation:sm-wave 1.8s ease-in-out infinite alternate}
@keyframes sm-tw{to{opacity:.35}}@keyframes sm-pop{from{opacity:0;transform:scale(.2)}}@keyframes sm-ring{from{opacity:.6;transform:scale(.3)}}
@keyframes sm-plant{from{opacity:0;transform:translateY(-10px)}}@keyframes sm-wave{to{transform:skewY(-7deg) scaleX(.9)}}
@media (prefers-reduced-motion:reduce){.sm *{animation:none!important;transition:none!important}}`;

/** Eases the shown fraction toward `to` (about 800 ms, none under reduced motion). It starts at `to`, so nothing moves on load. */
function useGlide(to: number) {
  const [glide, setGlide] = useState({ from: to, to });
  const [t, setT] = useState(1);
  const shown = glide.from + (glide.to - glide.from) * ease(t);
  if (glide.to !== to) {
    setGlide({ from: shown, to }); // a new target: continue from wherever the climber is now
    setT(0);
  }
  useEffect(() => {
    if (glide.from === glide.to) return;
    const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 800, start = performance.now();
    let id = requestAnimationFrame(function tick(now) {
      const k = ms ? Math.min(Math.max((now - start) / ms, 0), 1) : 1;
      setT(k);
      if (k < 1) id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [glide]);
  return { shown, fresh: (q: number) => glide.from < q && q <= glide.to }; // fresh: newly reached on this climb
}

/** The challenge as a climb. Spread a ChallengeSummary into it, keyed by challenge: <Summit key={c.id} {...summary} />. */
export function Summit({ done, total, missed = 0, className }: SummitProps) {
  const f = total > 0 ? clamp(done / total) : 0;
  const { shown, fresh } = useGlide(f);
  const minute = useSyncExternalStore(subscribe, minuteNow, () => null);
  const sky = minute === null ? null : skyAt(new Date(minute * 60_000));
  const [x, y] = at(shown), top = shown >= 1, tone = top ? "var(--win)" : "var(--tone)";
  const { name, metres, next } = milestoneAt(f), left = Math.max(total - done - missed, 0);
  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  const ended = left ? `${days(left)} left` : "challenge ended";
  // Name the next waypoint while it's still reachable (even after a miss); otherwise fall back to the days left.
  const need = next ? Math.ceil(next[0] * total - 1e-9) - done : 0;
  const reachable = need <= left;
  const togo = !next ? "" : reachable ? `${next[1]} in ${days(need)}` : ended;
  const label = `Climb progress: ${Math.round(f * 100)}%, ${name}, ${metres.toLocaleString("en-US")} metres, ${done} of ${total} days done${next ? `, next ${next[1]}${reachable ? "" : `, ${ended}`}` : ""}`;
  const vars = sky && { "--top": sky.top, "--mid": sky.mid, "--hz": sky.hz, "--land": sky.land, "--lit": sky.lit, "--ink": sky.ink, "--lift": `${sky.lift}%` };
  const arcY = (h: number) => `calc(var(--sea) - (var(--sea) - var(--arc)) * ${h.toFixed(4)})`; // from the far saddles up to the arc's top
  return (
    <div role="img" aria-label={label} style={vars as CSSProperties}
      className={`sm relative h-44 overflow-hidden rounded-2xl border border-border shadow-xs [--arc:40%] [--sea:64%] sm:h-48 sm:[--arc:16%] sm:[--sea:58%] lg:h-52 lg:[--arc:14%] ${className ?? ""}`}>
      <style href="streaks-summit" precedence="default">{CSS}</style>
      <div className="sm-scene absolute inset-0"
        style={{ background: `${sky ? `radial-gradient(ellipse 45% 75% at ${sky.glow.x}% ${sky.glow.y}%,color-mix(in srgb,${sky.lit} ${Math.round(sky.glow.a * 100)}%,transparent),transparent),` : ""}linear-gradient(var(--top),var(--mid) 50%,var(--hz) 70%)` }}>
        {sky && sky.stars > 0 && (
          <svg viewBox="0 0 1200 200" preserveAspectRatio="xMidYMin slice" className="absolute inset-0 size-full" style={{ opacity: sky.stars }} aria-hidden>
            {STARS.map(([sx, sy, sr], i) => <circle key={i} className={i % 5 ? undefined : "sm-tw"} cx={r1(sx * 1200)} cy={r1(sy * 140)} r={r1(0.5 + sr)} fill="#fff" opacity={0.5 + sr / 2} />)}
          </svg>
        )}
        {sky?.moon && (
          <svg viewBox="-1 -1 2 2" aria-hidden className="sm-sky absolute size-3.5 -translate-1/2 overflow-visible sm:size-4 lg:size-[18px]"
            style={{ left: `${sky.moon.x}%`, top: arcY(sky.moon.h), opacity: sky.moon.opacity, filter: `drop-shadow(0 0 ${sky.stars * 5}px rgb(255 246 220/.6))` }}>
            <circle r={1} fill="#fff" opacity={0.1 * sky.stars} />
            <path d={moonPath(sky.phase)} fill="#f4f0e2" transform={sky.phase > 0.5 ? "scale(-1 1)" : undefined} />
          </svg>
        )}
        {sky?.sun && (
          <span aria-hidden className="sm-sky absolute size-4 -translate-1/2 rounded-full sm:size-5"
            style={{ left: `${sky.sun.x}%`, top: arcY(sky.sun.h), background: sky.sun.core, boxShadow: `0 0 14px 5px color-mix(in srgb,${sky.sun.core} 60%,transparent),0 0 44px 16px color-mix(in srgb,${sky.sun.core} 22%,transparent)` }} />
        )}
        {/* Below sm the land sits lower, leaving open sky between the caption and the ridges for the sun and moon. */}
        <svg viewBox="-40 0 400 200" preserveAspectRatio="xMidYMax meet" className="absolute inset-x-0 bottom-0 h-[86%] w-full overflow-visible sm:h-full" aria-hidden>
          <path d={fill(FAR)} fill="var(--far)" />
          <path d={caps(FAR, 96)} fill={mix("var(--lit)", 55, "var(--far)")} />
          <path d={fill(MID)} fill="var(--ridge)" />
          <path d="M14 200L80 158 106 150 150 112 172 104 214 66 238 52 262 34 282 52 300 47 326 78 352 96 392 140 446 200z" fill="var(--peak)" />
          <path d="M262 34L282 52 300 47 326 78 352 96 392 140 446 200 330 200 304 152 292 108 276 72z" fill="var(--shade)" />
          <path d="M238 52L262 34 282 52 275 58 268 53 259 62 251 55 243 60z" fill="var(--lit)" />
          <path d={GROUND} fill="var(--ground)" />
          <g fill="var(--pine)">
            {PINES.map((px, i) => <path key={px} d={`M${px} ${193 + (i % 3) * 2}l7-${18 + (i % 2) * 7} 7 ${18 + (i % 2) * 7}z`} />)}
          </g>
          <path d={D} fill="none" stroke="var(--dots)" strokeWidth={2} strokeLinecap="round" strokeDasharray="0 5" />
          <path d={D} pathLength={1} fill="none" stroke="var(--shade)" strokeOpacity={0.55} strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={`${shown} 1`} />
          <path d={D} pathLength={1} fill="none" stroke={tone} strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={`${shown} 1`} />
          {MARKS.map((q) => {
            const [mx, my] = at(q), on = shown >= q;
            return (
              <g key={q}>
                {on && fresh(q) && <circle className="sm-ring" cx={mx} cy={my} r={9} fill="none" stroke="var(--tone)" strokeWidth={1.2} />}
                <path d={`M${mx} ${my - 3}l3 3-3 3-3-3z`} fill={on ? "var(--tone)" : "var(--l)"} stroke={on ? "var(--lit)" : "var(--dots)"} strokeWidth={1} />
              </g>
            );
          })}
          {CAMPS.map((q) => {
            const [cx, cy] = at(q), tent = `M${cx - 8} ${cy + 1}L${cx} ${cy - 9}L${cx + 8} ${cy + 1}z`, door = `M${cx - 3} ${cy + 1}L${cx} ${cy - 4.5}L${cx + 3} ${cy + 1}z`;
            return shown >= q ? (
              <g key={q}>
                {fresh(q) && <circle className="sm-ring" cx={cx} cy={cy - 4} r={16} fill="none" stroke="var(--tone)" strokeWidth={1.5} />}
                <circle cx={cx} cy={cy - 4} r={11} fill="var(--tone)" opacity={0.18} />
                <g className={fresh(q) ? "sm-pop" : undefined}>
                  <path d={tent} fill="var(--tone)" stroke="var(--tone)" strokeWidth={1.5} strokeLinejoin="round" />
                  <path d={door} fill="var(--color-warning)" />
                </g>
              </g>
            ) : (
              <g key={q} fill="none" stroke="var(--dots)" strokeWidth={1.2} strokeLinejoin="round">
                <path d={tent} fill="var(--l)" fillOpacity={0.6} />
                <path d={door} />
              </g>
            );
          })}
          <path d="M262 36V14" stroke="var(--ink)" strokeWidth={1.5} strokeLinecap="round" opacity={top ? 0.9 : 0.5} />
          {top ? (
            <g className={fresh(1) ? "sm-plant" : undefined}>
              <path className="sm-wave" d={FLAG} fill="var(--win)" />
              <path className={fresh(1) ? "sm-pop" : undefined} d="M248 18l-6-3M246 28h-6M276 32l6 2M284 9l5-3" stroke="var(--win)" strokeWidth={1.5} strokeLinecap="round" />
            </g>
          ) : (
            <path d={FLAG} fill="none" stroke="var(--ink)" strokeDasharray="2 2" opacity={0.5} />
          )}
          <g transform={`translate(${x} ${y})`}>
            <circle r={9} fill={tone} opacity={0.25} />
            <circle r={5} fill={tone} stroke={mix("var(--lit)", 60, "#fff")} strokeWidth={2} />
          </g>
        </svg>
      </div>
      <div className="absolute top-2.5 left-2.5 rounded-xl px-2.5 py-1.5 ring-1 ring-white/15 backdrop-blur-md sm:top-3.5 sm:left-3.5 sm:px-3.5 sm:py-2.5 lg:top-4 lg:left-4"
        style={{ color: "var(--ink)", background: sky?.glass ?? "color-mix(in oklab,var(--color-surface) 80%,transparent)" }}>
        <p className="text-sm font-semibold tracking-tight sm:text-base xl:text-lg">{`${name} · ${metres.toLocaleString("en-US")} m${next ? "" : " 🏔️"}`}</p>
        <p className={`mt-0.5 text-xs tabular-nums xl:text-sm ${sky ? "" : "text-muted"}`}>{[`${done} of ${total} days`, togo].filter(Boolean).join(" · ")}</p>
      </div>
    </div>
  );
}

// ---- Celebrate ----
// Celebration moments (see DESIGN.md). Plain DOM helpers built on the Web Animations API: call them from the event
// handler of the user's own click, on a false → true transition, and never while rendering, on load or on a refresh.
// They're fire-and-forget, clean up after themselves and do nothing under prefers-reduced-motion (the announcement still speaks).

const calm = () => typeof window === "undefined" || matchMedia("(prefers-reduced-motion: reduce)").matches;
const COLORS = ["accent", "success", "warning"];

/** Tier 1, a subtask is ticked: the checkbox pops (1 → 1.15 → 1). */
export function pop(el?: Element | null) {
  if (el && !calm()) el.animate([{ scale: 1 }, { scale: 1.15 }, { scale: 1 }], { duration: 260, easing: "ease-out" });
}

/** Tier 2, a goal completes: its emoji (or icon) hops. Pass an element that survives the re-render. */
export function bounce(el?: Element | null) {
  if (el && !calm())
    el.animate(
      [{ translate: "0 0", scale: 1 }, { translate: "0 -6px", scale: 1.2, offset: 0.35 }, { translate: "0 0", scale: 0.95, offset: 0.7 }, { translate: "0 0", scale: 1 }],
      { duration: 520, easing: "cubic-bezier(.3,.7,.4,1)" },
    );
}

let live: HTMLElement | null = null;
/** A polite screen-reader message, through one persistent live region. */
export function announce(message: string) {
  if (typeof document === "undefined") return;
  if (!live?.isConnected) {
    live = document.body.appendChild(document.createElement("div"));
    live.setAttribute("role", "status");
    live.className = "sr-only";
  }
  live.textContent = "";
  setTimeout(() => live && (live.textContent = message), 100); // a fresh change, so it's read even when repeated
}

/** Tier 3, the day completes: a ~1 s confetti burst from `from` (24 pieces in accent, success and warning), plus `message` for screen readers. */
export function celebrate(from?: Element | null, message = "Day complete!") {
  announce(message);
  if (!from || calm()) return;
  const r = from.getBoundingClientRect();
  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = `position:fixed;left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;z-index:60;pointer-events:none`;
  for (let i = 0; i < 24; i++) {
    const bit = layer.appendChild(document.createElement("i"));
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.4, speed = 60 + Math.random() * 80; // an upward fan
    const [dx, dy, spin] = [Math.cos(angle) * speed, Math.sin(angle) * speed, (Math.random() - 0.5) * 720];
    bit.style.cssText = `position:absolute;left:-3px;top:-4px;width:${i % 3 ? 6 : 7}px;height:${i % 3 ? 9 : 7}px;border-radius:${i % 3 ? 2 : 9}px;background:var(--color-${COLORS[i % 3]})`;
    bit.animate(
      [
        { transform: "translate(0,0) rotate(0) scale(.5)", opacity: 1, easing: "cubic-bezier(.15,.7,.35,1)" },
        { transform: `translate(${dx}px,${dy}px) rotate(${spin / 2}deg) scale(1)`, opacity: 1, offset: 0.45, easing: "cubic-bezier(.5,0,.9,.6)" },
        { transform: `translate(${dx * 1.4}px,${dy + 110}px) rotate(${spin}deg) scale(.9)`, opacity: 0 },
      ],
      { duration: 900 + Math.random() * 300, fill: "forwards" },
    );
  }
  document.body.append(layer);
  setTimeout(() => layer.remove(), 1300);
}
