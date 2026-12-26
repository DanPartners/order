"use client";

import { useRef, useState } from "react";
import { ApiError, emailBill } from "@/lib/api";
import { billFileName, billModel } from "@/lib/bill";
import { saveBillImage } from "@/lib/bill-image";
import { errorKey, useI18n, type CopyKey } from "@/lib/i18n";
import { showProblem } from "@/lib/show-problem";
import type { PublicOrder, Shop } from "@/lib/types";
import { useSellsFood } from "@/lib/use-shop";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Button, Field, Notice } from "./ui";

/** What the shop says when a bill cannot be emailed, in the page's words. */
const SEND_ERRORS: Record<string, CopyKey> = {
  email: "billErrEmail",
  rate_limited: "billErrLimited",
  email_failed: "billErrFailed",
  email_unavailable: "billErrFailed",
  not_ready: "billErrNotReady",
};

/**
 * The order's bill (RK, 30 Nov 2026, DAN-66), in two parts. The bill itself,
 * always: a slip of what was ordered. Unpaid, it says it is not proof of
 * payment, and has no payment details. Paid online through Dan, the
 * payment details sit under it, with the way it was paid (DAN-244). Each item gives its allergens again, as the shop
 * kept them (DAN-308), and at its end stands who sells (DAN-312). Under them,
 * two ways to keep it: saved as a picture drawn on this phone, or emailed from
 * the shop's name (the address typed is used once and not kept).
 */
