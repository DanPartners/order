"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, deliveryQuote, knowsConstraints, placeOrder, quote as askQuote } from "@/lib/api";
import { add, allergensIn, lines, MAX_ORDER_PENCE, orderLines, total } from "@/lib/basket";
import { amountLabel, formatPence, primaryName, secondaryName, signedPence } from "@/lib/format";
import { ALLERGEN_KEY, errorKey, useI18n, type CopyKey } from "@/lib/i18n";
import { useLocal, writeLocal } from "@/lib/storage";
import { sitePath } from "@/lib/site";
import { useSitePath } from "@/lib/use-site-path";
import { useTable } from "@/lib/table";
import { deliveryFeeFor, offerFor, orderingOf, payWaysFor, postcodeLooksRight, type Way } from "@/lib/ordering";
import type { DeliveryQuote, Menu, OrderLineInput, PayWith, Quote, Shop } from "@/lib/types";
import { reloadShop, useConstraintGroups } from "@/lib/use-shop";
import { notePlaced } from "@/lib/placed";
import { useLeaving } from "@/lib/use-leaving";
import { ALLERGENS_GROUP, applying, carriedIn, nameOf, namesIn, sentenceOf } from "@/lib/constraints";
import { firstProblemStep, nextStep, placeIn, previousStep, reachable, stepForError, stepNamed, stepOfProblem, stepsFor, type Problem } from "@/lib/checkout-steps";
import { backToStep, goToStep, replaceStep, useStepName } from "@/lib/use-checkout-step";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { Figure } from "./rolling";
import { ShopFrame } from "./shop-frame";
import { Button, Field, Kicker, Notice } from "./ui";

/** The button is always on screen, so what is wrong may not be: bring the first of it into view. */
function showProblem(form: HTMLElement | null) {
  window.setTimeout(() => {
    const first = form?.querySelector<HTMLElement>('[role="alert"]');
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    first?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
  }, 60);
}

export function CheckoutScreen() {
  return <ShopFrame>{(shop, menu) => <Checkout shop={shop} menu={menu} />}</ShopFrame>;
}

