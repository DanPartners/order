"use client";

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
 */
export function BillButton({
  state,
  done,
  children,
  className = "",
  onClick,
  ...props
}: Omit<React.ComponentProps<"button">, "children"> & { state: "idle" | "busy" | "done"; done: string; children: React.ReactNode }) {
  return (
    <Button
      variant="accent"
      {...props}
      aria-busy={state === "busy" || undefined}
      data-state={state}
      className={`bill-button w-full min-w-0 text-lg ${className}`}
      onClick={(event) => {
        // Busy or done, a press (or Enter in a field of its form) sends nothing a second time.
        if (state !== "idle") event.preventDefault();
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