export function Bill({ shop, order, token }: { shop: Shop; order: PublicOrder; token: string }) {
  const { t, locale } = useI18n();
  const model = billModel(shop, order, locale, t, useSellsFood());
  return (
    <section aria-labelledby="bill-title" className="space-y-stack" data-testid="bill">
      <div className="torn-wrap">
        <div className="torn rounded-t-panel bg-slip px-5 pt-5 text-slip-ink">
          <h2 id="bill-title" className="type-section">
            {model.title}
          </h2>
          <p className="mt-0.5 type-hint text-ink-soft">
            {model.shopName}
            {model.shopLines.length > 0 ? <span className="block">{model.shopLines.join(" · ")}</span> : null}
          </p>
          <div className="mt-3.5 bill-rule pt-3.5">
            <p className="type-sub tabular-nums">{model.order}</p>
            <p className="type-hint text-ink-soft">
              {model.when}
              <span className="block">{model.how}</span>
            </p>
            {model.cancelled ? <p className="type-hint font-semibold">{model.cancelled}</p> : null}
          </div>
          <ul className="mt-2">
            {model.rows.map((row, at) => (
              // The same item taken two ways is two rows: its place tells them apart.
              <li key={at} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-1.5 leading-snug" data-testid="bill-row">
                <span className="min-w-0">
                  {row.label}
                  {row.notes.map((note, index) => (
                    <span key={index} className="block type-hint text-ink-soft">
                      {note}
                    </span>
                  ))}
                  {row.allergens ? (
                    <span className={`mt-0.5 block type-hint ${row.allergens.ask ? "font-semibold" : "text-ink-soft"}`} data-testid="bill-allergens">
                      {row.allergens.words}
                    </span>
                  ) : null}
                </span>
                <span className="text-right font-display tabular-nums">{row.amount}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2.5 flex items-baseline justify-between gap-4 bill-rule pt-3">
            <span className="text-ink-soft">{model.totalLabel}</span>
            <span className="type-figure" data-testid="bill-total">
              {model.total}
            </span>
          </div>
          {model.advice ? (
            <p className="mt-2 type-hint" data-testid="bill-advice">
              {model.advice}
            </p>
          ) : null}
          {model.notProof ? (
            <p className="mt-1 type-hint text-ink-soft" data-testid="bill-not-proof">
              {model.notProof}
            </p>
          ) : null}
          {model.paidBy ? (
            <p className="mt-1 type-hint text-ink-soft" data-testid="bill-paid-by">
              {model.paidBy}
            </p>
          ) : null}
          {model.noCancelling ? (
            <p className="mt-1 type-hint text-ink-soft" data-testid="bill-no-cancelling">
              {model.noCancelling}
            </p>
          ) : null}
          {model.seller ? (
            <p className="mt-3.5 bill-rule pt-3 type-hint text-ink-soft wrap-anywhere" data-testid="bill-seller">
              {model.seller}
            </p>
          ) : null}
        </div>
      </div>

      {model.payment ? (
        <div className="card p-5" data-testid="bill-payment">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <h2 className="type-sub">{model.payment.title}</h2>
            <p className="rounded-small bg-ok-soft px-3 py-1 type-tag text-ok-ink">{model.payment.method}</p>
          </div>
          <p className="mt-2 flex items-baseline justify-between gap-3">
            <span className="text-ink-soft">{model.payment.amountLabel}</span>
            <span className="font-display text-xl tabular-nums">{model.payment.amount}</span>
          </p>
          {model.payment.refunded ? <p className="mt-1 font-medium">{model.payment.refunded}</p> : null}
        </div>
      ) : null}

      {/* The bill is the shop's once the order has reached it: a number says it has. */}
      {order.number != null ? <BillActions shop={shop} order={order} token={token} /> : null}
    </section>
  );
}

/** What the shop takes as an address, near enough: a name, an @ and a place with a dot in it. */
const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

function BillActions({ shop, order, token }: { shop: Shop; order: PublicOrder; token: string }) {
  const { t, locale } = useI18n();
  const food = useSellsFood();
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<CopyKey | null>(null);
  const actions = useRef<HTMLDivElement>(null);

  const save = async () => {
    setSaving(true);
    setSaveFailed(false);
    try {
      // Drawn from the order as it is now, in the page's language.
      const model = billModel(shop, order, locale, t, food);
      await saveBillImage(model, billFileName(shop.name, order.number));
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const address = email.trim();
    if (sending) return;
    if (!EMAIL.test(address)) {
      setProblem("billErrEmail");
      return showProblem(actions.current);
    }
    setSending(true);
    setProblem(null);
    setSent(false);
    try {
      await emailBill(token, address, locale);
      setSent(true);
      // The address is not kept here either.
      setEmail("");
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "error";
      setProblem(SEND_ERRORS[code] ?? errorKey(code));
      showProblem(actions.current);
    } finally {
      setSending(false);
    }
  };

  return (
    <div ref={actions} data-testid="bill-actions">
      {/* The confirmation goes to the address given with the order (DAN-313). Without one, the bill is the copy to keep. */}
      {order.confirmationEmail ? (
        <p className="mb-3 px-5 type-hint text-ink-soft" data-testid="confirmation-emailed">
          {t("confirmEmailed")}
        </p>
      ) : null}
      <div className={`grid gap-2 ${shop.emailBills ? "grid-cols-2" : "grid-cols-1"}`}>
        <Button type="button" variant="line" busy={saving} working={t("billSaving")} onClick={() => void save()} data-testid="bill-save">
          {t("billSave")}
        </Button>
        {shop.emailBills ? (
          <Button type="button" variant="line" aria-expanded={open} aria-controls="bill-email" onClick={() => setOpen((now) => !now)} data-testid="bill-email-open">
            {t("billEmail")}
          </Button>
        ) : null}
      </div>
      <Collapse open={saveFailed}>
        {saveFailed ? (
          <p className="pt-2 type-hint text-bad-ink" role="alert">
            {t("billErrSave")}
          </p>
        ) : null}
      </Collapse>
      {shop.emailBills ? (
        <Collapse open={open} inert={!open} id="bill-email">
          {open ? (
            <form className="space-y-stack pt-3" onSubmit={(event) => void send(event)} noValidate data-testid="bill-email-form">
              <Field
                id="bill-email-address"
                label={t("billEmailLabel")}
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={200}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setSent(false);
                  // Put right, or being tried with another address: what was said of the one before goes.
                  if (problem !== "billErrEmail" || EMAIL.test(event.target.value.trim())) setProblem(null);
                }}
                hint={t("billEmailHint")}
                error={problem ? t(problem) : null}
              />
              <Button type="submit" variant="ink" className="w-full" busy={sending} working={t("billSending")} data-testid="bill-send">
                {t("billSend")}
              </Button>
              <Collapse open={sent}>
                {sent ? (
                  <Notice tone="ok" data-testid="bill-sent">
                    {t("billSent")}
                  </Notice>
                ) : null}
              </Collapse>
            </form>
          ) : null}
        </Collapse>
      ) : null}
    </div>
  );
}
