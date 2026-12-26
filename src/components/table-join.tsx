"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { useI18n, type CopyKey } from "@/lib/i18n";
import { offerFor } from "@/lib/ordering";
import { sitePath } from "@/lib/site";
import { keepCard, leaveSeat, nextSeatTry, seatAddress, seatAtCard, setSeat, setTableNotice, tableCode, type SeatWait } from "@/lib/table";
import type { Shop } from "@/lib/types";
import { ShopFrame } from "./shop-frame";
import { Button, Notice } from "./ui";

export function TableJoinScreen() {
  return <ShopFrame joining>{(shop) => <TableJoin shop={shop} />}</ShopFrame>;
}

const WAIT_COPY: Record<SeatWait, CopyKey> = { staff: "tableWaitStaff", failed: "tableNotSeated", busy: "wifiFull", closed: "tableNotTaking" };

/**
 * What a table's QR card opens (RK, 8 Dec 2026, DAN-130): `/t/<code>`. The
 * phone sits where it sat at this table, or joins it, opening it if the shop
 * lets the first guest do so, and goes on to the menu at `/?t=<table>&k=<key>`.
 * What may pass is waited out here, so that the table is not lost (DAN-211,
 * text 60): staff who have not opened it, a shop that cannot be reached or has
 * too many asking, and a shop not taking orders yet. Anything else (an old
 * code, a full table, table orders switched off) is said on the menu.
 */
function TableJoin({ shop }: { shop: Shop }) {
  const { t } = useI18n();
  const router = useRouter();
  const params = useParams<{ code: string }>();
  const code = tableCode(String(params.code ?? ""));
  const [waiting, setWaiting] = useState<SeatWait | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [answered, setAnswered] = useState(0);
  // What is waited for, since when and after how many answers. Read when the next one comes.
  const wait = useRef<{ why: SeatWait; since: number; tries: number } | null>(null);
  // One try at a time: a second beside a slow one could join the table twice.
  const asking = useRef(false);
  const again = useCallback(() => {
    if (!asking.current) setAttempt((count) => count + 1);
  }, []);
  // Asked for by hand, and not answered yet.
  const [byHand, setByHand] = useState(false);

  useEffect(() => {
    let stale = false;
    if (!code) {
      setTableNotice("table_code_old");
      router.replace(sitePath("/"));
      return;
    }
    asking.current = true;
    seatAtCard(code).then(
      (seat) => {
        asking.current = false;
        if (stale) return;
        setSeat(seat);
        keepCard(seat.token, code);
        router.replace(sitePath(seat.key ? seatAddress(seat) : "/"));
      },
      (error: unknown) => {
        asking.current = false;
        if (stale) return;
        const answer = error instanceof ApiError ? error.code : "error";
        const was = wait.current;
        const passing = answer === "unreachable" || answer === "error" ? "failed" : answer === "rate_limited" ? "busy" : null;
        // Staff open the table: wait for them. A busy moment while waiting for them is waited out too.
        const why: SeatWait | null = answer === "table_not_open" ? "staff" : answer === "not_taking_orders" ? "closed" : passing && was?.why === "staff" ? "staff" : passing;
        if (why) {
          wait.current = was?.why === why ? { why, since: was.since, tries: was.tries + 1 } : { why, since: Date.now(), tries: 1 };
          setWaiting(why);
          setByHand(false);
          setAnswered((count) => count + 1);
          return;
        }
        setTableNotice(answer, code);
        router.replace(sitePath("/"));
      },
    );
    return () => {
      stale = true;
    };
  }, [code, attempt, router]);

  useEffect(() => {
    const now = wait.current;
    if (!waiting || !now) return;
    const timer = window.setTimeout(again, nextSeatTry(now.why, now.tries, Date.now() - now.since));
    return () => window.clearTimeout(timer);
  }, [waiting, answered, again]);

  if (!waiting) {
    return (
      <p className="py-10 text-center text-ink-soft" role="status" data-testid="table-joining">
        {t("tableJoining")}
      </p>
    );
  }
  const collects = offerFor(shop.ordering, null).ways.includes("collection");
  /** To the menu without a seat: for collection, or to look while the shop takes no orders. */
  const toMenu = (notice: string | null) => {
    if (notice) setSeat(null);
    else leaveSeat();
    setTableNotice(notice);
    router.replace(sitePath("/"));
  };
  return (
    <div className="mx-auto max-w-form space-y-stack py-6 text-center" data-testid="table-waiting" data-why={waiting}>
      <Notice tone="warn">{t(WAIT_COPY[waiting])}</Notice>
      {waiting === "staff" ? <p className="type-hint text-ink-soft">{t("tableWaitAuto")}</p> : null}
      {waiting === "closed" ? (
        <Button variant="line" onClick={() => toMenu("not_taking_orders")} data-testid="table-see-menu">
          {t("seeMenu")}
        </Button>
      ) : (
        <div className="flex flex-col items-center gap-3">
          <Button
            variant={waiting === "staff" ? "line" : "accent"}
            busy={byHand}
            working={t("checking")}
            onClick={() => {
              setByHand(true);
              again();
            }}
            data-testid="table-wait-retry"
          >
            {t("retry")}
          </Button>
          {waiting !== "staff" && collects ? (
            <Button variant="line" onClick={() => toMenu(null)} data-testid="table-wait-collection">
              {t("collectionOnly")}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}
