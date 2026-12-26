"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ApiError, setMyDetails } from "@/lib/api";
import { errorKey, useI18n, type CopyKey } from "@/lib/i18n";
import { detailProblems } from "@/lib/ordering";
import { showProblem } from "@/lib/show-problem";
import type { PublicOrder } from "@/lib/types";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { DetailsUse } from "./details-use";
import { Button, Field, LinkButton, Notice } from "./ui";

/** Why the shop would not take the details, in the customer's words. */
const REFUSALS: Record<string, CopyKey> = {
  invalid: "myDetailsErrInvalid",
  not_ready: "myDetailsErrNotReady",
  details_fixed: "myDetailsErrFixed",
  order_finished: "myDetailsErrFinished",
  rate_limited: "myDetailsErrLimited",
};

/**
 * The customer's name and phone, on the order's own page (RK, 17 Dec 2026,
 * DAN-165). An order that could go without them went to the kitchen first;
 * here they are added, or changed, until the order is finished. The shop's
 * screens show them at once, by the customer; a printed ticket is not printed
 * again. Not shown on an order that needed them, or once it is finished.
 */
export function MyDetails({ order, token, onSaved }: { order: PublicOrder; token: string; onSaved: (order: PublicOrder) => void }) {
  const { t } = useI18n();
  const given = order.customerName.trim() !== "";
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [flagged, setFlagged] = useState<("name" | "phone")[]>([]);
  const [problem, setProblem] = useState<CopyKey | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const card = useRef<HTMLElement>(null);
  if (!order.detailsOpen) return null;
  const open = !given || editing;
  // Said until it is put right, not until the next press.
  const wrongNow = detailProblems(name, phone).filter((field) => flagged.includes(field));
  /** The fields and what is shown of them take each other's place: the keyboard goes with them. */
  const swap = (change: () => void, to: string) => {
    flushSync(change);
    card.current?.querySelector<HTMLElement>(to)?.focus({ preventScroll: true });
  };

  function change() {
    setName(order.customerName);
    setPhone(order.phone);
    setFlagged([]);
    setProblem(null);
    setSaved(false);
    swap(() => setEditing(true), "#my-name");
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const wrong = detailProblems(name, phone);
    setFlagged(wrong);
    setProblem(null);
    if (wrong.length) return showProblem(card.current);
    setSaving(true);
    try {
      const next = await setMyDetails(token, name.trim(), phone.trim());
      swap(() => {
        onSaved(next);
        setEditing(false);
        setSaved(true);
      }, "[data-testid=my-details-change]");
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "error";
      setProblem(REFUSALS[code] ?? errorKey(code));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section ref={card} className="card p-5" data-testid="my-details" data-given={given ? "yes" : "no"}>
      {open ? (
        <form className="space-y-stack" onSubmit={(event) => void save(event)} noValidate data-testid="my-details-form">
          <div>
            <h2 className="type-section">{t(given ? "myDetailsChangeTitle" : "myDetailsTitle")}</h2>
            {given ? null : <p className="mt-1 type-hint text-ink-soft">{t("myDetailsHint")}</p>}
          </div>
          <Field
            id="my-name"
            label={t("name")}
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="name"
            maxLength={60}
            error={wrongNow.includes("name") ? t("needName") : null}
          />
          <Field
            id="my-phone"
            label={t("phone")}
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            maxLength={25}
            error={wrongNow.includes("phone") ? t("needPhone") : null}
          />
          <DetailsUse />
          <Collapse open={problem !== null}>
            {problem ? (
              <Notice tone="alert" role="alert" data-testid="my-details-problem">
                {t(problem)}
              </Notice>
            ) : null}
          </Collapse>
          <div className={`grid gap-2 ${given ? "grid-cols-2" : "grid-cols-1"}`}>
            {given ? (
              <Button type="button" variant="line" disabled={saving} onClick={() => swap(() => setEditing(false), "[data-testid=my-details-change]")} data-testid="my-details-cancel">
                {t("myDetailsCancel")}
              </Button>
            ) : null}
            <Button type="submit" variant="ink" busy={saving} working={t("myDetailsSaving")} data-testid="my-details-save">
              {t(given ? "myDetailsSave" : "myDetailsAdd")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="type-sub">{t("myDetailsKicker")}</h2>
            <p className="mt-0.5 text-ink-soft" data-testid="my-details-shown">
              <span className="block">{order.customerName}</span>
              <span className="block">{order.phone}</span>
            </p>
          </div>
          <LinkButton className="shrink-0" onClick={change} data-testid="my-details-change">
            {t("myDetailsChange")}
          </LinkButton>
        </div>
      )}
      <Collapse open={saved && !open}>
        {saved && !open ? (
          <Notice tone="ok" className="mt-3" data-testid="my-details-saved">
            {t("myDetailsSaved")}
          </Notice>
        ) : null}
      </Collapse>
    </section>
  );
}
