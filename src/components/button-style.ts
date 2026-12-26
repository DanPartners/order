/**
 * How a button looks (RK, 22 Dec 2026, DAN-191), for the links that are
 * buttons too: 12px corners, 54px tall, the widest thing on its card. It waits in
 * grey, its words still readable, until it can be pressed. A filled one keeps
 * its colour under the pointer, one step darker, never grey (DAN-114).
 */
const SHAPE =
  "press [--press:0.98] inline-flex min-h-[3.375rem] cursor-pointer items-center justify-center gap-2 rounded-control px-6 text-center font-display text-[1.0625rem] leading-tight disabled:cursor-not-allowed disabled:border-transparent disabled:bg-tint-2 disabled:text-ink-soft aria-busy:cursor-default";

const FILL = {
  ink: "bg-ink text-paper hover:bg-ink-deep",
  accent: "bg-accent text-on-accent hover:bg-accent-deep",
  line: "border border-edge bg-card text-ink hover:bg-card-tint",
  ghost: "border border-edge bg-card text-ink hover:bg-card-tint",
} as const;

export type ButtonVariant = keyof typeof FILL;

export function buttonClass(variant: ButtonVariant = "ink", className = ""): string {
  return `${SHAPE} ${FILL[variant]} ${className}`;
}

/**
 * A second action: a way back, or something offered beside the main button.
 * Filled, so it reads as a control, not as words on the paper. Its words are
 * one size wherever it is, a step under the page's, so the button takes little
 * room from what it sits beside (DAN-189).
 */
export function pillClass(className = ""): string {
  return `press inline-flex min-h-control cursor-pointer items-center gap-1.5 rounded-control border border-edge bg-card px-3.5 text-sm font-medium text-ink hover:bg-card-tint disabled:cursor-not-allowed disabled:opacity-40 aria-busy:cursor-default ${className}`;
}
