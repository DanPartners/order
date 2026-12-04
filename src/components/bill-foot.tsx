"use client";

import { useI18n } from "@/lib/i18n";
import { States } from "@/stageshow/kit/motion/States";
import { Spinner } from "@/stageshow/kit/parts/Spinner";
import { Button, TickIcon } from "./ui";

/**
 * The foot of the paper bill (DAN-66, DAN-101, DAN-114): the total, said
 * here and nowhere else on the open bill, and beside it the one button that
 * takes the bill on. The checkout and the bill once it is placed both end in
 * this foot, so the button keeps its place from "Confirm" to "Paid".
 */
export function BillFoot({ total, children, ...props }: { total: React.ReactNode; children: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  const { t } = useI18n();
  return (
    <div {...props} className="border-t border-dashed border-slip-ink/25 px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
      <div className="flex items-center gap-4">
        <div className="shrink-0">
          <p className="type-label leading-tight text-ink-soft">{t("stickyTotal")}</p>
          <p className="font-display text-2xl leading-tight font-extrabold">{total}</p>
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
      className={`bill-button min-h-14 min-w-0 flex-1 text-lg ${className}`}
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
