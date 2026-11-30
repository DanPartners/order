"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, deliveryQuote, placeOrder, quote as askQuote } from "@/lib/api";
import { add, allergensIn, lines, MAX_ORDER_PENCE, orderLines, total } from "@/lib/basket";
import { amountLabel, formatPence, primaryName, secondaryName, signedPence } from "@/lib/format";
import { ALLERGEN_KEY, errorKey, useI18n } from "@/lib/i18n";
import { useLocal, writeLocal } from "@/lib/storage";
import { sitePath } from "@/lib/site";
import { useSitePath } from "@/lib/use-site-path";
import { useTable } from "@/lib/table";
import { deliveryFeeFor, offerFor, orderingOf, payWaysFor, postcodeLooksRight, type Way } from "@/lib/ordering";
import type { DeliveryQuote, Menu, OrderLineInput, PayWith, Quote, Shop } from "@/lib/types";
import { reloadShop, useWords } from "@/lib/use-shop";
import { notePlaced } from "@/lib/placed";
import { useLeaving } from "@/lib/use-leaving";
import { needsAllergenCheck } from "@/lib/words";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { Figure } from "./rolling";
import { ShopFrame } from "./shop-frame";
import { Button, Field, Kicker, Notice } from "./ui";

export function CheckoutScreen() {
  return <ShopFrame>{(shop, menu) => <Checkout shop={shop} menu={menu} />}</ShopFrame>;
}

