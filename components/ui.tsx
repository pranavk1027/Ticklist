"use client";

// Ticklist design system primitives. Tokens live in app/globals.css; usage rules in DESIGN.md.
import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Check, LoaderCircle, Quote, SmilePlus, X, type LucideIcon } from "lucide-react";
import type { DayStatus } from "@/lib/shared";

/** Joins class names, skipping falsy ones. It does not resolve conflicting utilities. */
export const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

const clamp = (v: number) => Math.min(100, Math.max(0, Number.isFinite(v) ? v : 0));

// ---------- Button ----------
const variants = {
  primary: "bg-accent text-accent-fg shadow-xs hover:bg-accent/90",
  secondary: "border border-border-strong bg-surface shadow-xs hover:bg-subtle",
  ghost: "text-muted hover:bg-subtle hover:text-foreground",
  danger: "bg-danger text-danger-fg shadow-xs hover:bg-danger/90",
};
const sizes = { sm: "h-8 px-3 text-sm", md: "h-10 px-4 text-sm", lg: "h-11 px-5 text-base", icon: "size-9", "icon-sm": "size-7" };
type ButtonVariant = keyof typeof variants;
type ButtonSize = keyof typeof sizes;

/** Button classes, also for styling a <Link> as a button. */
export const buttonClass = (variant: ButtonVariant = "primary", size: ButtonSize = "md") =>
  cn(
    "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap select-none transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
    variants[variant],
    sizes[size],
  );

type ButtonProps = ComponentProps<"button"> & { variant?: ButtonVariant; size?: ButtonSize; loading?: boolean };

/** Defaults to type="button": pass type="submit" in forms. Icon-only buttons need aria-label. */
export function Button({ variant, size, loading, className, children, disabled, type = "button", ...props }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={cn(buttonClass(variant, size), className)} {...props}>
      {loading && <LoaderCircle className="animate-spin" aria-hidden />}
      {loading && size?.startsWith("icon") ? null : children}
    </button>
  );
}

// ---------- Form ----------
export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "h-10 w-full min-w-0 rounded-lg border border-border-strong bg-surface px-3 text-base outline-hidden transition-[border-color,box-shadow] placeholder:text-muted focus:border-accent focus:ring-4 focus:ring-accent/15 disabled:opacity-50 aria-invalid:border-danger sm:text-sm",
        className,
      )}
      {...props}
    />
  );
}

/** Label + control + hint/error. Use `group` when it wraps several controls (Pills, a list of inputs). */
export function Field({ label, hint, error, group, className, children }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; group?: boolean; className?: string; children: ReactNode }) {
  const id = useId();
  const Tag = group ? "div" : "label";
  return (
    <Tag role={group ? "group" : undefined} aria-labelledby={group ? id : undefined} className={cn("grid gap-1.5 text-sm", className)}>
      <span id={id} className="font-medium">{label}</span>
      {children}
      {error ? <span role="alert" className="text-xs text-danger">{error}</span> : hint && <span className="text-xs text-muted">{hint}</span>}
    </Tag>
  );
}

/** Native checkbox, styled. With `label` it becomes a full row and the text is struck through when checked. */
export function Checkbox({ label, className, ...props }: Omit<ComponentProps<"input">, "type"> & { label?: ReactNode }) {
  const box = (
    <span className="inline-grid size-5 shrink-0 place-items-center">
      <input
        type="checkbox"
        className={cn("peer col-start-1 row-start-1 size-5 cursor-pointer appearance-none rounded-md border-[1.5px] border-muted/80 bg-surface transition-colors checked:border-success checked:bg-success disabled:cursor-default disabled:opacity-50", className)}
        {...props}
      />
      <Check aria-hidden strokeWidth={3} className="pointer-events-none col-start-1 row-start-1 size-3.5 text-success-fg opacity-0 transition-opacity peer-checked:opacity-100" />
    </span>
  );
  if (!label) return box;
  return (
    <label className="group/check flex min-w-0 flex-1 cursor-pointer items-center gap-3">
      {box}
      <span className="min-w-0 flex-1 text-sm wrap-anywhere transition-colors group-has-checked/check:text-muted group-has-checked/check:line-through">{label}</span>
    </label>
  );
}

