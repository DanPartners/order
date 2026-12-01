"use client";

import { Collapse } from "@/stageshow/kit/motion/Collapse";

export function Kicker({ children }: { children: React.ReactNode }) {
  return <p className="type-label text-ink-soft">{children}</p>;
}

/**
 * The pieces below are the design tokens as components, with the same names
 * and props as the dashboard's: a page builds from these and from the type-*,
 * notice and field classes in globals.css, and does not write a label, a
 * field or a notice out by hand.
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
 * `alert` is something wrong (it is read out at once), `strong` is what must
 * not be missed, and `ok` is something that went well.
 */
export function Notice({
  tone = "plain",
  className = "",
  children,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement> & { tone?: "plain" | "alert" | "strong" | "ok" }) {
  const style = { plain: "notice border-rule text-ink-soft", alert: "notice", strong: "notice-strong", ok: "notice border-ok" }[tone];
  return (
    <p role={tone === "alert" ? "alert" : tone === "plain" ? undefined : "status"} {...props} className={`${style} type-hint ${className}`}>
      {children}
    </p>
  );
}

/** One choice of several, or something switched on: pressed is ink on paper turned round. */
export function Toggle({
  pressed,
  className = "",
  ...props
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "type"> & { pressed: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      {...props}
      className={`press min-h-control cursor-pointer border px-3 font-display ${pressed ? "border-ink bg-ink text-paper" : "border-rule text-ink-soft hover:bg-paper-deep"} ${className}`}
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
    <button type="button" aria-label={label} {...props} className={`press grid size-control cursor-pointer place-items-center border border-rule active:bg-paper-deep disabled:cursor-not-allowed disabled:opacity-40 ${className}`}>
      {children}
    </button>
  );
}

/** A button that reads as a link: a way back, or something offered quietly. In the colour of this site's links. */
export function LinkButton({ className = "", ...props }: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "type">) {
  return <button type="button" {...props} className={`press min-h-control cursor-pointer text-accent-ink underline disabled:cursor-not-allowed disabled:opacity-40 ${className}`} />;
}

export function Button({
  variant = "ink",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "ink" | "accent" | "line" | "ghost" }) {
  const styles = {
    ink: "bg-ink text-paper hover:opacity-90",
    accent: "bg-accent text-on-accent hover:bg-accent-deep",
    line: "border border-rule bg-paper-raised text-ink hover:bg-paper-deep",
    ghost: "text-ink hover:bg-paper-deep",
  }[variant];
  return (
    <button
      {...props}
      className={`press inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 px-4 text-center font-display text-lg leading-none disabled:cursor-not-allowed disabled:opacity-40 ${styles} ${className}`}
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
        className="mt-1 field min-h-12 text-lg outline-none"
      />
      {/* The error opens its own line; the hint stays where it is under it. */}
      <Collapse open={Boolean(error)}>
        {error ? (
          <p id={`${id}-error`} className="pt-1 type-hint text-accent-ink" role="alert">
            {error}
          </p>
        ) : null}
      </Collapse>
      {hint ? (
        <Hint id={`${id}-hint`} className="mt-1">
          {hint}
        </Hint>
      ) : null}
    </div>
  );
}
