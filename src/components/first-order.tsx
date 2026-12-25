"use client";

import { useEffect, useRef } from "react";
import { useFreshStep } from "@/lib/fresh-step";
import { useI18n } from "@/lib/i18n";
import { alreadyKey } from "@/lib/sent-order";
import type { PublicOrder } from "@/lib/types";
import { prefersStill } from "@/lib/use-media";
import { Button, Notice } from "./ui";

/**
 * The shop has the order that was sent and never heard back about, and the
 * bill has been changed since (DAN-211, text 76): the customer sees it, or
 * sends the changed one too. Nothing goes by itself.
 *
 * It can come up where "Send order" was, under a finger that has just pressed
 * that, so it takes no press in its first half second, as that button does
 * (DAN-263). "See my order" is the lower one, where a second tap lands: it
 * sends nothing.
 *
 * It scrolls with the bill, as it is too tall to stand at its foot, and is
 * brought into view: as it comes up, and on the last step, where it takes the
 * button's place.
 */
export function FirstOrder({ order, busy, atPay, onSee, onAlso }: { order: PublicOrder; busy: boolean; atPay: boolean; onSee: () => void; onAlso: () => void }) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const shownOnce = useRef(false);
  useEffect(() => {
    if (shownOnce.current && !atPay) return;
    const show = () => {
      shownOnce.current = true;
      box.current?.scrollIntoView({ block: "nearest", behavior: prefersStill() ? "auto" : "smooth" });
    };
    // Not from under a field that is being typed in: once it is left.
    const typing = document.activeElement;
    if (typing?.matches("textarea, input:not([type=radio], [type=checkbox])")) {
      typing.addEventListener("blur", show, { once: true });
      return () => typing.removeEventListener("blur", show);
    }
    // After the step has been brought to its top.
    const frame = requestAnimationFrame(show);
    return () => cancelAnimationFrame(frame);
  }, [atPay]);
  const fresh = useFreshStep("pay");
  const press = (act: () => void) => () => {
    if (fresh.takes()) act();
  };
  const closed = fresh.closed ? "pointer-events-none" : "";
  return (
    <div ref={box} className="scroll-mb-4 space-y-2 pt-4" data-testid="first-order">
      <Notice tone="alert">{t(alreadyKey(order))}</Notice>
      <Button type="button" variant="line" className={`w-full ${closed}`} disabled={busy} onClick={press(onAlso)} data-testid="send-too">
        {t("sendThisToo")}
      </Button>
      <Button type="button" variant="accent" className={`w-full ${closed}`} disabled={busy} onClick={press(onSee)} data-testid="see-first-order">
        {t("seeMyOrder")}
      </Button>
    </div>
  );
}