function Checkout({ shop, menu }: { shop: Shop; menu: Menu }) {
  const { t, locale } = useI18n();
  const constraintGroups = useConstraintGroups();
  const path = useSitePath();
  const router = useRouter();
  const { basket } = useLocal();
  const table = useTable();
  const order = useMemo(() => lines(basket, menu.items, menu.addons), [basket, menu.items, menu.addons]);
  // A line taken out stays a moment, closing, so the lines under it move up and do not jump.
  const rows = useLeaving(order, (line) => line.key);
  const allergens = allergensIn(order, menu.items);
  // The groups the customer confirms for this order (DAN-69): each one that is on, and asked on every order or carried by something in it.
  const carriedNow = useMemo(() => carriedIn(order, menu.items), [order, menu.items]);
  const asked = useMemo(() => applying(constraintGroups, carriedNow), [constraintGroups, carriedNow]);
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
      // What the shop asks to be confirmed changed after the page loaded: show it as it is now.
      if (["constraints_unconfirmed", "allergens_unconfirmed"].includes(code)) void reloadShop();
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
  // The groups ticked, by id. A tick stays if its group goes from the order and comes back.
  const [confirmed, setConfirmed] = useState<string[]>([]);
  /** An Uber quote, for the address it was asked for. */
  const [quote, setQuote] = useState<{ for: string; quote: DeliveryQuote } | null>(null);
  const [quoting, setQuoting] = useState(false);
  // What the customer has been told is missing, by pressing on with it missing. Each is said only while it is still so.
  const [flagged, setFlagged] = useState<Problem[]>([]);
  /** Why Uber's price could not be had: the shop's code. */
  const [quoteFailed, setQuoteFailed] = useState<string | null>(null);
  // A refusal from the shop when the order was sent, and the step it is said on: the one that fixes it (DAN-76).
  const [refused, setRefused] = useState<{ code: string; at: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const shownBefore = useRef<string | null>(null);
  // The step the address names (DAN-76), and the one last shown.
  const named = useStepName();
  const [lastStep, setLastStep] = useState<string | null>(null);

  const quoted = way === "delivery" && Boolean(ordering.deliveryQuoted);
  const addressKey = `${address.trim()}|${postcode.replace(/\s+/g, "").toUpperCase()}`;
  const currentQuote = quoted && quote?.for === addressKey ? quote.quote : null;

  // The shop's own figures where it has add-ons; otherwise the dishes with their choices, which is the whole bill.
  const priced = quoteKey ? (answer?.key === quoteKey ? answer.quote : null) : null;
  const priceFailed = quoteKey && answer?.key === quoteKey && !answer.quote ? (answer.code ?? "error") : null;
  const known = quoteKey ? priced !== null : true;
  const food = quoteKey ? (priced?.totalPence ?? 0) : total(order);
  const fee = way === "delivery" ? (deliveryFeeFor(ordering, currentQuote?.feePence ?? null, food) ?? 0) : 0;
  const minimum = way === "delivery" ? (ordering.deliveryMinimumPence ?? 0) : 0;
  const sum = food + fee;
  const belowMinimum = known && food < minimum;
  const tooLarge = known && sum > MAX_ORDER_PENCE;

  // The steps of this checkout (DAN-76): one section at a time, each the whole page. A step with nothing to ask is not among them.
  const steps = stepsFor({ ways: way ? offer.ways : [], checks: asked.map((group) => group.id) });
  const unticked = asked.filter((group) => !confirmed.includes(group.id)).map((group) => group.id);
  // Everything that stops the order going further now, said or not.
  const found: Problem[] = [];
  if (!known) found.push("price");
  if (tooLarge) found.push("size");
  if (belowMinimum) found.push("minimum");
  if (way === "delivery") {
    if (!address.trim()) found.push("address");
    if (!postcodeLooksRight(postcode)) found.push("postcode");
    if (quoted && !currentQuote) found.push("quote");
  }
  for (const id of unticked) found.push(`confirm:${id}`);
  if (!name.trim()) found.push("name");
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) found.push("phone");
  // The step shown: the one the address names, unless a step before it still has something to do. An address
  // that names something else (the link that skips to the page's content) leaves the step where it is.
  const inAddress = stepNamed(steps, named)?.id ?? null;
  const current = reachable(steps, named ? (inAddress ?? lastStep) : null, found);
  if (current.id !== lastStep) setLastStep(current.id);
  const shown = current.id;
  // A refusal lands on the step that fixes it, worked out once, with the shop as it is after the refusal.
  if (refused && refused.at === null) setRefused({ code: refused.code, at: stepForError(refused.code, steps, unticked).id });
  const landOn = refused?.at ?? null;
  useEffect(() => {
    if (!landOn) return;
    goToStep(landOn);
    showProblem(form.current);
  }, [landOn]);
  // The address says the step that is shown, so the browser's back and forward are never a step out.
  // Not once there is no order to step through: the one just sent has emptied the basket, and the page is leaving.
  const stepping = order.length > 0 && way !== null;
  useEffect(() => {
    if (stepping && inAddress && inAddress !== shown) replaceStep(shown);
  }, [stepping, inAddress, shown]);
  // A new step is a new page: it starts at its top, and its heading is where a keyboard or a screen reader is.
  useEffect(() => {
    const was = shownBefore.current;
    shownBefore.current = shown;
    if (was === null || was === shown) return;
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [shown]);

  if (order.length === 0) {
    return (
      <div className="arrive space-y-4">
        <h1 className="font-display text-3xl">{t("yourOrder")}</h1>
        {/* The order was refused and nothing of it is left: an item that has just sold out, say. */}
        {refused ? <Notice tone="alert">{t(errorKey(refused.code))}</Notice> : null}
        <p className="text-ink-soft">{t("basketEmpty")}</p>
        <Link href={path("/")} prefetch={false} className="inline-flex min-h-11 items-center font-display text-accent-ink underline">
          {t("backToMenu")}
        </Link>
      </div>
    );
  }

  /** What is missing, said under its own field: only what the customer pressed on without, and only while it is missing. */
  const told = (problem: Problem, key: CopyKey) => (flagged.includes(problem) && found.includes(problem) ? t(key) : undefined);

  /** Why there is no delivery price yet: what Uber or the shop said, or that it has still to be asked for. */
  const quoteProblem = quoteFailed ? t(errorKey(quoteFailed)) : told("quote", "needQuote");

  /** Asks Uber, through the shop, what a courier to this address costs. */
  async function getQuote() {
    const missing = found.filter((problem) => problem === "address" || problem === "postcode" || problem === "phone");
    setFlagged(missing);
    setQuoteFailed(null);
    if (missing.length) return;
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
      setQuoteFailed(error instanceof ApiError ? error.code : "error");
    } finally {
      setQuoting(false);
    }
  }

  /** "Continue": on to the next step, once this one has what it asks for (DAN-76). */
  function advance() {
    const here = found.filter((problem) => stepOfProblem(steps, problem).id === shown);
    setFlagged(here);
    if (here.length) return showProblem(form.current);
    setRefused(null);
    const next = nextStep(steps, shown);
    if (next) goToStep(next.id);
  }

  async function send() {
    // Every step was passed to get here, so nothing should be missing. If something is, go to where it is asked.
    const stuck = firstProblemStep(steps, found);
    if (stuck) {
      setFlagged(found);
      if (stuck.id === shown) showProblem(form.current);
      else goToStep(stuck.id);
      return;
    }
    if (!way || !payWith) return;
    setBusy(true);
    setRefused(null);
    try {
      const placed = await placeOrder({
        customerName: name.trim(),
        phone: phone.trim(),
        notes: notes.trim(),
        lines: wanted,
        ...(billAddons.length > 0 ? { addons: billIds } : {}),
        payWith,
        // Every group asked was ticked, or the form would not have got here; the shop checks it again.
        allergensConfirmed: asked.some((group) => group.id === ALLERGENS_GROUP),
        ...(knowsConstraints() ? { confirmed: asked.map((group) => group.id) } : {}),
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
      // What the shop asks to be confirmed changed after the page loaded: have it as it is now before saying where to tick.
      if (["constraints_unconfirmed", "allergens_unconfirmed"].includes(code)) await reloadShop();
      if (code === "quote_expired") setQuote(null);
      // Said on the step that fixes it, which the customer is taken to (DAN-76).
      setRefused({ code, at: null });
      setBusy(false);
    }
  }

  /** The button at the bottom, and Enter in a field: the next step, or on the last one the order itself. */
  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (current.kind === "pay") void send();
    else advance();
  }

  if (!way) {
    // The shop frame already says why (not taking orders, or a table link to switch).
    return null;
  }
  const place = placeIn(steps, shown);
  const before = previousStep(steps, shown);
  const last = current.kind === "pay";
  // The group this step asks, when it is a check. Allergens keep their own words; a shop's own group says its own.
  const checking = current.kind === "check" ? asked.find((group) => group.id === current.group) : undefined;
  const isAllergens = checking?.id === ALLERGENS_GROUP;
  const agreed = checking ? confirmed.includes(checking.id) : false;
  const names = !checking ? [] : isAllergens ? allergens.map((allergen) => t(ALLERGEN_KEY[allergen])) : namesIn(checking, carriedNow, locale);
  const missing = checking ? flagged.includes(`confirm:${checking.id}`) && !agreed : false;
  // One heading for each step: what it asks.
  const title =
    current.kind === "order"
      ? t("yourOrder")
      : current.kind === "way"
        ? t(offer.ways.length > 1 ? "howToGet" : "deliveryAddress")
        : checking
          ? isAllergens
            ? t("allergenCheckTitle")
            : nameOf(checking, locale)
          : current.kind === "details"
            ? t("yourDetails")
            : t("payWith");
  // What stops this step's button: said on the step itself, beside what puts it right.
  const held = last
    ? !known || tooLarge || belowMinimum || !payWith || (quoted && !currentQuote)
    : current.kind === "order"
      ? !known || tooLarge || (belowMinimum && offer.ways.length === 1)
      : current.kind === "way" && belowMinimum;
  // The delivery fee and the total: with the order, and again where it is sent.
  const totals = (
    <>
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
    </>
  );
  const underMinimum = (
    <Collapse open={belowMinimum}>
      {belowMinimum ? (
        <div className="pt-3" data-testid="below-minimum">
          <Notice tone="alert">
            {t("minimumOrder")} {formatPence(minimum)}
          </Notice>
        </div>
      ) : null}
    </Collapse>
  );
  return (
    // One step at a time, each the whole page (DAN-76). The gaps between a step's parts are each part's own, so a part that opens (the delivery address, an error) brings its gap with it.
    <form ref={form} onSubmit={submit} className="pb-10" noValidate>
      {/* The way back and where the customer is. These stay while the step under them changes. */}
      <div className="flex min-h-11 items-center justify-between gap-4">
        {before ? (
          <button
            type="button"
            className="press inline-flex min-h-11 cursor-pointer items-center text-sm text-accent-ink underline disabled:cursor-not-allowed disabled:opacity-40"
            disabled={busy}
            onClick={() => backToStep(before.id, before.id === steps[0].id)}
            data-testid="checkout-back"
          >
            {t("back")}
          </button>
        ) : (
          <Link href={path("/")} prefetch={false} className="inline-flex min-h-11 items-center text-sm text-accent-ink underline">
            {t("backToMenu")}
          </Link>
        )}
        <p id="checkout-progress" className="font-display text-[0.72rem] tracking-[0.18em] text-ink-soft uppercase" data-testid="checkout-progress">
          {t("stepOf").replace("{n}", String(place.number)).replace("{count}", String(place.of))}
        </p>
      </div>
      {/* The same said as a line: a part for each step, filled as far as this one. */}
      <ol className="flex gap-1" aria-hidden="true">
        {steps.map((step, index) => (
          <li key={index} className="relative h-[3px] flex-1 bg-rule">
            <span className="step-fill absolute inset-0 bg-accent" data-on={index < place.number || undefined} />
          </li>
        ))}
      </ol>

      {/* Keyed by the step, so each one arrives as a page of its own. */}
      <section key={shown} className="arrive" data-testid="checkout-step" data-step={shown}>
        <h1 ref={heading} tabIndex={-1} aria-describedby="checkout-progress" className="mt-4 border-b-[3px] border-ink pb-3 font-display text-3xl leading-none outline-none">
          {title}
        </h1>
        {/* What the shop said when it refused the order, on the step that fixes it. */}
        <Collapse open={Boolean(refused && refused.at === shown)}>
          {refused && refused.at === shown ? (
            <div className="pt-3" data-testid="checkout-refused">
              <Notice tone="alert">{t(errorKey(refused.code))}</Notice>
            </div>
          ) : null}
        </Collapse>

        {current.kind === "order" ? (
          <>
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
            {totals}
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
            <Collapse open={tooLarge}>
              {tooLarge ? (
                <div className="pt-3">
                  <Notice tone="alert">{t("errTooLarge")}</Notice>
                </div>
              ) : null}
            </Collapse>
            {underMinimum}
          </>
        ) : null}

        {current.kind === "way" ? (
          <>
            {offer.ways.length > 1 ? (
              <fieldset className="mt-4 space-y-2">
                <legend className="sr-only">{t("howToGet")}</legend>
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
                <div className="space-y-4 pt-6" data-testid="delivery-address">
                  <Field id="address" label={t("deliveryAddress")} value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="street-address" maxLength={120} error={told("address", "needAddress")} />
                  <Field id="postcode" label={t("postcode")} value={postcode} onChange={(e) => setPostcode(e.target.value)} autoComplete="postal-code" maxLength={10} error={told("postcode", "needPostcode")} />
                  {quoted ? (
                    <>
                      {/* Uber prices a delivery with the number its courier calls, so that is asked for here: the same one "Your details" shows again, filled in. */}
                      <Field id="phone" label={t("phone")} value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" inputMode="tel" maxLength={25} hint={t("phoneHint")} error={told("phone", "needPhone")} />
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
                        <Collapse open={Boolean(quoteProblem)}>
                          {quoteProblem ? (
                            <div className="pt-2">
                              <Notice tone="alert">{quoteProblem}</Notice>
                            </div>
                          ) : null}
                        </Collapse>
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}
            </Collapse>
            {underMinimum}
          </>
        ) : null}

        {/* One page, one box and one tick for each group asked. */}
        {checking ? (
          <div className="mt-4 border border-rule bg-paper-raised p-4" data-testid={isAllergens ? "allergen-check" : `constraint-check-${checking.id}`} data-constraint={checking.id}>
            {names.length ? <p className="text-lg">{names.join(" · ")}</p> : isAllergens ? <p className="text-ink-soft">{t("allergenCheckNone")}</p> : null}
            <label className={`flex min-h-11 cursor-pointer items-start gap-3 ${names.length || isAllergens ? "mt-3" : ""}`}>
              <input
                type="checkbox"
                className="mt-1 size-5 shrink-0"
                checked={agreed}
                onChange={(event) => setConfirmed((ids) => (event.target.checked ? [...ids.filter((id) => id !== checking.id), checking.id] : ids.filter((id) => id !== checking.id)))}
                data-testid={isAllergens ? "allergen-confirm" : `constraint-confirm-${checking.id}`}
              />
              <span>{isAllergens ? t("allergenConfirm") : sentenceOf(checking, locale)}</span>
            </label>
            <Collapse open={missing}>
              {missing ? (
                <p className="pt-1 text-sm text-accent-ink" role="alert">
                  {isAllergens ? t("needConfirm") : t("needConfirmGroup")}
                </p>
              ) : null}
            </Collapse>
          </div>
        ) : null}

        {current.kind === "details" ? (
          <div className="space-y-4 pt-4">
            <Field id="name" label={t("name")} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} error={told("name", "needName")} />
            <Field id="phone" label={t("phone")} value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" inputMode="tel" maxLength={25} hint={t("phoneHint")} error={told("phone", "needPhone")} />
            <Field id="notes" label={t("notes")} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} />
          </div>
        ) : null}

        {last ? (
          <>
            <fieldset className="mt-4 space-y-2">
              <legend className="sr-only">{t("payWith")}</legend>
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
            <div className="mt-6 border-t border-rule">{totals}</div>
          </>
        ) : null}
      </section>

      {/* The total and the way on stay at the bottom of the screen, like an app's (DAN-66): "Continue" on each step, and on the last the button that sends the order (DAN-76). */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-rule bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur" data-bottom-bar data-testid="checkout-bar">
        <div className="mx-auto max-w-3xl px-4 py-3">
          <div className="flex items-center gap-4">
            <div className="shrink-0">
              <p className="font-display text-[0.72rem] leading-tight tracking-[0.18em] text-ink-soft uppercase">{t("stickyTotal")}</p>
              <p className="font-display text-2xl leading-tight">
                <Figure value={known ? formatPence(sum) : priceFailed ? "…" : null} testId="bar-total" />
              </p>
            </div>
            <Button type="submit" variant="accent" className="min-h-14 min-w-0 flex-1" disabled={busy || held} data-testid={last ? "send-order" : "checkout-next"}>
              <Roll variant="fade">{!last ? t("next") : busy ? t("sending") : payWith === "card" ? t("continueToPay") : t("send")}</Roll>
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