function Checkout({ shop, menu }: { shop: Shop; menu: Menu }) {
  const { t, locale } = useI18n();
  const askAllergens = needsAllergenCheck(useWords());
  const path = useSitePath();
  const router = useRouter();
  const { basket } = useLocal();
  const table = useTable();
  const order = useMemo(() => lines(basket, menu.items, menu.addons), [basket, menu.items, menu.addons]);
  // A line taken out stays a moment, closing, so the lines under it move up and do not jump.
  const rows = useLeaving(order, (line) => line.key);
  const allergens = allergensIn(order, menu.items);
  // The shop's add-ons for the whole bill. One that is not required is the customer's to tick.
  const billAddons = useMemo(() => menu.addons.filter((addon) => addon.scope === "bill"), [menu.addons]);
  const [billTicked, setBillTicked] = useState<string[] | null>(null);
  const billIds = useMemo(
    () => billAddons.filter((addon) => !addon.required && (billTicked ? billTicked.includes(addon.id) : addon.auto)).map((addon) => addon.id),
    [billAddons, billTicked],
  );
  // A shop with options or add-ons is told exactly how each dish is taken; any other gets a dish and how many.
  const explicit = menu.addons.length > 0 || menu.items.some((item) => (item.options?.length ?? 0) > 0);
  const wanted = useMemo(() => orderLines(order, explicit), [order, explicit]);
  // Where the shop has add-ons, the shop works the bill out. Asked again whenever the order changes.
  const quoteKey = menu.addons.length > 0 && wanted.length > 0 ? JSON.stringify({ lines: wanted, addons: billIds }) : "";
  const [answer, setAnswer] = useState<{ key: string; quote: Quote | null; code: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!quoteKey) return;
    let stale = false;
    // A moment's wait, so three quick taps on "+" ask once.
    const timer = window.setTimeout(() => {
      askQuote(JSON.parse(quoteKey) as { lines: OrderLineInput[]; addons: string[] }).then(
        (got) => {
          if (!stale) setAnswer({ key: quoteKey, quote: got, code: null });
        },
        (error: unknown) => {
          if (stale) return;
          const code = error instanceof ApiError ? error.code : "error";
          // The menu has changed under the order: show it as it is now.
          if (["sold_out", "unknown_item", "bad_options", "bad_addon"].includes(code)) void reloadShop();
          setAnswer({ key: quoteKey, quote: null, code });
        },
      );
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [quoteKey, attempt]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const ordering = orderingOf(shop);
  const offer = offerFor(ordering, table);
  const [chosenWay, setWay] = useState<Way | null>(null);
  const way: Way | null = offer.open && offer.reason !== "table_off" ? (chosenWay && offer.ways.includes(chosenWay) ? chosenWay : offer.ways[0]) : null;
  const payWays = way ? payWaysFor(ordering, way) : [];
  const [chosenPay, setPayWith] = useState<PayWith | null>(null);
  const payWith: PayWith | null = chosenPay && payWays.includes(chosenPay) ? chosenPay : (payWays[0] ?? null);
  const [address, setAddress] = useState("");
  const [postcode, setPostcode] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  /** An Uber quote, for the address it was asked for. */
  const [quote, setQuote] = useState<{ for: string; quote: DeliveryQuote } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; phone?: string; confirm?: string; address?: string; postcode?: string; quote?: string; submit?: string }>({});
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  if (order.length === 0) {
    return (
      <div className="arrive space-y-4">
        <h1 className="font-display text-3xl">{t("yourOrder")}</h1>
        <p className="text-ink-soft">{t("basketEmpty")}</p>
        <Link href={path("/")} prefetch={false} className="inline-flex min-h-11 items-center font-display text-accent-ink underline">
          {t("backToMenu")}
        </Link>
      </div>
    );
  }

  const quoted = way === "delivery" && Boolean(ordering.deliveryQuoted);
  const addressKey = `${address.trim()}|${postcode.replace(/\s+/g, "").toUpperCase()}`;
  const currentQuote = quoted && quote?.for === addressKey ? quote.quote : null;

  /** Asks Uber, through the shop, what a courier to this address costs. */
  async function getQuote() {
    const next: typeof errors = {};
    if (!address.trim()) next.address = t("needAddress");
    if (!postcodeLooksRight(postcode)) next.postcode = t("needPostcode");
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) next.phone = t("needPhone");
    setErrors(next);
    if (Object.keys(next).length) return;
    setQuoting(true);
    try {
      const got = await deliveryQuote({
        address: address.trim(),
        postcode: postcode.trim(),
        phone: phone.trim(),
        lines: wanted,
        ...(billAddons.length > 0 ? { addons: billIds } : {}),
      });
      setQuote({ for: addressKey, quote: got });
    } catch (error) {
      setErrors({ quote: t(errorKey(error instanceof ApiError ? error.code : "error")) });
    } finally {
      setQuoting(false);
    }
  }

  async function send(event: React.FormEvent) {
    event.preventDefault();
    const next: typeof errors = {};
    if (!name.trim()) next.name = t("needName");
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) next.phone = t("needPhone");
    if (askAllergens && !confirmed) next.confirm = t("needConfirm");
    if (way === "delivery") {
      if (!address.trim()) next.address = t("needAddress");
      if (!postcodeLooksRight(postcode)) next.postcode = t("needPostcode");
      if (quoted && !currentQuote) next.quote = t("needQuote");
    }
    setErrors(next);
    if (Object.keys(next).length) {
      // The button is always on screen now, so what is wrong may not be: bring the first of it into view.
      window.setTimeout(() => {
        const first = form.current?.querySelector<HTMLElement>('[role="alert"]');
        const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        first?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
      }, 60);
      return;
    }
    if (!way || !payWith) return;
    setBusy(true);
    try {
      const placed = await placeOrder({
        customerName: name.trim(),
        phone: phone.trim(),
        notes: notes.trim(),
        lines: wanted,
        ...(billAddons.length > 0 ? { addons: billIds } : {}),
        payWith,
        // Only a shop that checks allergens asks for them to be confirmed; the server requires it only then.
        allergensConfirmed: askAllergens,
        table: way === "eat_in" ? table : null,
        fulfilment: way === "delivery" ? "delivery" : "collection",
        ...(way === "delivery" ? { address: address.trim(), postcode: postcode.trim() } : {}),
        ...(currentQuote ? { deliveryQuote: currentQuote.token } : {}),
      });
      writeLocal({ basket: [] });
      // The order page shows the moment it goes through, once, to whoever placed it.
      notePlaced(placed.token);
      router.push(sitePath(`/order/${placed.token}`));
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "error";
      // A dish sold out after the menu loaded: show the menu as it is now.
      if (["sold_out", "unknown_item", "bad_options", "bad_addon"].includes(code)) void reloadShop();
      if (code === "quote_expired") setQuote(null);
      setErrors({ submit: t(errorKey(code)) });
      setBusy(false);
    }
  }

  // The shop's own figures where it has add-ons; otherwise the dishes with their choices, which is the whole bill.
  const priced = quoteKey ? (answer?.key === quoteKey ? answer.quote : null) : null;
  const priceFailed = quoteKey && answer?.key === quoteKey && !answer.quote ? (answer.code ?? "error") : null;
  const known = quoteKey ? priced !== null : true;
  const food = quoteKey ? (priced?.totalPence ?? 0) : total(order);
  const fee = way === "delivery" ? (deliveryFeeFor(ordering, currentQuote?.feePence ?? null, food) ?? 0) : 0;
  const minimum = way === "delivery" ? (ordering.deliveryMinimumPence ?? 0) : 0;
  const sum = food + fee;
  const belowMinimum = known && food < minimum;
  if (!way) {
    // The shop frame already says why (not taking orders, or a table link to switch).
    return null;
  }
  return (
    // The gaps between its parts are each part's own, so a part that opens (the delivery address, an error) brings its gap with it.
    <form ref={form} onSubmit={send} className="arrive pb-10" noValidate>
      <section>
        <Link href={path("/")} prefetch={false} className="inline-flex min-h-11 items-center text-sm text-accent-ink underline">
          {t("backToMenu")}
        </Link>
        <h1 className="mt-2 border-b-[3px] border-ink pb-3 font-display text-3xl leading-none">{t("yourOrder")}</h1>
        <ul className="mt-3" data-testid="checkout-lines">
          {rows.map(({ key, item: line, leaving }) => {
            const { item, qty, entry } = line;
            // The shop's line, where it has priced the order: the add-ons on the dish are its to say.
            const shops = leaving ? undefined : priced?.lines[order.indexOf(line)];
            const onDish = shops?.addons ?? [];
            return (
              // Going, it is only its closing space: not a line of the order, and not to be used.
              <li key={key} data-testid={leaving ? undefined : "checkout-line"} inert={leaving} aria-hidden={leaving || undefined}>
                <Collapse open={!leaving}>
                  {leaving ? null : (
                    <div className="border-b border-rule py-3">
                      <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-baseline gap-x-3">
                        <span className="font-display text-lg text-accent-ink tabular-nums">{item.number}</span>
                        <span className="min-w-0">
                          <span className="block">{primaryName(item.nameEn, item.nameZh, locale)}</span>
                          <span className="block font-zh text-sm text-ink-soft">{secondaryName(item.nameEn, item.nameZh, locale)}</span>
                          {line.choices.length > 0 ? (
                            <span className="block text-sm text-ink-soft" data-testid="line-choices">
                              {line.choices.map((choice) => primaryName(choice.nameEn, choice.nameZh, locale)).join(" · ")}
                            </span>
                          ) : null}
                          {(shops ? onDish : line.addons).map((addon) => (
                            <span key={addon.id} className="block text-sm text-ink-soft" data-testid="line-addon">
                              + {primaryName(addon.nameEn, addon.nameZh, locale)} {"amountPence" in addon ? signedPence(addon.amountPence) : amountLabel(addon)}
                            </span>
                          ))}
                        </span>
                        <span className="text-right font-display">
                          <Figure value={quoteKey ? (shops?.totalPence != null ? formatPence(shops.totalPence) : null) : formatPence(line.unitPence * qty)} align="end" testId="line-total" />
                        </span>
                      </div>
                      <span className="mt-2 flex items-center justify-end gap-1">
                        <button
                          type="button"
                          aria-label={`${t("remove")}: ${item.number}`}
                          className="press min-h-11 min-w-11 cursor-pointer border border-rule active:bg-paper-deep"
                          onClick={() => writeLocal({ basket: add(basket, entry, -1) })}
                        >
                          −
                        </button>
                        <span className="w-7 text-center font-display">
                          <Figure value={String(qty)} live />
                        </span>
                        <button
                          type="button"
                          aria-label={`${t("add")}: ${item.number}`}
                          className="press min-h-11 min-w-11 cursor-pointer border border-rule active:bg-paper-deep"
                          onClick={() => writeLocal({ basket: add(basket, entry) })}
                        >
                          +
                        </button>
                      </span>
                    </div>
                  )}
                </Collapse>
              </li>
            );
          })}
        </ul>
        {billAddons.length > 0 ? (
          <fieldset className="divide-y divide-rule border-b border-rule" data-testid="checkout-addons">
            <legend className="sr-only">{t("addOns")}</legend>
            {billAddons.map((addon) => {
              const applied = priced?.addons.find((entry) => entry.id === addon.id);
              const ticked = addon.required || billIds.includes(addon.id);
              return (
                <label key={addon.id} className={`flex min-h-12 items-center gap-3 py-2 ${addon.required ? "" : "cursor-pointer"}`}>
                  {/* A required add-on is a line of the bill, not a choice. */}
                  {addon.required ? null : (
                    <input
                      type="checkbox"
                      className="size-5 shrink-0"
                      checked={ticked}
                      onChange={() => setBillTicked(ticked ? billIds.filter((id) => id !== addon.id) : [...billIds, addon.id])}
                      data-testid={`bill-addon-${addon.id}`}
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    {primaryName(addon.nameEn, addon.nameZh, locale)}
                    <span className="ml-2 font-zh text-sm text-ink-soft">{secondaryName(addon.nameEn, addon.nameZh, locale)}</span>
                    <span className="ml-2 text-sm text-ink-soft">{amountLabel(addon)}</span>
                  </span>
                  <span className="shrink-0 font-display">
                    <Figure value={ticked ? (applied ? signedPence(applied.amountPence) : null) : ""} align="end" testId={`bill-addon-amount-${addon.id}`} />
                  </span>
                </label>
              );
            })}
          </fieldset>
        ) : null}
        <Collapse open={Boolean(fee)}>
          {fee ? (
            <div className="flex items-baseline justify-between pt-3 text-ink-soft" data-testid="checkout-fee">
              <span>{t("deliveryFee")}</span>
              <span className="font-display tabular-nums">
                <Roll>{formatPence(fee)}</Roll>
              </span>
            </div>
          ) : null}
        </Collapse>
        <div className="mt-3 flex items-baseline justify-between">
          <Kicker>{t("total")}</Kicker>
          <span className="font-display text-3xl">
            {/* While the shop works it out again the last total stays, dimmed; one that could not be worked out is not shown. */}
            <Figure value={known ? formatPence(sum) : priceFailed ? "…" : null} live align="end" testId="checkout-total" />
          </span>
        </div>
        <p className="mt-1 text-sm text-ink-soft">{known || priceFailed ? t("totalNote") : t("priceWorking")}</p>
        <Collapse open={Boolean(priceFailed)}>
          {priceFailed ? (
            <div className="space-y-2 pt-3" data-testid="price-failed">
              <Notice tone="alert">{["sold_out", "unknown_item", "bad_options", "bad_addon", "rate_limited"].includes(priceFailed) ? t(errorKey(priceFailed)) : t("priceFailed")}</Notice>
              <Button type="button" variant="line" onClick={() => setAttempt((n) => n + 1)}>
                {t("retry")}
              </Button>
            </div>
          ) : null}
        </Collapse>
        {table ? (
          <div className="mt-3" data-testid="checkout-table">
            <Notice>
              {t("bringToTable")} <strong className="font-display">{table}</strong>
            </Notice>
          </div>
        ) : null}
        <Collapse open={known && sum > MAX_ORDER_PENCE}>
          {known && sum > MAX_ORDER_PENCE ? (
            <div className="pt-3">
              <Notice tone="alert">{t("errTooLarge")}</Notice>
            </div>
          ) : null}
        </Collapse>
        <Collapse open={belowMinimum}>
          {belowMinimum ? (
            <div className="pt-3" data-testid="below-minimum">
              <Notice tone="alert">
                {t("minimumOrder")} {formatPence(minimum)}
              </Notice>
            </div>
          ) : null}
        </Collapse>
      </section>

      {offer.ways.length > 1 ? (
        <fieldset className="mt-8 space-y-2">
          <legend className="font-display text-xl">{t("howToGet")}</legend>
          {offer.ways.map((option) => (
            <Choice
              key={option}
              name="way"
              testId={`way-${option}`}
              checked={way === option}
              onChange={() => setWay(option)}
              title={t(option === "delivery" ? "wayDelivery" : "wayCollection")}
              hint={
                option !== "delivery"
                  ? t("wayCollectionHint")
                  : ordering.deliveryQuoted
                    ? `${t("wayUberHint")} ${t("minimumOrder")} ${formatPence(ordering.deliveryMinimumPence ?? 0)}${ordering.deliveryFreeOverPence != null ? ` · ${t("freeDeliveryOver")} ${formatPence(ordering.deliveryFreeOverPence)}` : ""}`
                    : `${t("wayDeliveryHint")} ${t("deliveryFee")} ${formatPence(ordering.deliveryFeePence ?? 0)} · ${t("minimumOrder")} ${formatPence(ordering.deliveryMinimumPence ?? 0)}`
              }
            />
          ))}
        </fieldset>
      ) : null}

      {/* Opens its own height when delivery is picked, and closes when it is not; closed, nothing of it is there to reach. */}
      <Collapse open={way === "delivery"} inert={way !== "delivery"}>
        {way === "delivery" ? (
          <section className="space-y-4 pt-8" data-testid="delivery-address">
            <h2 className="font-display text-xl">{t("deliveryAddress")}</h2>
            <Field id="address" label={t("deliveryAddress")} value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="street-address" maxLength={120} error={errors.address} />
            <Field id="postcode" label={t("postcode")} value={postcode} onChange={(e) => setPostcode(e.target.value)} autoComplete="postal-code" maxLength={10} error={errors.postcode} />
            {quoted ? (
              <div data-testid="delivery-quote">
                {currentQuote ? (
                  <p>
                    {t("deliveryFee")} <strong className="font-display" data-testid="quote-fee">{formatPence(fee)}</strong>{" "}
                    <span className="text-sm text-ink-soft">{t("quoteHeld")}</span>
                  </p>
                ) : (
                  <p className="text-sm text-ink-soft">{t("wayUberHint")}</p>
                )}
                <Button type="button" variant="line" className="mt-2" disabled={quoting} onClick={() => void getQuote()} data-testid="get-quote">
                  <Roll variant="fade">{quoting ? t("sending") : t("getQuote")}</Roll>
                </Button>
                <Collapse open={Boolean(errors.quote)}>
                  {errors.quote ? (
                    <div className="pt-2">
                      <Notice tone="alert">{errors.quote}</Notice>
                    </div>
                  ) : null}
                </Collapse>
              </div>
            ) : null}
          </section>
        ) : null}
      </Collapse>

      {askAllergens ? (
        <section className="mt-8 border border-rule bg-paper-raised p-4" data-testid="allergen-check">
          <h2 className="font-display text-xl">{t("allergenCheckTitle")}</h2>
          {allergens.length ? (
            <p className="mt-2 text-lg">{allergens.map((allergen) => t(ALLERGEN_KEY[allergen])).join(" · ")}</p>
          ) : (
            <p className="mt-2 text-ink-soft">{t("allergenCheckNone")}</p>
          )}
          <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-3">
            <input type="checkbox" className="mt-1 size-5 shrink-0" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} data-testid="allergen-confirm" />
            <span>{t("allergenConfirm")}</span>
          </label>
          <Collapse open={Boolean(errors.confirm)}>
            {errors.confirm ? (
              <p className="pt-1 text-sm text-accent-ink" role="alert">
                {errors.confirm}
              </p>
            ) : null}
          </Collapse>
        </section>
      ) : null}

      <section className="mt-8 space-y-4">
        <h2 className="font-display text-xl">{t("yourDetails")}</h2>
        <Field id="name" label={t("name")} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} error={errors.name} />
        <Field id="phone" label={t("phone")} value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" inputMode="tel" maxLength={25} hint={t("phoneHint")} error={errors.phone} />
        <Field id="notes" label={t("notes")} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} />
      </section>

      <fieldset className="mt-8 space-y-2">
        <legend className="font-display text-xl">{t("payWith")}</legend>
        {payWays.includes("card") ? (
          <PayOption value="card" current={payWith} onChange={setPayWith} title={t("payCard")} hint={t("payCardHint")} />
        ) : null}
        {payWays.includes("at_shop") ? (
          <PayOption
            value="at_shop"
            current={payWith}
            onChange={setPayWith}
            title={way === "delivery" ? t("payCashOnDelivery") : way === "eat_in" ? t("payAtCounter") : t("payAtShop")}
            hint={way === "delivery" ? t("payCashOnDeliveryHint") : way === "eat_in" ? t("payAtCounterHint") : t("payAtShopHint")}
          />
        ) : null}
        {payWays.includes("bank_transfer") ? (
          <PayOption value="bank_transfer" current={payWith} onChange={setPayWith} title={t("payBank")} hint={t("payBankHint")} />
        ) : null}
      </fieldset>

      {/* The total and the way to send stay at the bottom of the screen, like an app's (DAN-66). */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-rule bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur" data-bottom-bar data-testid="checkout-bar">
        <div className="mx-auto max-w-3xl px-4 py-3">
          <Collapse open={Boolean(errors.submit)}>
            {errors.submit ? (
              <div className="pb-3">
                <Notice tone="alert">{errors.submit}</Notice>
              </div>
            ) : null}
          </Collapse>
          <div className="flex items-center gap-4">
            <div className="shrink-0">
              <p className="font-display text-[0.72rem] leading-tight tracking-[0.18em] text-ink-soft uppercase">{t("stickyTotal")}</p>
              <p className="font-display text-2xl leading-tight">
                <Figure value={known ? formatPence(sum) : priceFailed ? "…" : null} testId="bar-total" />
              </p>
            </div>
            <Button
              type="submit"
              variant="accent"
              className="min-h-14 min-w-0 flex-1"
              disabled={busy || !known || sum > MAX_ORDER_PENCE || belowMinimum || !payWith || (quoted && !currentQuote)}
              data-testid="send-order"
            >
              <Roll variant="fade">{busy ? t("sending") : payWith === "card" ? t("continueToPay") : t("send")}</Roll>
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}

