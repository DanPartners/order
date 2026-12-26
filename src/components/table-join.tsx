"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { sitePath } from "@/lib/site";
import { joinTable, nextTableTry, seatAddress, setSeat, setTableNotice, tableCode } from "@/lib/table";
import { ShopFrame } from "./shop-frame";
import { Button, Notice } from "./ui";

export function TableJoinScreen() {
  return <ShopFrame joining>{() => <TableJoin />}</ShopFrame>;
}

/**
 * What a table's QR card opens (RK, 8 Dec 2026, DAN-130): `/t/<code>`. The
 * phone joins the table, opening it if the shop lets the first guest do so,
 * and goes on to the menu at `/?t=<table>&k=<key>`. Where staff open each
 * table, the page waits and tries again by itself. Anything else (an old
 * code, a shop not taking table orders) is said on the menu.
 */
function TableJoin() {
  const { t } = useI18n();
  const router = useRouter();
  const params = useParams<{ code: string }>();
  const code = tableCode(String(params.code ?? ""));
  const [waiting, setWaiting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [answered, setAnswered] = useState(0);
  // Asked for by hand, and not answered yet.
  const [asking, setAsking] = useState(false);
  // Since when. Read when a try fails: once waiting, a busy moment is waited out too.
  const waited = useRef<number | null>(null);

  useEffect(() => {
    let stale = false;
    if (!code) {
      setTableNotice("table_code_old");
      router.replace(sitePath("/"));
      return;
    }
    joinTable({ code }).then(
      (seat) => {
        if (stale) return;
        setSeat(seat);
        router.replace(sitePath(seatAddress(seat)));
      },
      (error: unknown) => {
        if (stale) return;
        const why = error instanceof ApiError ? error.code : "error";
        // Staff open the table: wait for them. A busy moment while waiting is waited out too.
        if (why === "table_not_open" || (waited.current !== null && ["rate_limited", "unreachable"].includes(why))) {
          waited.current ??= Date.now();
          setWaiting(true);
          setAsking(false);
          setAnswered((count) => count + 1);
          return;
        }
        // The shop being closed is said on the menu already.
        setTableNotice(why === "not_taking_orders" ? null : why, code);
        router.replace(sitePath("/"));
      },
    );
    return () => {
      stale = true;
    };
  }, [code, attempt, router]);

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setAttempt((count) => count + 1), nextTableTry(Date.now() - (waited.current ?? Date.now())));
    return () => window.clearTimeout(timer);
  }, [waiting, answered]);

  if (!waiting) {
    return (
      <p className="py-10 text-center text-ink-soft" role="status" data-testid="table-joining">
        {t("tableJoining")}
      </p>
    );
  }
  return (
    <div className="mx-auto max-w-form space-y-stack py-6 text-center" data-testid="table-waiting">
      <Notice tone="warn">{t("tableWaitStaff")}</Notice>
      <p className="type-hint text-ink-soft">{t("tableWaitAuto")}</p>
      <Button
        variant="line"
        busy={asking}
        working={t("checking")}
        onClick={() => {
          setAsking(true);
          setAttempt((count) => count + 1);
        }}
        data-testid="table-wait-retry"
      >
        {t("retry")}
      </Button>
    </div>
  );
}
