"use client";

import { useEffect, useState } from "react";
import { ApiError, notifyMe, pushKey } from "@/lib/api";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { allow, forget, isOn, thisBrowser } from "@/lib/notify";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { Button, Hint, Kicker, Notice } from "./ui";

/**
 * Where the card is: not offered; offered; the browser is being asked; set
 * up; the customer or their browser said no; or it could not be set up.
 */
type Stage = "hidden" | "offer" | "asking" | "on" | "blocked" | "problem";

/** The cloud's refusals that leave nothing to offer: the order is past waiting, or the cloud cannot notify. */
const NOTHING_TO_OFFER = ["already_ready", "order_finished", "not_found", "push_off"];

/**
 * Told when the order is ready (RK, 21 Dec 2026, DAN-187): once the order is
 * with the shop the page asks, and a customer who allows it gets a
 * notification when the order is ready, even with the phone locked or this
 * page closed. One tap, and the browser asks its own question the first time.
 *
 * Offered only while the order is on its way, and only where it can work: a
 * browser that can be told with the page closed, a customer who has not
 * blocked this site, and a cloud that can notify. Ready, its space closes;
 * over, the phone forgets what it kept for it.
 */
export function NotifyMe({ token, waiting, over }: { token: string; waiting: boolean; over: boolean }) {
  const { t, locale } = useI18n();
  const [stage, setStage] = useState<Stage>("hidden");
  const [key, setKey] = useState<string | null>(null);
  const [problem, setProblem] = useState<CopyKey>("notifyErr");

  useEffect(() => {
    if (!waiting) return;
    const browser = thisBrowser();
    if (!browser) return;
    let stale = false;
    void (async () => {
      if (browser.permission() === "denied") return;
      const cloudKey = await pushKey();
      if (stale || !cloudKey) return;
      setKey(cloudKey);
      setStage((now) => (now === "hidden" ? (isOn(token, browser) && browser.permission() === "granted" ? "on" : "offer") : now));
    })();
    return () => {
      stale = true;
    };
  }, [token, waiting]);

  // The order is over: this phone forgets the page it kept for the notification.
  useEffect(() => {
    if (over) void forget(token);
  }, [token, over]);

  async function turnOn() {
    const browser = thisBrowser();
    if (!browser || !key || stage === "asking") return;
    setStage("asking");
    try {
      const outcome = await allow(token, key, locale, { browser, send: notifyMe });
      setStage(outcome === "on" ? "on" : outcome === "blocked" ? "blocked" : "offer");
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "error";
      setProblem(code === "rate_limited" ? "notifyErrLimited" : "notifyErr");
      setStage(NOTHING_TO_OFFER.includes(code) ? "hidden" : "problem");
    }
  }

  const open = waiting && stage !== "hidden";
  const failed = stage === "blocked" || stage === "problem";
  return (
    <Collapse open={open} className="grid-cols-1">
      {open ? (
        <div className="pt-4">
          <section className="rounded-sheet border border-rule bg-card p-5" data-testid="notify-me" data-state={stage}>
            <Kicker>{t("notifyKicker")}</Kicker>
            {stage === "on" ? (
              <div className="mt-1" role="status" data-testid="notify-on">
                <p className="type-sub">{t("notifyOn")}</p>
                <Hint className="mt-1">{t("notifyOnHint")}</Hint>
              </div>
            ) : (
              <>
                <h2 className="mt-1 type-section">{t("notifyTitle")}</h2>
                <Hint className="mt-1">{t("notifyHint")}</Hint>
                <Collapse open={failed}>
                  {failed ? (
                    <Notice tone={stage === "blocked" ? "warn" : "alert"} className="mt-3" data-testid="notify-problem">
                      {t(stage === "blocked" ? "notifyBlocked" : problem)}
                    </Notice>
                  ) : null}
                </Collapse>
                {stage === "blocked" ? null : (
                  <div className="mt-4 grid grid-cols-1">
                    <Button type="button" variant="ink" disabled={stage === "asking"} onClick={() => void turnOn()} data-testid="notify-allow">
                      <Roll variant="fade">{stage === "asking" ? t("notifyAsking") : t("notifyAllow")}</Roll>
                    </Button>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      ) : null}
    </Collapse>
  );
}