function PayOption({
  value,
  current,
  onChange,
  title,
  hint,
}: {
  value: PayWith;
  current: PayWith | null;
  onChange: (value: PayWith) => void;
  title: string;
  hint: string;
}) {
  return (
    <label className={`flex min-h-14 cursor-pointer items-start gap-3 border p-3 transition-colors duration-150 ${current === value ? "border-ink bg-paper-raised" : "border-rule"}`}>
      <input type="radio" name="pay" className="mt-1 size-5 shrink-0" checked={current === value} onChange={() => onChange(value)} data-testid={`pay-${value}`} />
      <span>
        <span className="block font-display text-lg">{title}</span>
        <span className="text-sm text-ink-soft">{hint}</span>
      </span>
    </label>
  );
}

function Choice({ name, testId, checked, onChange, title, hint }: { name: string; testId: string; checked: boolean; onChange: () => void; title: string; hint: string }) {
  return (
    <label className={`flex min-h-14 cursor-pointer items-start gap-3 border p-3 transition-colors duration-150 ${checked ? "border-ink bg-paper-raised" : "border-rule"}`}>
      <input type="radio" name={name} className="mt-1 size-5 shrink-0" checked={checked} onChange={onChange} data-testid={testId} />
      <span>
        <span className="block font-display text-lg">{title}</span>
        <span className="text-sm text-ink-soft">{hint}</span>
      </span>
    </label>
  );
}