/** A row of toggle chips (challenge switcher, duration presets). The selected chip is inverted. */
export function Pills<T extends string | number>({ options, value, onChange, label, className }: { options: { value: T; label: ReactNode }[]; value: T; onChange: (value: T) => void; label: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn("-m-1 flex gap-2 overflow-x-auto p-1 [scrollbar-width:none]", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 text-sm font-medium whitespace-nowrap text-muted transition-colors hover:bg-subtle hover:text-foreground aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- Layout & display ----------
export const cardClass = "rounded-2xl border border-border bg-surface p-4 shadow-xs sm:p-5";

/** Always padded (p-4 / sm:p-5): don't override the padding. */
export function Card({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn(cardClass, className)} {...props} />;
}

export function PageHeader({ title, description, leading, actions }: { title: ReactNode; description?: ReactNode; leading?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
      {leading}
      {/* basis-40: below ~10rem of room the actions wrap to their own line instead of squeezing the title */}
      <div className="min-w-0 grow basis-40">
        <h1 className="truncate text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  );
}

const tones = {
  neutral: "bg-subtle text-muted",
  accent: "bg-accent-soft text-accent",
  success: "bg-success-soft text-success",
  danger: "bg-danger-soft text-danger",
  warning: "bg-warning-soft text-warning",
};
type Tone = keyof typeof tones;

export function Badge({ tone = "neutral", className, ...props }: ComponentProps<"span"> & { tone?: Tone }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap [&_svg]:size-3", tones[tone], className)} {...props} />;
}

const avatarColors = [
  "bg-indigo-100 text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300",
  "bg-violet-100 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300",
  "bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-400/15 dark:text-fuchsia-300",
  "bg-pink-100 text-pink-700 dark:bg-pink-400/15 dark:text-pink-300",
  "bg-orange-100 text-orange-800 dark:bg-orange-400/15 dark:text-orange-300",
  "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300",
  "bg-cyan-100 text-cyan-800 dark:bg-cyan-400/15 dark:text-cyan-300",
  "bg-sky-100 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300",
];
const avatarSizes = { sm: "size-6 text-[10px]", md: "size-9 text-xs", lg: "size-12 text-base" };

/** Decorative (always show the name next to it): the photo at `src`, else initials in a colour that's stable per person
 *  id. A photo that fails to load falls back to the initials. */
export function Avatar({ name, id, src, size = "md", className }: { name: string; id: number; src?: string | null; size?: keyof typeof avatarSizes; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null); // the src that failed, so a new photo gets a fresh try
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => Array.from(w)[0]).join("").toUpperCase();
  if (src && failed !== src)
    // eslint-disable-next-line @next/next/no-img-element -- a small same-origin photo; next/image adds nothing here
    return <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(src)} className={cn("shrink-0 rounded-full bg-subtle object-cover", avatarSizes[size], className)} />;
  return (
    <span aria-hidden className={cn("inline-grid shrink-0 place-items-center rounded-full font-semibold select-none", avatarColors[Math.abs(id) % avatarColors.length], avatarSizes[size], className)}>
      {initials || "?"}
    </span>
  );
}

/** 0–100. Turns green at 100. */
export function ProgressBar({ value, label, className }: { value: number; label?: string; className?: string }) {
  const v = clamp(value);
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} className={cn("h-1.5 w-full overflow-hidden rounded-full bg-border", className)}>
      <div className={cn("h-full rounded-full transition-[width] duration-500 ease-out", v >= 100 ? "bg-success" : "bg-accent")} style={{ width: `${v}%` }} />
    </div>
  );
}

