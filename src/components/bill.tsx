"use client";

import { useState } from "react";
import { ApiError, emailBill } from "@/lib/api";
import { billFileName, billModel } from "@/lib/bill";
import { saveBillImage } from "@/lib/bill-image";
import { errorKey, useI18n, type CopyKey } from "@/lib/i18n";
import type { PublicOrder, Shop } from "@/lib/types";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { Button, Field } from "./ui";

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
 * always: a slip of what was ordered, which is not proof of payment and says
 * so. Payment details, only for an order paid online by card through Dan.
 * Under them, two ways to keep it: saved as an image drawn on this phone, or
 * emailed from the shop's name (the address typed is used once and not kept).
 */
export function Bill({ shop, order, token }: { shop: Shop; order: PublicOrder; token: string }) {
  const { t, locale } = useI18n();
  const model = billModel(shop, order, locale, t);
  return (
    <section aria-labelledby="bill-title" className="space-y-3" data-testid="bill">
      <div className="torn-wrap">
        <div className="torn bg-slip px-4 pt-4 text-slip-ink">
          <p className="font-display text-xl leading-tight">{model.shopName}</p>
          <p className="text-sm opacity-70">{model.shopLines.join(" · ")}</p>
          <div className="mt-3 border-t-2 border-slip-ink pt-3">
            <h2 id="bill-title" className="font-display text-[0.72rem] tracking-[0.18em] uppercase opacity-70">
              {model.title}
            </h2>
            <p className="font-display text-2xl leading-tight tabular-nums">{model.order}</p>
            <p className="text-sm opacity-70">
              {model.when}
              <span className="block">{model.how}</span>
            </p>
            {model.cancelled ? <p className="text-sm font-medium">{model.cancelled}</p> : null}
          </div>
          <ul className="mt-3 divide-y divide-slip-ink/15 border-y border-slip-ink/15">
            {model.rows.map((row, at) => (
              // The same item taken two ways is two rows: its place tells them apart.
              <li key={at} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-2 leading-snug" data-testid="bill-row">
                <span className="min-w-0">
                  {row.label}
                  {row.notes.map((note, index) => (
                    <span key={index} className="block text-sm opacity-70">
                      {note}
                    </span>
                  ))}
                </span>
                <span className="text-right tabular-nums">{row.amount}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-baseline justify-between">
            <span className="font-display text-[0.72rem] tracking-[0.18em] uppercase opacity-70">{model.totalLabel}</span>
            <span className="font-display text-2xl tabular-nums" data-testid="bill-total">
              {model.total}
            </span>
          </div>
          <p className="mt-2 text-xs opacity-70" data-testid="bill-not-proof">
            {model.notProof}
          </p>
        </div>
      </div>

      {model.payment ? (
        <div className="border border-rule bg-paper-raised p-4" data-testid="bill-payment">
          <h2 className="font-display text-[0.72rem] tracking-[0.18em] text-ink-soft uppercase">{model.payment.title}</h2>
          <p className="mt-1">{model.payment.method}</p>
          <p className="flex items-baseline justify-between text-ink-soft">
            <span>{model.payment.amountLabel}</span>
            <span className="font-display text-lg text-ink tabular-nums">{model.payment.amount}</span>
          </p>
          {model.payment.refunded ? <p className="mt-1 font-medium">{model.payment.refunded}</p> : null}
        </div>
      ) : null}

      {/* The bill is the shop's once the order has reached it: a number says it has. */}
      {order.number != null ? <BillActions shop={shop} order={order} token={token} /> : null}
    </section>
  );
}

function BillActions({ shop, order, token }: { shop: Shop; order: PublicOrder; token: string }) {
  const { t, locale } = useI18n();
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<CopyKey | null>(null);

  const save = async () => {
    setSaving(true);
    setSaveFailed(false);
    try {
      // Drawn from the order as it is now, in the page's language.
      const model = billModel(shop, order, locale, t);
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
    if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(address)) {
      setProblem("billErrEmail");
      return;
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
    } finally {
      setSending(false);
    }
  };

  return (
    <div data-testid="bill-actions">
      <div className={`grid gap-2 ${shop.emailBills ? "grid-cols-2" : "grid-cols-1"}`}>
        <Button type="button" variant="line" disabled={saving} onClick={() => void save()} data-testid="bill-save">
          <Roll variant="fade">{saving ? t("billSaving") : t("billSave")}</Roll>
        </Button>
        {shop.emailBills ? (
          <Button type="button" variant="line" aria-expanded={open} aria-controls="bill-email" onClick={() => setOpen((now) => !now)} data-testid="bill-email-open">
            {t("billEmail")}
          </Button>
        ) : null}
      </div>
      <Collapse open={saveFailed}>
        {saveFailed ? (
          <p className="pt-2 text-sm text-accent-ink" role="alert">
            {t("billErrSave")}
          </p>
        ) : null}
      </Collapse>
      {shop.emailBills ? (
        <Collapse open={open} inert={!open} id="bill-email">
          {open ? (
            <form className="space-y-3 pt-3" onSubmit={(event) => void send(event)} noValidate data-testid="bill-email-form">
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
                }}
                hint={t("billEmailHint")}
                error={problem ? t(problem) : null}
              />
              <Button type="submit" variant="ink" className="w-full" disabled={sending} data-testid="bill-send">
                <Roll variant="fade">{sending ? t("billSending") : t("billSend")}</Roll>
              </Button>
              <Collapse open={sent}>
                {sent ? (
                  <p className="border-l-2 border-accent pl-3 text-sm" role="status" data-testid="bill-sent">
                    {t("billSent")}
                  </p>
                ) : null}
              </Collapse>
            </form>
          ) : null}
        </Collapse>
      ) : null}
    </div>
  );
}
