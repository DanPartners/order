"use client";

import { ArrowLeft, ArrowRight, Check, ChevronDown, Minus, Plus, X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { Collapse } from "@/stageshow/kit/motion/Collapse";

export function Kicker({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <p className={`type-label text-ink-soft ${className}`}>{children}</p>;
}

/**
 * The pieces below are the design tokens as components, with the same names
 * and props as the dashboard's: a page builds from these and from the type-*,
 * notice and field classes in globals.css, and does not write a label, a
 * field or a notice out by hand. Their look is the ordering site's own
 * (DAN-100): round, soft and in the shop's colour.
 *
 * This site is used by thumb, so its buttons and text boxes are a step taller
 * than the least a control may be (min-h-control), with larger words.
 */

/** The small capital label over a field or a group. For a field, pass the field's id. */
export function Label({ htmlFor, className = "", children }: { htmlFor?: string; className?: string; children: React.ReactNode }) {
  const style = `type-label text-ink-soft ${className}`;
  return htmlFor ? (
    <label htmlFor={htmlFor} className={style}>
      {children}
    </label>
  ) : (
    <span className={`block ${style}`}>{children}</span>
  );
}

/** A hint under a field, or a line of small print. */
export function Hint({ id, className = "", children }: { id?: string; className?: string; children: React.ReactNode }) {
  return (
    <p id={id} className={`type-hint text-ink-soft ${className}`}>
      {children}
    </p>
  );
}

/**
 * A message in the page's flow, for errors and notes. Plain is a quiet note;
 * `alert` is something wrong (it is read out at once), `warn` is a state to
 * know before going on (the shop is closed), `strong` is what must not be
 * missed, and `ok` is something that went well.
 */
export function Notice({
  tone = "plain",
  className = "",
  children,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement> & { tone?: "plain" | "alert" | "warn" | "strong" | "ok" }) {
  const style = { plain: "notice border-l-rule text-ink-soft", alert: "notice border-l-bad text-bad-ink", warn: "notice border-l-warn text-ink", strong: "notice-strong", ok: "notice border-l-ok" }[tone];
  return (
    <p role={tone === "alert" ? "alert" : tone === "plain" ? undefined : "status"} {...props} className={`${style} type-hint ${className}`}>
      {children}
    </p>
  );
}

/**
 * A choice of a few, side by side: the language (DAN-114, after the website's
 * hero demo and the dashboard's switch). A track in the 6.5% tint, 2px from
 * its segments; the chosen one sits on the surface with a ring and a small
 * shadow, and that highlight slides to a new choice. The segments are
 * `Segment`s; the one pressed is the one chosen.
 */
export function Segmented({ label, className = "", children, ...props }: React.HTMLAttributes<HTMLDivElement> & { label: string }) {
  const track = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  // Every render: the chosen segment may have changed, or its words.
  useLayoutEffect(() => {
    const box = track.current;
    const knob = mark.current;
    if (!box || !knob) return;
    const place = () => {
      const chosen = box.querySelector<HTMLElement>(':scope > [aria-pressed="true"]');
      if (!chosen) {
        knob.style.opacity = "0";
        return;
      }
      // The first placing is where it is, with no slide in from the edge.
      const first = knob.dataset.placed !== "true";
      if (first) knob.style.transition = "none";
      knob.style.width = `${chosen.offsetWidth}px`;
      knob.style.height = `${chosen.offsetHeight}px`;
      knob.style.transform = `translate(${chosen.offsetLeft}px, ${chosen.offsetTop}px)`;
      knob.style.opacity = "1";
      if (first) {
        void knob.offsetWidth;
        knob.style.transition = "";
        knob.dataset.placed = "true";
      }
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(box);
    return () => resized.disconnect();
  });
  return (
    <div ref={track} role="group" aria-label={label} {...props} className={`relative inline-flex rounded-full bg-tint-2 p-0.5 ${className}`}>
      <span ref={mark} aria-hidden className="segment-mark pointer-events-none absolute top-0 left-0 rounded-full bg-card opacity-0 shadow-knob" />
      {children}
    </div>
  );
}

/** One segment of a `Segmented` switch. It is drawn 36px tall and takes a tap 44px tall. */
export function Segment({
  pressed,
  className = "",
  ...props
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "type"> & { pressed: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      {...props}
      className={`press relative z-10 min-h-9 cursor-pointer rounded-full px-3.5 font-display text-sm after:absolute after:inset-x-0 after:-inset-y-1 ${pressed ? "text-ink" : "text-ink-soft hover:text-ink"} ${className}`}
    />
  );
}

/** A button that is only a picture or a sign. Its name goes in `label`, for a screen reader. */
export function IconButton({
  label,
  className = "",
  children,
  ...props
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "type" | "aria-label"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      {...props}
      className={`press grid size-control shrink-0 cursor-pointer place-items-center rounded-full bg-ink text-paper hover:bg-ink-deep disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
    >
      {children}
    </button>
  );
}

/**
 * A second action: a way back, or something offered beside the main button.
 * Filled, so it reads as a control, not as words on the paper. Its words are
 * one size wherever it is, a step under the page's, so the pill takes little
 * room from what it sits beside (DAN-189).
 */
export function LinkButton({ className = "", ...props }: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "type">) {
  return (
    <button
      type="button"
      {...props}
      className={`press inline-flex min-h-control cursor-pointer items-center gap-1.5 rounded-full border border-rule bg-card px-3 text-sm font-medium text-ink hover:bg-card-tint disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
    />
  );
}

/** A filled − or + for a quantity, large enough for a thumb. */
export function QtyButton({
  label,
  tone = "ink",
  className = "",
  children,
  ...props
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "type" | "aria-label"> & { label: string; tone?: "ink" | "accent" }) {
  const fill = tone === "accent" ? "bg-accent text-on-accent hover:bg-accent-deep" : "bg-ink text-paper hover:bg-ink-deep";
  return (
    <button
      type="button"
      aria-label={label}
      {...props}
      className={`press grid size-control shrink-0 cursor-pointer place-items-center rounded-full ${fill} disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
    >
      {children}
    </button>
  );
}

export function Button({
  variant = "ink",
  className = "",
  ...props
}: React.ComponentProps<"button"> & { variant?: "ink" | "accent" | "line" | "ghost" }) {
  // A filled button keeps its colour under the pointer, one step darker, never grey (DAN-114).
  const styles = {
    ink: "bg-ink text-paper hover:bg-ink-deep",
    accent: "bg-accent text-on-accent hover:bg-accent-deep",
    line: "border border-rule bg-card text-ink hover:bg-card-tint",
    ghost: "border border-rule bg-card text-ink hover:bg-card-tint",
  }[variant];
  return (
    <button
      {...props}
      className={`press inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-center font-display text-[1.0625rem] leading-none disabled:cursor-not-allowed disabled:opacity-40 ${styles} ${className}`}
    />
  );
}

export function Field({
  label,
  hint,
  error,
  id,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string | null; id: string }) {
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <input
        id={id}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        {...props}
        className="mt-1.5 field min-h-12 text-lg outline-none"
      />
      {/* The error opens its own line; the hint stays where it is under it. */}
      <Collapse open={Boolean(error)}>
        {error ? (
          <p id={`${id}-error`} className="pt-1.5 type-hint font-medium text-bad-ink" role="alert">
            {error}
          </p>
        ) : null}
      </Collapse>
      {hint ? (
        <Hint id={`${id}-hint`} className="mt-1.5">
          {hint}
        </Hint>
      ) : null}
    </div>
  );
}

/**
 * The icons: one set (lucide), one stroke, sized by the class (16 to 20px).
 * None is drawn by hand (DAN-114).
 */
const STROKE = 2.25;

export function PlusIcon({ className = "size-4" }: { className?: string }) {
  return <Plus className={className} strokeWidth={STROKE} aria-hidden />;
}

export function MinusIcon({ className = "size-4" }: { className?: string }) {
  return <Minus className={className} strokeWidth={STROKE} aria-hidden />;
}

/** A tick, for a choice that is taken. */
export function TickIcon({ className = "size-4" }: { className?: string }) {
  return <Check className={className} strokeWidth={STROKE} aria-hidden />;
}

/** An arrow for the way on, or back (pointing left). */
export function ArrowIcon({ back = false, className = "size-4" }: { back?: boolean; className?: string }) {
  const Icon = back ? ArrowLeft : ArrowRight;
  return <Icon className={className} strokeWidth={STROKE} aria-hidden />;
}

/** A cross, for closing a sheet. */
export function CloseIcon({ className = "size-5" }: { className?: string }) {
  return <X className={className} strokeWidth={STROKE} aria-hidden />;
}

/** A chevron down, for putting a sheet away. */
export function DownIcon({ className = "size-5" }: { className?: string }) {
  return <ChevronDown className={className} strokeWidth={STROKE} aria-hidden />;
}
