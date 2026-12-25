"use client";

import { useRef } from "react";
import { useI18n } from "@/lib/i18n";
import { States } from "@/stageshow/kit/motion/States";
import { Spinner } from "@/stageshow/kit/parts/Spinner";
import { Button, TickIcon } from "./ui";

/**
 * The foot of the paper bill (DAN-66, DAN-101, DAN-114): the total, said
 * here and nowhere else on the open bill, and under it the one button that
 * takes the bill on, as wide as the bill (DAN-191). The checkout and the bill
 * once it is placed both end in this foot, so the button keeps its place from
 * "Confirm" to "Paid". Among the ways to pay, which are the buttons there, it is
 * the total alone.
 */
export function BillFoot({ total, children, ...props }: { total: React.ReactNode; children?: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  const { t } = useI18n();
  return (
    <div {...props} className="px-clear-5 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
      <div className="bill-rule bill-foot pt-3.5">
        <div className="bill-foot-total">
          <p className="text-ink-soft">{t("stickyTotal")}</p>
          <p className="type-figure">{total}</p>
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * The bill's one button, as on the website's demo (DAN-114): its words, then
 * a spinner while the order is sent or paid, then a tick and the word for
 * what happened ("Paid", "Sent") on green. The three share one place and
 * hand over to each other, so the button never changes size or blanks.
 * Busy or done it takes no press, and it is not greyed: it is still the
 * thing going on.
 *
 * A press counts though the button moves under it (DAN-211, text 44). Beside
 * the menu the bill grows as a line opens above the button, or as a step
 * arrives, and the button travels with its foot. A browser gives a click only
 * to what is under the pointer both as it goes down and as it comes up, so
 * such a press did nothing.
 *
 * A press belongs to the button as it was when the pointer went down: begun
 * while it was busy, done or held, it does nothing, whatever the button has
 * become by the release. `onPress` hears of each one begun, for whoever has
 * to know what was on the screen then.
 */
export function BillButton({
  state,
  done,
  children,
  className = "",
  onClick,
  onPress,
  ...props
}: Omit<React.ComponentProps<"button">, "children"> & { state: "idle" | "busy" | "done"; done: string; children: React.ReactNode; onPress?: () => void }) {
  // When the button was last pressed, and when a press was last given to it by `letGo`.
  const taken = useRef(0);
  const given = useRef(-Infinity);
  // Whether the button took presses as the pointer last went down on it.
  const ready = useRef(true);
  /** The pointer went down on the button: wherever the button is as it comes up, a press let go where it was made counts. */
  const pressed = (button: HTMLButtonElement, pointer: number) => {
    const was = button.getBoundingClientRect();
    const inside = (box: DOMRect, x: number, y: number) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    const over = () => {
      window.removeEventListener("pointerup", letGo, true);
      window.removeEventListener("pointercancel", cancelled, true);
    };
    const cancelled = (event: PointerEvent) => {
      if (event.pointerId === pointer) over();
    };
    // Heard on the window, and the pointer is not captured: a captured one gives the button its click wherever it is let go.
    const letGo = (event: PointerEvent) => {
      if (event.pointerId !== pointer) return;
      over();
      const { clientX: x, clientY: y, timeStamp } = event;
      if (!inside(was, x, y) || inside(button.getBoundingClientRect(), x, y)) return;
      // A browser that gives the click all the same has given it by then.
      window.setTimeout(() => {
        if (taken.current >= timeStamp || !button.isConnected) return;
        given.current = performance.now();
        button.click();
      }, 30);
    };
    window.addEventListener("pointerup", letGo, true);
    window.addEventListener("pointercancel", cancelled, true);
  };
  return (
    <Button
      variant="accent"
      {...props}
      aria-busy={state === "busy" || undefined}
      data-state={state}
      className={`bill-button w-full min-w-0 text-lg ${className}`}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        ready.current = state === "idle" && !props.disabled;
        onPress?.();
        if (ready.current) pressed(event.currentTarget, event.pointerId);
      }}
      onClick={(event) => {
        // The browser's own click, come late for a press that has been given already.
        if (event.isTrusted && performance.now() - given.current < 400) return event.preventDefault();
        taken.current = event.timeStamp;
        // Busy or done, a press (or Enter in a field of its form) sends nothing a second time. Nor does one begun while it was:
        // a click with a count is a pointer's, and one without is the keyboard's, or given above.
        if (state !== "idle" || (event.detail > 0 && !ready.current)) event.preventDefault();
        else onClick?.(event);
      }}
    >
      <States
        value={state}
        states={{
          idle: children,
          busy: <Spinner size={22} />,
          done: (
            <>
              <TickIcon className="size-5" />
              {done}
            </>
          ),
        }}
      />
    </Button>
  );
}