/** 0–100 ring with the percentage in the middle. Turns green at 100. */
export function ProgressRing({ value, size = 44, stroke = 4, label, className }: { value: number; size?: number; stroke?: number; label?: string; className?: string }) {
  const v = clamp(value);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} className={cn("relative inline-grid shrink-0 place-items-center", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-border" />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap={v > 0 ? "round" : "butt"}
          strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)}
          className={cn("transition-[stroke-dashoffset] duration-700 ease-out", v >= 100 ? "stroke-success" : "stroke-accent")}
        />
      </svg>
      <span className="relative text-xs font-semibold tabular-nums">{`${Math.round(v)}%`}</span>
    </div>
  );
}

/** Counts up from 0 to `to` once, when it mounts (about 700 ms, instant under reduced motion). Later changes, such as
 *  a data refresh, show at once. */
function CountUp({ to }: { to: number }) {
  const [k, setK] = useState(0);
  useEffect(() => {
    const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 700, start = performance.now();
    let id = requestAnimationFrame(function tick(now) {
      const t = ms ? Math.min((now - start) / ms, 1) : 1;
      setK(1 - (1 - t) ** 3);
      if (t < 1) id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, []);
  return Math.round(to * k);
}

const washes: Record<Tone, string> = { neutral: "from-subtle", accent: "from-accent-soft", success: "from-success-soft", danger: "from-danger-soft", warning: "from-warning-soft" };
const bars: Record<Tone, string> = { neutral: "bg-border-strong", accent: "bg-accent", success: "bg-success", danger: "bg-danger", warning: "bg-warning" };

/**
 * A stat tile (renders its own Card): a toned icon chip and label, a big value with an optional small `unit` (a number
 * counts up once on mount), a `hint`, an optional `visual` at the top right (a Badge, a ring) and an optional decorative
 * `progress` bar (0–100) along the bottom. `highlight` adds a soft wash of the tone, for a moment worth celebrating.
 */
export function Stat({ label, value, unit, hint, icon, tone = "neutral", visual, progress, highlight, className }: {
  label: ReactNode; value: ReactNode; unit?: ReactNode; hint?: ReactNode; icon?: ReactNode; tone?: Tone; visual?: ReactNode; progress?: number; highlight?: boolean; className?: string;
}) {
  return (
    <div className={cn(cardClass, "flex min-w-0 flex-col", highlight && `bg-linear-to-br to-surface to-60% ${washes[tone]}`, className)}>
      <div className="flex items-center gap-2">
        {icon && <span className={cn("grid size-7 shrink-0 place-items-center rounded-lg [&_svg]:size-4", tones[tone], highlight && "ring-4 ring-current/10")}>{icon}</span>}
        <span className="min-w-0 truncate text-xs font-medium text-muted">{label}</span>
        {visual && <span className="ml-auto shrink-0">{visual}</span>}
      </div>
      <div className="mt-3 flex items-baseline gap-1 tabular-nums">
        <span className="text-2xl font-semibold tracking-tight sm:text-3xl">{typeof value === "number" ? <CountUp to={value} /> : value}</span>
        {unit && <span className={cn("text-sm font-medium text-muted", unit === "%" && "-ml-1")}>{unit}</span>}
      </div>
      {hint && <div className="mt-1 truncate text-xs text-muted">{hint}</div>}
      {progress !== undefined && (
        <div aria-hidden className="mt-auto pt-3">
          <div className="h-1 overflow-hidden rounded-full bg-border">
            <div className={cn("h-full rounded-full transition-[width] duration-700 ease-out", bars[tone])} style={{ width: `${clamp(progress)}%` }} />
          </div>
        </div>
      )}
    </div>
  );
}

export function EmptyState({ icon, title, description, action, className }: { icon: ReactNode; title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center rounded-2xl border border-dashed border-border-strong px-6 py-12 text-center", className)}>
      <div className="mb-4 grid size-12 place-items-center rounded-xl bg-accent-soft text-accent [&_svg]:size-6">{icon}</div>
      <p className="font-semibold">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-lg bg-border/60", className)} />;
}

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-8 shrink-0", className)}>
      <rect width="32" height="32" rx="9" className="fill-accent" />
      <path d="M9.5 16.5l4.5 4.5 8.5-9.5" fill="none" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" className="stroke-accent-fg" />
    </svg>
  );
}

// ---------- Dialog ----------
/**
 * Native <dialog>: Esc, backdrop click and the X button all call onClose. Children mount only while
 * open, so form state resets on every open. side="left" is the mobile nav drawer (no header).
 */
export function Dialog({ open, onClose, title, side = "center", className, children }: { open: boolean; onClose: () => void; title: string; side?: "center" | "left"; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (open && !d?.open) d?.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      // A backdrop press closes the dialog, unless an EmojiPicker popover is open: then that press only dismisses the picker.
      onMouseDown={(e) => e.target === e.currentTarget && !e.currentTarget.querySelector(":popover-open") && e.currentTarget.close()}
      className={cn(
        "bg-surface p-0 text-foreground backdrop:bg-black/40 backdrop:backdrop-blur-[2px]",
        side === "left"
          ? "m-0 h-dvh max-h-none w-72 max-w-[85vw] border-r border-border open:animate-slide-in"
          : "m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-border shadow-xl open:animate-pop",
        className,
      )}
    >
      {open && side === "left" && <div className="h-full">{children}</div>}
      {open && side === "center" && (
        <div className="p-5 sm:p-6">
          <div className="mb-5 flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
            <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}><X /></Button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

// ---------- Emoji & quote ----------
const EMOJIS = [
  ["Mood", "😀 😊 😌 😎 🤩 🥳 😤 😅 🥵 😴 😢 😡"],
  ["Body & health", "💪 🏃 🧘 🚴 🏊 🥗 💧 🛌"],
  ["Mind & work", "📚 🧠 ✍️ 💻 🎯 🎨 🎸 📝"],
  ["Life", "🌱 ☀️ 🙏 ❤️ 💰 🧹 📵 ⭐ 🔥 🏆"],
];
// Anchored under the trigger (flips to stay on-screen). Without anchor positioning it falls back to the popover's centered default.
const anchored = "supports-[position-area:bottom]:m-0 supports-[position-area:bottom]:my-1.5 [position-area:bottom_span-right] [position-try-fallbacks:flip-block,flip-inline,flip-block_flip-inline]";

/**
 * A curated emoji picker. The panel is a popover (top layer), so it works inside Dialog: Esc or an outside click
 * closes it and focus returns to the trigger. size="md" matches Input; "sm" sits inline before a title.
 * Don't put it inside a <label> (a non-group Field or Checkbox label): a click on the label would open it.
 */
export function EmojiPicker({ value, onChange, label, size = "md", className }: { value: string | null; onChange: (emoji: string | null) => void; label: string; size?: "sm" | "md"; className?: string }) {
  const id = useId();
  const anchor = `--e${id.replace(/[^\w-]/g, "")}`;
  const [open, setOpen] = useState(false); // the grid mounts only while open
  const pick = (emoji: string | null) => {
    onChange(emoji);
    document.getElementById(id)?.hidePopover();
  };
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        aria-haspopup="dialog"
        aria-label={`${label}: ${value ?? "none"}`}
        title={label}
        style={{ anchorName: anchor }}
        className={cn(
          "grid shrink-0 place-items-center rounded-lg leading-none transition-colors hover:bg-subtle [&_svg]:size-4",
          size === "md" ? "size-10 border border-border-strong bg-surface text-xl" : "size-7 text-base",
          !value && "text-muted hover:text-foreground",
          className,
        )}
      >
        {value ?? <SmilePlus aria-hidden />}
      </button>
      <div
        id={id}
        popover="auto"
        role="dialog"
        aria-label={label}
        style={{ positionAnchor: anchor }}
        onBeforeToggle={(e) => e.newState === "open" && flushSync(() => setOpen(true))}
        onToggle={(e) => {
          const panel = e.currentTarget;
          if (e.newState === "closed") setOpen(false);
          else (panel.querySelector<HTMLElement>("[aria-pressed=true]") ?? panel.querySelector("button"))?.focus();
        }}
        className={cn("h-max w-max rounded-xl border border-border bg-surface p-2 text-foreground shadow-xl open:animate-pop", anchored)}
      >
        {open && (
          <>
            {EMOJIS.map(([group, list]) => (
              <div key={group} role="group" aria-label={group}>
                <p aria-hidden className="px-1.5 py-1 text-xs font-medium text-muted">{group}</p>
                <div className="grid grid-cols-8">
                  {list.split(" ").map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      aria-pressed={emoji === value}
                      onClick={() => pick(emoji)}
                      className="grid size-9 place-items-center rounded-lg text-xl transition hover:bg-subtle active:scale-90 aria-pressed:bg-accent-soft aria-pressed:inset-ring-1 aria-pressed:inset-ring-accent"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <div className="mt-1.5 border-t pt-1.5">
              <Button variant="ghost" size="sm" className="w-full justify-start" disabled={!value} onClick={() => pick(null)}>
                <X /> Remove emoji
              </Button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

/** Quote of the day: a calm block that reads well from 5 to 30 words. */
export function QuoteCard({ text, author, className }: { text: string; author: string; className?: string }) {
  return (
    <figure aria-label="Quote of the day" className={cn("flex items-start gap-3 rounded-2xl border border-border bg-linear-to-br from-accent-soft to-surface to-70% p-4 shadow-xs sm:gap-4 sm:p-5", className)}>
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface text-accent shadow-xs ring-1 ring-border">
        <Quote className="size-4 fill-current" />
      </span>
      <div className="min-w-0">
        <blockquote className="text-[15px]/6 font-medium text-pretty sm:text-base/7">{text}</blockquote>
        <figcaption className="mt-1 text-xs font-medium tracking-wider text-muted uppercase">{author}</figcaption>
      </div>
    </figure>
  );
}

// ---------- Calendar day status ----------
/** How a DayStatus looks in badges, dots and strips (the calendar draws its own ink). Never color alone: done ✓, missed ✗, today • + ring. */
export const dayMeta: Record<DayStatus, { label: string; tone: Tone; cell: string }> = {
  done: { label: "Done", tone: "success", cell: "bg-success text-success-fg font-semibold" },
  missed: { label: "Missed", tone: "danger", cell: "bg-danger-soft text-danger font-medium" },
  today: { label: "Today", tone: "accent", cell: "bg-accent-soft text-accent font-semibold inset-ring-2 inset-ring-accent" },
  upcoming: { label: "Upcoming", tone: "neutral", cell: "bg-subtle text-muted inset-ring-1 inset-ring-border" },
  outside: { label: "Not in challenge", tone: "neutral", cell: "text-muted/50" },
};
const dayIcons: Partial<Record<DayStatus, LucideIcon>> = { done: Check, missed: X };

function DayMark({ status, className }: { status: DayStatus; className: string }) {
  const Icon = dayIcons[status];
  if (Icon) return <Icon aria-hidden strokeWidth={3} className={className} />;
  return <span aria-hidden className={cn(className, "grid place-items-center")}>{status === "today" && <span className="size-1 rounded-full bg-current" />}</span>;
}

/** A 16px status square for mini strips and legends. Decorative: label the surrounding element. */
export function DayDot({ status, className }: { status: DayStatus; className?: string }) {
  return (
    <span aria-hidden title={dayMeta[status].label} className={cn("inline-grid size-4 shrink-0 place-items-center rounded-[5px]", dayMeta[status].cell, className)}>
      <DayMark status={status} className="size-2.5" />
    </span>
  );
}
