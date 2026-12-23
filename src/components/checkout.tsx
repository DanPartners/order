"use client";

import { CreditCard, Landmark, ShoppingBag, Truck } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ApiError, deliveryQuote, knowsConstraints, photoUrl, placeOrder, quote as askQuote } from "@/lib/api";
import { allergensIn, lines, MAX_ORDER_PENCE, orderLines, total } from "@/lib/basket";
import { amountLabel, formatPence, primaryName, secondaryName, signedPence } from "@/lib/format";
import { ALLERGEN_KEY, errorKey, useI18n, type CopyKey } from "@/lib/i18n";
import { namedItems, refusedNumbers, without } from "@/lib/serving";
import { writeLocal } from "@/lib/storage";
import { clearTakenOff, sayTakenOff } from "@/lib/taken-off";
import { seatClosed, setSeat, useSeat } from "@/lib/table";
import { cancelTablePayment, guestLabel, newSendKey, reloadTableCart, sameGuest } from "@/lib/table-cart";
import { useOrderBasket } from "@/lib/use-order-basket";
import { isPromoRefusal, placeRefusalKey, promoCodeOf, promoRate, promoRefusalText, sameBill, sameOrder, type PromoRefusal } from "@/lib/promo";
import { detailProblems as detailProblemsOf, detailsOptional, deliveryFeeFor, offerFor, payWaysFor, postcodeLooksRight, type Way } from "@/lib/ordering";
import type { DeliveryQuote, Menu, PayWith, PublicOrder, Quote, QuoteInput, Shop } from "@/lib/types";
import { reloadShop, useConstraintGroups } from "@/lib/use-shop";
import { notePlaced } from "@/lib/placed";
import { useLeaving } from "@/lib/use-leaving";
import { prefersStill } from "@/lib/use-media";
import { ALLERGENS_GROUP, applying, carriedIn, nameOf, namesIn, sentenceOf } from "@/lib/constraints";
import { firstProblemStep, nextStep, placeIn, previousStep, reachable, stepForAddress, stepForError, stepOfProblem, stepsFor, type Problem } from "@/lib/checkout-steps";
import { backToStep, goToStep, replaceStep, useStepName } from "@/lib/use-checkout-step";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { BillButton, BillFoot } from "./bill-foot";
import { WalletSheet } from "./pay";
import { Figure } from "./rolling";
import { TableGuestName } from "./table-cart";
import { TakenOffNote, useGone } from "./taken-off-note";
import { ArrowIcon, Button, Field, Hint, Label, LinkButton, MinusIcon, Notice, PlusIcon, QtyButton } from "./ui";

/** The button is always on screen, so what is wrong may not be: bring the first of it into view. */
function showProblem(form: HTMLElement | null) {
  window.setTimeout(() => {
    const first = form?.querySelector<HTMLElement>('[role="alert"]');
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    first?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
  }, 60);
}

/** What the paper bill gives the checkout on it (DAN-101). */
export type BillHost = {
  /** The bill is up (always, beside the menu on a wide screen): its steps may take the keyboard and scroll. */
  open: boolean;
  /** The bill is on the screen: up on a phone, or beside the menu on a wide screen even with nothing on it. What it says is then not said over the menu too. */
  seen: boolean;
  /** The bill's own scrolling body, where the steps are. */
  scroller: RefObject<HTMLDivElement | null>;
  /** The order is placed: the bill takes it from here (pay, the stamp, the slide up). `table`: the phone's table token, when it was the table's cart (DAN-145). */
  onPlaced: (placed: { token: string; order: PublicOrder; table?: string }) => void;
};

/**
 * The checkout, on the paper bill (DAN-76, DAN-101): one section at a time,
 * each the whole bill. The bill first (its lines, the charges on it, the
 * total), then how to get it, the checks, how to pay with the customer's
 * details and a note for the shop when those belong there, then sending.
 * Which steps there are, and where a problem or a refusal belongs, is
 * worked out in `checkout-steps.ts`; the step is in the page's address after
 * "#", so the phone's back goes to the step before, and from the first step
 * closes the bill.
 */
export function Checkout({ shop, menu, bill: { open: billOpen, seen: billSeen, scroller, onPlaced } }: { shop: Shop; menu: Menu; bill: BillHost }) {
  const { t, locale } = useI18n();
  const constraintGroups = useConstraintGroups();
  // At a table, the table's shared cart (DAN-136): anyone there changes any line, and whoever sends it sends it all.
  const { basket, table: shared, change } = useOrderBasket();
  const cart = shared?.cart ?? null;
  const you = cart?.you ?? null;
  // Another guest is sending the cart now, or paying for it by card (DAN-145): nothing changes it until they have.
  const othersSending = cart?.sending && !sameGuest(cart.sending, you) ? cart.sending : null;
  // This guest is paying for it, on its own page (the bill was closed meanwhile): going back to the bill lets it change.
  const youPaying = Boolean(cart?.paying && cart.sending && sameGuest(cart.sending, you));
  const locked = Boolean(othersSending) || youPaying;
  const [goingBack, setGoingBack] = useState<"busy" | "failed" | null>(null);
  const seat = useSeat();
  const table = seat?.name ?? null;
  const order = useMemo(() => lines(basket, menu.items, menu.addons), [basket, menu.items, menu.addons]);
  // A line taken out stays a moment, closing, so the lines under it move up and do not jump.
  const rows = useLeaving(order, (line) => line.key);
  const allergens = allergensIn(order, menu.items);
  // The groups the customer confirms for this order (DAN-69): each one that is on, and asked on every order or carried by something in it.
  const carriedNow = useMemo(() => carriedIn(order, menu.items), [order, menu.items]);
  const asked = useMemo(() => applying(constraintGroups, carriedNow), [constraintGroups, carriedNow]);
  // The shop's add-ons for the whole bill. One that is not required is the customer's to tick.
  const billAddons = useMemo(() => menu.addons.filter((addon) => addon.level === "bill"), [menu.addons]);
  const [billTicked, setBillTicked] = useState<string[] | null>(null);
  const billIds = useMemo(
    () => billAddons.filter((addon) => !addon.required && (billTicked ? billTicked.includes(addon.id) : addon.auto)).map((addon) => addon.id),
    [billAddons, billTicked],
  );
  // A shop with options or add-ons is told exactly how each dish is taken; any other gets a dish and how many.
  const explicit = menu.addons.length > 0 || menu.items.some((item) => (item.options?.length ?? 0) > 0);
  const wanted = useMemo(() => orderLines(order, explicit), [order, explicit]);
  // A promo code (DAN-67): typed on the bill, then applied. The shop checks it on every quote, for the way of ordering
  // once it is settled and the phone number once given, and works out what it takes off.
  const [promoText, setPromoText] = useState("");
  const [promo, setPromo] = useState<string | null>(null);
  // Why the shop refused the code, or took it off: said by the field, and on the step the customer is on.
  // `away`: it came off after the bill, when the way of ordering or the phone number was checked.
  const [promoNote, setPromoNote] = useState<(PromoRefusal & { away?: boolean }) | null>(null);
  // How the order is had, once the customer has settled it: before then a code is not checked for it.
  const [waySettled, setWaySettled] = useState(false);
  // The phone number the code is checked for, once the customer has given their details.
  const [promoPhone, setPromoPhone] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  // The shop said this order needs the details after all (a code counted by phone, or a way to pay that needs them):
  // they are asked for before it is sent again, whatever the way to pay (DAN-165).
  const [mustGiveDetails, setMustGiveDetails] = useState(false);
  const ordering = shop.ordering;
  const offer = offerFor(ordering, table, seat?.status === "paying");
  const [chosenWay, setWay] = useState<Way | null>(null);
  const way: Way | null = offer.open && offer.reason !== "table_off" ? (chosenWay && offer.ways.includes(chosenWay) ? chosenWay : offer.ways[0]) : null;
  // Where the shop has add-ons, or a code is applied, the shop works the bill out. Asked again whenever the order changes.
  const quoteInput: QuoteInput | null =
    (menu.addons.length > 0 || promo) && wanted.length > 0
      ? {
          lines: wanted,
          addons: billIds,
          ...(promo
            ? {
                promoCode: promo,
                ...(way && (waySettled || chosenWay !== null || offer.ways.length === 1) ? { fulfilment: way } : {}),
                ...(promoPhone ? { phone: promoPhone } : {}),
              }
            : {}),
        }
      : null;
  const quoteKey = quoteInput ? JSON.stringify(quoteInput) : "";
  const [answer, setAnswer] = useState<{ key: string; quote: Quote | null; code: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!quoteKey) return;
    let stale = false;
    // A moment's wait, so three quick taps on "+" ask once.
    const timer = window.setTimeout(() => {
      const asked = JSON.parse(quoteKey) as QuoteInput;
      askQuote(asked).then(
        (got) => {
          if (!stale) setAnswer({ key: quoteKey, quote: got, code: null });
        },
        (error: unknown) => {
          if (stale) return;
          const code = error instanceof ApiError ? error.code : "error";
          // The code was refused, or too many were tried from here: it comes off, the bill is worked out without it, and the
          // reason is said by the field and on the step the customer is on.
          if (asked.promoCode && (isPromoRefusal(code) || code === "rate_limited")) {
            setPromo(null);
            setPromoNote({ code, details: error instanceof ApiError ? error.details : {}, away: Boolean(asked.fulfilment || asked.phone) });
            return;
          }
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
  const payWays = way ? payWaysFor(ordering, way) : [];
  // The shop's answer for the bill as it is now.
  const exact = quoteKey && answer?.key === quoteKey ? answer : null;
  // Asked again only because the code is now checked against the way of ordering or the phone number, or came off
  // (DAN-67): the order is the same, so the customer stays on the step they are on while the shop works it out. With the
  // same code no figure changes, so the last bill stays up meanwhile.
  const askedNow = quoteKey ? (JSON.parse(quoteKey) as QuoteInput) : null;
  const askedBefore = askedNow && !exact && answer?.quote ? (JSON.parse(answer.key) as QuoteInput) : null;
  const rechecking = askedNow !== null && askedBefore !== null && sameOrder(askedBefore, askedNow);
  const carried = askedNow && askedBefore && rechecking && sameBill(askedBefore, askedNow) ? (answer?.quote ?? null) : null;
  // The shop's own figures where it has worked the bill out.
  const priced = exact ? exact.quote : carried;
  // The code on the bill, once the shop has taken it (DAN-67).
  const applied = promo && priced?.promo ? priced.promo : null;
  // A code counted by phone number: the customer gives their details before the order is sent (RK, 10 Dec 2026).
  const needsPhone = Boolean(promo && priced?.promoNeedsPhone);
  const [chosenPay, setPayWith] = useState<PayWith | null>(null);
  // A demo shop's card order: the wallet's stand-in is open, to pay before it is sent (DAN-110).
  const [wallet, setWallet] = useState(false);
  const payWith: PayWith | null = chosenPay && payWays.includes(chosenPay) ? chosenPay : (payWays[0] ?? null);
  // How to pay is chosen before the details (RK, 17 Dec 2026, DAN-165), and says whether the order needs them: never at a
  // table, nor on collection paid when it is placed; always to pay on collection or for a delivery. An order that may go
  // without them has no details step: it goes to the kitchen first, and the customer adds them on the order page after.
  // Pay on collection chosen after all puts the step back before the order goes. The cloud refuses the rest (`details_needed`).
  const optional = detailsOptional(way, payWith) && !needsPhone && !mustGiveDetails;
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
  // The note that names what came off the order says a "no longer served" refusal better than its own line would.
  const goneNow = useGone();
  const saidWhich = billSeen && goneNow.length > 0 && refused?.code === "not_served";
  const [busy, setBusy] = useState(false);
  // At a table, this phone's key for sending the cart at the version it shows (DAN-136): sent again after a lost answer, it makes no second order.
  const sendKey = useRef<{ version: number; key: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const shownBefore = useRef<string | null>(null);
  // The step the address names (DAN-76), and the one last shown.
  const named = useStepName();
  const [lastStep, setLastStep] = useState<string | null>(null);

  const quoted = way === "delivery" && Boolean(ordering.deliveryQuoted);
  const addressKey = `${address.trim()}|${postcode.replace(/\s+/g, "").toUpperCase()}`;
  const currentQuote = quoted && quote?.for === addressKey ? quote.quote : null;

  // The shop's own figures where it has worked the bill out; otherwise the dishes with their choices, which is the whole bill.
  const priceFailed = quoteKey && answer?.key === quoteKey && !answer.quote ? (answer.code ?? "error") : null;
  // Worked out by the shop for the bill as it is now. A bill carried over while the code is checked again is not, so nothing
  // is sent until it is; its figures are still shown and checked.
  const known = quoteKey ? Boolean(exact?.quote) : true;
  const figured = quoteKey ? priced !== null : true;
  const food = quoteKey ? (priced?.totalPence ?? 0) : total(order);
  // The delivery minimum and free delivery are on the bill before any code (RK, 10 Dec 2026, DAN-67); the fee is paid in full.
  const foodBefore = quoteKey ? (priced?.beforePromoPence ?? food) : food;
  const fee = way === "delivery" ? (deliveryFeeFor(ordering, currentQuote?.feePence ?? null, foodBefore) ?? 0) : 0;
  const minimum = way === "delivery" ? (ordering.deliveryMinimumPence ?? 0) : 0;
  const sum = food + fee;
  // A code that takes the bill to £0 makes a free order: nothing to pay, and no card asked for (DAN-67).
  const free = figured && Boolean(applied) && sum === 0;
  const belowMinimum = figured && foodBefore < minimum;
  const tooLarge = figured && sum > MAX_ORDER_PENCE;

  // The steps of this checkout (DAN-76): one section at a time, each the whole page. A step with nothing to ask is not among them.
  // How to pay is a step of its own where there is a choice to make, and nothing to choose for a free order.
  const steps = stepsFor({ ways: way ? offer.ways : [], checks: asked.map((group) => group.id), payChoices: free ? 0 : payWays.length, details: !optional });
  const unticked = asked.filter((group) => !confirmed.includes(group.id)).map((group) => group.id);
  // Everything that stops the order going further now, said or not.
  const found: Problem[] = [];
  // A bill not worked out yet goes back to the bill, unless the code is only being checked again (DAN-67).
  if (!known && !rechecking) found.push("price");
  if (tooLarge) found.push("size");
  if (belowMinimum) found.push("minimum");
  if (way === "delivery") {
    if (!address.trim()) found.push("address");
    if (!postcodeLooksRight(postcode)) found.push("postcode");
    if (quoted && !currentQuote) found.push("quote");
  }
  for (const id of unticked) found.push(`confirm:${id}`);
  // Who is ordering: needed where the order cannot go without it (DAN-117, DAN-165).
  const detailProblems: Problem[] = detailProblemsOf(name, phone);
  if (!optional) found.push(...detailProblems);
  // The step shown: the one the address names, unless a step before it still has something to do. An address
  // that names something else (the link that skips to the page's content) leaves the step where it is.
  // `#details` still lands where name and phone are asked, now on how to pay when that step is there.
  const inAddress = stepForAddress(steps, named)?.id ?? null;
  const current = reachable(steps, named ? (inAddress ?? lastStep) : null, found);
  if (current.id !== lastStep) setLastStep(current.id);
  const shown = current.id;
  // Which way the customer went, so the step arrives from that side (DAN-100): the next from the right, the one before from the left.
  const [travel, setTravel] = useState<{ step: string | null; how: "arrive" | "step-forward" | "step-back" }>({ step: null, how: "arrive" });
  if (travel.step !== shown) {
    const ids = steps.map((step) => step.id);
    setTravel({ step: shown, how: travel.step === null ? "arrive" : ids.indexOf(shown) < ids.indexOf(travel.step) ? "step-back" : "step-forward" });
  }
  const arrival = travel.how;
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
    if (stepping && inAddress && (inAddress !== shown || named !== shown)) replaceStep(shown);
  }, [stepping, inAddress, shown, named]);
  // A new step is a new page of the bill: it starts at its top, and its heading is where a keyboard or a screen reader is.
  useEffect(() => {
    const was = shownBefore.current;
    shownBefore.current = shown;
    if (was === null || was === shown) return;
    scroller.current?.scrollTo({ top: 0 });
    if (billOpen) heading.current?.focus({ preventScroll: true });
  }, [shown, billOpen, scroller]);

  if (order.length === 0) {
    return (
      <div className="px-5 py-6 text-center" data-testid="bill-empty">
        {/* The order was refused and nothing of it is left: an item that has just sold out, say. */}
        {billSeen ? <TakenOffNote className="mb-4 text-left" /> : null}
        {refused && !saidWhich ? <Notice tone="alert" className="mb-4 text-left">{t(placeRefusalKey(refused.code))}</Notice> : null}
        <span aria-hidden className="mx-auto grid size-14 place-items-center rounded-full bg-accent-tint text-accent-ink">
          <PlusIcon className="size-6" />
        </span>
        <p className="mt-3 type-sub">{t("orderPanelEmpty")}</p>
        <p className="mt-1 type-hint text-ink-soft">{t("orderPanelEmptyHint")}</p>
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
    const giving = current.kind === "details" || (current.kind === "method" && !optional);
    const here = found.filter((problem) => stepOfProblem(steps, problem).id === shown);
    setFlagged(here);
    if (here.length) return showProblem(form.current);
    setRefused(null);
    setPromoNote(null);
    // A code is checked for how the order is had once that is settled, and for the phone number once it is given (DAN-67).
    if (current.kind === "way") setWaySettled(true);
    if (giving || ((current.kind === "method" || current.kind === "details") && phone.trim())) setPromoPhone(phone.trim());
    const next = nextStep(steps, shown);
    if (next) goToStep(next.id);
  }

  /** "Apply": the code typed, checked by the shop with the bill (DAN-67). One that cannot be a code is not sent. */
  function applyPromo() {
    const code = promoCodeOf(promoText);
    setRefused(null);
    if (!code) {
      setPromo(null);
      setPromoNote({ code: "promo_unknown", details: {} });
      return;
    }
    setPromoNote(null);
    setPromo(code);
  }

  /** "Remove": the bill without the code. */
  function removePromo() {
    setPromo(null);
    setPromoNote(null);
    setPromoText("");
  }

  /** Sends the order. A demo shop's card order is paid with the wallet's stand-in first (`paid`), and the cloud has it paid at once (DAN-105, DAN-110). */
  async function send(paid = false) {
    // Every step was passed to get here, so nothing should be missing. If something is, go to where it is asked.
    const stuck = firstProblemStep(steps, found);
    if (stuck) {
      setFlagged(found);
      if (stuck.id === shown) showProblem(form.current);
      else goToStep(stuck.id);
      return;
    }
    if (!way || !payWith) return;
    // At a table, the cart as this phone shows it (DAN-136), while nobody else is sending it.
    if (shared && (!cart || locked)) return;
    if (cart && sendKey.current?.version !== cart.version) sendKey.current = { version: cart.version, key: newSendKey() };
    const tableCart = shared && cart && sendKey.current ? { version: cart.version, sendKey: sendKey.current.key } : null;
    if (shop.demo && payWith === "card" && !paid && !free) {
      setWallet(true);
      return;
    }
    setBusy(true);
    setRefused(null);
    try {
      const placed = await placeOrder({
        // An order that may go without them (DAN-165): sent without, unless they were given whole on the way here
        // (for pay on collection, before card was chosen after all). The customer adds them on the order page.
        customerName: optional && detailProblems.length ? "" : name.trim(),
        phone: optional && detailProblems.length ? "" : phone.trim(),
        notes: notes.trim(),
        // The table's cart is the order: the cloud takes its lines as they are now (DAN-136).
        lines: tableCart ? [] : wanted,
        ...(tableCart ? { tableCart } : {}),
        ...(billAddons.length > 0 ? { addons: billIds } : {}),
        payWith,
        // Every group asked was ticked, or the form would not have got here; the shop checks it again.
        allergensConfirmed: asked.some((group) => group.id === ALLERGENS_GROUP),
        ...(knowsConstraints() ? { confirmed: asked.map((group) => group.id) } : {}),
        // At a table, the phone's token says which (DAN-130); its name never goes.
        table: null,
        ...(way === "eat_in" && seat ? { tableToken: seat.token } : {}),
        fulfilment: way === "delivery" ? "delivery" : "collection",
        ...(way === "delivery" ? { address: address.trim(), postcode: postcode.trim() } : {}),
        ...(currentQuote ? { deliveryQuote: currentQuote.token } : {}),
        // The code the bill was worked out with: the shop checks it again (DAN-67).
        ...(applied ? { promoCode: applied.code } : {}),
      });
      // The table's cart empties itself, on every phone; this phone's own basket stays for another day.
      if (!tableCart) {
        writeLocal({ basket: [] });
        clearTakenOff();
      }
      // The order page shows the moment it goes through, once, to whoever placed it.
      notePlaced(placed.token);
      // The bill takes it from here: paid on it, stamped, and sent up (DAN-101). At a table, its way back to the bill (DAN-145).
      onPlaced(tableCart && shared ? { ...placed, table: shared.token } : placed);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "error";
      // A dish sold out after the menu loaded: show the menu as it is now.
      if (["sold_out", "unknown_item", "bad_options", "bad_addon"].includes(code)) void reloadShop();
      if (code === "not_served") {
        // No longer served at this time of day (DAN-166): what the shop named comes off the order, and the note on the bill
        // says which and why. The table's cart lost them at the shop, which says so with the cart; this phone's own loses them here.
        const gone = namedItems(refusedNumbers(error instanceof ApiError ? error.details : {}), menu.items);
        if (shared) void reloadTableCart(shared.token).catch(() => undefined);
        else if (gone.length > 0) {
          writeLocal({ basket: without(basket, gone) });
          sayTakenOff(gone);
        }
        void reloadShop();
      }
      // What the shop asks to be confirmed changed after the page loaded: have it as it is now before saying where to tick.
      if (["constraints_unconfirmed", "allergens_unconfirmed"].includes(code)) await reloadShop();
      if (code === "quote_expired") setQuote(null);
      // The table closed, or has a new key: the phone is no longer at it. Its bill is out: it takes nothing new.
      if (code === "table_closed" || code === "table_code_old") seatClosed();
      if (code === "table_paying" && seat) setSeat({ ...seat, status: "paying" });
      // The table's cart moved on, or someone else is sending it: show it as it is now.
      if (shared && ["cart_changed", "cart_sending", "cart_paying", "cart_sent", "cart_empty"].includes(code)) void reloadTableCart(shared.token).catch(() => undefined);
      // The code needs the phone number, or the order needs the details: they are asked for before it is sent again
      // (DAN-165). Any other refusal of the code takes it off, and the bill is worked out again without it for the
      // customer to check before sending again (DAN-67).
      if (code === "promo_needs_phone" || code === "details_needed") setMustGiveDetails(true);
      else if (isPromoRefusal(code)) {
        setPromo(null);
        setPromoNote(null);
      }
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
    // The shop frame says why (not taking orders, or a table link to switch); the bill only that it cannot be sent now, or that the table's bill is out.
    return (
      <div className="px-5 py-6" data-testid="checkout-held" data-reason={offer.reason ?? ""}>
        <Notice tone="warn">{t(offer.reason === "table_paying" ? "tablePaying" : "orderingClosed")}</Notice>
      </div>
    );
  }
  // Each way to pay as the customer reads it: on how to pay, and again where the order is sent.
  const payText = (pay: PayWith): { icon: ChoiceIcon; title: string; hint: string } =>
    pay === "card"
      ? { icon: "card", title: t("payCard"), hint: shop.demo ? t("demoCardNote") : t(shop.squareApplicationId ? "payCardHintSquare" : "payCardHint") }
      : pay === "bank_transfer"
        ? { icon: "bank", title: t("payBank"), hint: t("payBankHint") }
        : {
            icon: "collect",
            title: way === "delivery" ? t("payCashOnDelivery") : way === "eat_in" ? t("payAtCounter") : t("payAtShop"),
            hint: way === "delivery" ? t("payCashOnDeliveryHint") : way === "eat_in" ? t("payAtCounterHint") : t("payAtShopHint"),
          };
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
          : current.kind === "method"
            ? t("payWith")
            : current.kind === "details"
              ? t("yourDetails")
              : free
                ? t("freeOrder")
                : t("payTitle");
  // What stops this step's button: said on the step itself, beside what puts it right.
  const held = last
    ? !known || tooLarge || belowMinimum || !payWith || (quoted && !currentQuote) || locked
    : current.kind === "order"
      ? !known || tooLarge || (belowMinimum && offer.ways.length === 1)
      : current.kind === "way" && belowMinimum;
  // The delivery fee, a line of the bill: with the order, and again where it is paid. The total is at the bill's foot, once (DAN-114).
  const feeLine = (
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
    // One step at a time, each the whole bill (DAN-76, DAN-101). The gaps between a step's parts are each part's own, so a part that opens (the delivery address, an error) brings its gap with it.
    <form ref={form} onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4" inert={!billOpen || undefined}>
        {/* The way back and where the customer is, said once (DAN-114). These stay while the step under them changes: the way back fades in, and the step's number rolls. With nothing to go back to, the step is said at the left; it moves over for the way back. */}
        <div className="relative flex min-h-14 items-center pt-3">
          <LinkButton
            className={`absolute bottom-0 left-0 transition-opacity duration-200 ${before ? "delay-75" : "pointer-events-none opacity-0"}`}
            disabled={Boolean(before) && busy}
            tabIndex={before ? undefined : -1}
            aria-hidden={!before || undefined}
            onClick={() => (before ? backToStep(before.id, before.id === steps[0].id) : undefined)}
            data-testid={before ? "checkout-back" : undefined}
          >
            <ArrowIcon back />
            {t("back")}
          </LinkButton>
          <span aria-hidden className={`transition-[flex-grow] duration-300 ease-(--ease-travel) ${before ? "grow" : "grow-0"}`} />
          <p id="checkout-progress" className="type-label text-ink-soft" data-testid="checkout-progress">
            <Roll>{t("stepOf").replace("{n}", String(place.number)).replace("{count}", String(place.of))}</Roll>
          </p>
        </div>

        {/* What came off the order because it is no longer served at this time of day (DAN-166), on whichever step the customer is. */}
        {billSeen ? <TakenOffNote className="mt-3" /> : null}

        {/* Keyed by the step, so each one arrives as a page of its own, from the side it is on, as the one before hands over to it. */}
        <StepPage key={shown} how={arrival} data-testid="checkout-step" data-step={shown}>
          <h2 ref={heading} tabIndex={-1} aria-describedby="checkout-progress" className={`${current.kind === "order" ? "sr-only" : "mt-4 type-section"} outline-none`}>
            {title}
          </h2>
          {/* What the shop said when it refused the order, on the step that fixes it. */}
          <Collapse open={Boolean(refused && refused.at === shown && !saidWhich)}>
            {refused && refused.at === shown && !saidWhich ? (
              <div className="pt-3" data-testid="checkout-refused" data-code={refused.code}>
                <Notice tone="alert">{t(placeRefusalKey(refused.code))}</Notice>
              </div>
            ) : null}
          </Collapse>
          {/* The code came off since the bill (DAN-67): why, on the step the customer is on. The bill's own field says it there. */}
          <Collapse open={Boolean(promoNote?.away && current.kind !== "order")}>
            {promoNote?.away && current.kind !== "order" ? (
              <div className="pt-3" data-testid="promo-dropped" data-code={promoNote.code}>
                <Notice tone="alert">{promoRefusalText(promoNote, t, locale, way)}</Notice>
              </div>
            ) : null}
          </Collapse>
          {/* Another guest is sending the table's cart (DAN-136), or paying for it (DAN-145): it waits for them. */}
          <Collapse open={Boolean(othersSending)}>
            {othersSending ? (
              <div className="pt-3" data-testid="cart-sending" data-paying={cart?.paying || undefined}>
                <Notice tone="warn">{t(cart?.paying ? "cartPayingBy" : "cartSendingBy").replace("{name}", guestLabel(othersSending, t("guestN")))}</Notice>
              </div>
            ) : null}
          </Collapse>
          {/* This guest is paying for it, on the order's own page: back to the bill gives that payment up (DAN-145). */}
          <Collapse open={youPaying}>
            {youPaying && shared ? (
              <div className="pt-3" data-testid="cart-you-paying">
                <Notice tone="warn">{t(goingBack === "failed" ? "backToBillFailed" : "cartYouPaying")}</Notice>
                <LinkButton
                  className="mt-1"
                  disabled={goingBack === "busy"}
                  onClick={() => {
                    setGoingBack("busy");
                    cancelTablePayment(shared.token).then(
                      () => setGoingBack(null),
                      () => {
                        setGoingBack("failed");
                        void reloadTableCart(shared.token).catch(() => undefined);
                      },
                    );
                  }}
                  data-testid="cart-back-to-bill"
                >
                  <ArrowIcon back />
                  {t("backToBill")}
                </LinkButton>
              </div>
            ) : null}
          </Collapse>

          {current.kind === "order" ? (
            <>
              {shared ? <TableGuestName token={shared.token} you={you} /> : null}
              <ul data-testid="checkout-lines">
                {rows.map(({ key, item: line, leaving }) => {
                  const { item, qty, entry } = line;
                  // The shop's line, where it has priced the order: the add-ons on the item are its to say.
                  const shops = leaving ? undefined : priced?.lines[order.indexOf(line)];
                  const onDish = shops?.addons ?? [];
                  const thumb = photoUrl(item.photo, "thumb");
                  return (
                    // A line printed on: it feeds out (DAN-101). Going, it fades as its space closes, and is not to be used.
                    <li key={key} className={leaving ? "line-leaving" : "print-in"} data-testid={leaving ? undefined : "checkout-line"} inert={leaving} aria-hidden={leaving || undefined}>
                      <Collapse open={!leaving}>
                        <div className="flex gap-3 py-2.5">
                          {thumb ? (
                            // eslint-disable-next-line @next/next/no-img-element -- sized by the cloud already
                            <img src={thumb} alt="" className="h-[3.25rem] w-11 shrink-0 rounded-small object-cover" />
                          ) : (
                            <span aria-hidden className="grid h-[3.25rem] w-11 shrink-0 place-items-center rounded-small bg-accent-tint font-display text-lg text-accent-tint-ink tabular-nums">
                              {item.number}
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-3">
                              <span className="min-w-0 leading-snug font-semibold">{primaryName(item.nameEn, item.nameZh, locale)}</span>
                              <span className="shrink-0 text-right font-display tabular-nums">
                                <Figure value={quoteKey ? (shops?.totalPence != null ? formatPence(shops.totalPence) : null) : formatPence(line.unitPence * qty)} align="end" testId="line-total" />
                              </span>
                            </div>
                            {/* What it is, and how many of it: the count is changed where it is read (DAN-191). */}
                            <div className="mt-0.5 flex flex-wrap items-end gap-x-3">
                              <span className="min-w-0 flex-1 basis-28">
                                {secondaryName(item.nameEn, item.nameZh, locale) ? <span className="block font-zh type-hint text-ink-soft">{secondaryName(item.nameEn, item.nameZh, locale)}</span> : null}
                                {line.choices.length > 0 ? (
                                  <span className="block type-hint text-ink-soft" data-testid="line-choices">
                                    {line.choices.map((choice) => primaryName(choice.nameEn, choice.nameZh, locale)).join(" · ")}
                                  </span>
                                ) : null}
                                {(shops ? onDish : line.addons).map((addon) => (
                                  <span key={addon.id} className="block type-hint text-ink-soft" data-testid="line-addon">
                                    + {primaryName(addon.nameEn, addon.nameZh, locale)} {"amountPence" in addon ? signedPence(addon.amountPence) : amountLabel(addon)}
                                  </span>
                                ))}
                                {/* At a table, who added it (DAN-136). */}
                                {entry.by ? (
                                  <span className="mt-0.5 block type-label text-accent-ink" data-testid="line-by">
                                    {sameGuest(entry.by, you) ? t("addedByYou") : t("addedBy").replace("{name}", guestLabel(entry.by, t("guestN")))}
                                  </span>
                                ) : null}
                              </span>
                              <span className="mt-1 ml-auto flex shrink-0 items-center gap-1">
                                <QtyButton label={`${t("remove")}: ${item.number}`} className="size-10" disabled={locked} onClick={() => change(entry, -1)}>
                                  <MinusIcon className="size-4" />
                                </QtyButton>
                                <span className="w-7 text-center font-display">
                                  <Figure value={String(qty)} live testId="line-qty" />
                                </span>
                                <QtyButton label={`${t("add")}: ${item.number}`} tone="accent" className="size-10" disabled={locked} onClick={() => change(entry, 1)}>
                                  <PlusIcon className="size-4" />
                                </QtyButton>
                              </span>
                            </div>
                          </div>
                        </div>
                      </Collapse>
                    </li>
                  );
                })}
              </ul>
              {billAddons.length > 0 ? (
                <fieldset className="mt-1" data-testid="checkout-addons">
                  <legend className="sr-only">{t("billAddOns")}</legend>
                  {billAddons.map((addon) => {
                    const applied = priced?.addons.find((entry) => entry.id === addon.id);
                    const ticked = addon.required || billIds.includes(addon.id);
                    return (
                      <label key={addon.id} className={`flex min-h-control items-center gap-3 py-1.5 ${addon.required ? "" : "cursor-pointer"}`}>
                        {/* A required add-on is a line of the bill, not a choice. */}
                        {addon.required ? null : (
                          <input
                            type="checkbox"
                            checked={ticked}
                            onChange={() => setBillTicked(ticked ? billIds.filter((id) => id !== addon.id) : [...billIds, addon.id])}
                            data-testid={`bill-addon-${addon.id}`}
                          />
                        )}
                        <span className="min-w-0 flex-1">
                          {primaryName(addon.nameEn, addon.nameZh, locale)}
                          <span className="ml-2 font-zh type-hint text-ink-soft">{secondaryName(addon.nameEn, addon.nameZh, locale)}</span>
                          <span className="ml-2 type-hint text-ink-soft">{amountLabel(addon)}</span>
                        </span>
                        <span className="shrink-0 font-display">
                          <Figure value={ticked ? (applied ? signedPence(applied.amountPence) : null) : ""} align="end" testId={`bill-addon-amount-${addon.id}`} />
                        </span>
                      </label>
                    );
                  })}
                </fieldset>
              ) : null}
              {/* The code on the bill, after the shop's charges and discounts: what it takes off the food (DAN-67). */}
              <Collapse open={Boolean(applied)}>
                {applied ? (
                  <div className="flex items-baseline justify-between gap-3 py-2.5" data-testid="checkout-promo-line">
                    <span className="min-w-0">
                      {t("promoLine").replace("{code}", applied.code)}
                      {promoRate(applied) ? <span className="ml-2 type-hint text-ink-soft">{promoRate(applied)}</span> : null}
                    </span>
                    <span className="shrink-0 font-display tabular-nums">
                      <Figure value={signedPence(applied.amountPence)} align="end" testId="checkout-promo-amount" />
                    </span>
                  </div>
                ) : null}
              </Collapse>
              {ordering.promoCodes || promo || promoNote ? (
                <div className="mt-4" data-testid="promo">
                  {promo ? (
                    <div className="flex min-h-control items-center justify-between gap-3">
                      <span>
                        <span className="type-label text-ink-soft">{t("promoCode")}</span>{" "}
                        <strong className="font-display" data-testid="promo-applied">
                          {promo}
                        </strong>
                      </span>
                      <LinkButton disabled={busy || locked} onClick={removePromo} data-testid="promo-remove">
                        {t("promoRemove")}
                      </LinkButton>
                    </div>
                  ) : (
                    <>
                      <Label htmlFor="promo-code">{t("promoCode")}</Label>
                      <div className="mt-1.5 flex items-stretch gap-2">
                        <input
                          id="promo-code"
                          className="field min-w-0 flex-1 text-lg uppercase outline-none"
                          value={promoText}
                          onChange={(event) => setPromoText(event.target.value)}
                          // Enter applies the code; it does not confirm the bill.
                          onKeyDown={(event) => {
                            if (event.key !== "Enter") return;
                            event.preventDefault();
                            if (promoText.trim()) applyPromo();
                          }}
                          autoComplete="off"
                          autoCapitalize="characters"
                          spellCheck={false}
                          maxLength={30}
                          aria-invalid={promoNote ? true : undefined}
                          aria-describedby={promoNote ? "promo-code-error" : undefined}
                          disabled={locked}
                          data-testid="promo-input"
                        />
                        <Button type="button" variant="line" disabled={!promoText.trim() || locked} onClick={applyPromo} data-testid="promo-apply">
                          {t("promoApply")}
                        </Button>
                      </div>
                      <Collapse open={Boolean(promoNote)}>
                        {promoNote ? (
                          <p id="promo-code-error" className="pt-1.5 type-hint font-medium text-bad-ink" role="alert" data-testid="promo-error" data-code={promoNote.code}>
                            {promoRefusalText(promoNote, t, locale, way)}
                          </p>
                        ) : null}
                      </Collapse>
                    </>
                  )}
                </div>
              ) : null}
              {feeLine}
              <Hint className="mt-3">{figured || priceFailed ? t("totalNote") : t("priceWorking")}</Hint>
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
                    {shared ? <span className="mt-1 block">{t("cartSharedHint")}</span> : null}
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
                <fieldset className="mt-3 grid choice-track gap-1">
                  <legend className="sr-only">{t("howToGet")}</legend>
                  {offer.ways.map((option) => (
                    <Choice
                      key={option}
                      name="way"
                      testId={`way-${option}`}
                      checked={way === option}
                      onChange={() => setWay(option)}
                      icon={option === "delivery" ? "delivery" : "collect"}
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
                  <div className="mt-3 space-y-stack tile p-4" data-testid="delivery-address">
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
                              <span className="type-hint text-ink-soft">{t("quoteHeld")}</span>
                            </p>
                          ) : (
                            <Hint>{t("wayUberHint")}</Hint>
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

          {/* The names sit on the bill. One box holds the tick. */}
          {checking ? (
            <div className="mt-3" data-testid={isAllergens ? "allergen-check" : `constraint-check-${checking.id}`} data-constraint={checking.id}>
              {names.length ? (
                <ul className="mb-2.5 flex flex-wrap gap-1.5">
                  {names.map((entry) => (
                    <li key={entry} className="rounded-small bg-accent-tint px-3 py-1 font-medium text-accent-tint-ink">
                      {entry}
                    </li>
                  ))}
                </ul>
              ) : isAllergens ? (
                <p className="mb-3 text-ink-soft">{t("allergenCheckNone")}</p>
              ) : null}
              <label className="flex cursor-pointer items-center gap-4 tile p-4">
                <span className="min-w-0 flex-1">{isAllergens ? t("allergenConfirm") : sentenceOf(checking, locale)}</span>
                <input
                  type="checkbox"
                  className="size-8 rounded-small"
                  checked={agreed}
                  onChange={(event) => setConfirmed((ids) => (event.target.checked ? [...ids.filter((id) => id !== checking.id), checking.id] : ids.filter((id) => id !== checking.id)))}
                  data-testid={isAllergens ? "allergen-confirm" : `constraint-confirm-${checking.id}`}
                />
              </label>
              <Collapse open={missing}>
                {missing ? (
                  <p className="pt-2 type-hint font-medium text-bad-ink" role="alert">
                    {isAllergens ? t("needConfirm") : t("needConfirmGroup")}
                  </p>
                ) : null}
              </Collapse>
            </div>
          ) : null}

          {current.kind === "method" ? (
            <>
              <fieldset className="mt-3 grid choice-track gap-1">
                <legend className="sr-only">{t("payWith")}</legend>
                {payWays.map((pay) => (
                  <PayOption key={pay} value={pay} current={payWith} onChange={setPayWith} {...payText(pay)} />
                ))}
              </fieldset>
              {/* A note for the shop, under the ways to pay. */}
              <div className="mt-5">
                <Field id="notes" label={t("notes")} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} />
              </div>
              {/* Name and phone, when this way to pay needs them, on the same step as the choice (the details step folded in). */}
              {!optional ? (
                <div className="mt-5 space-y-stack" data-testid="checkout-details">
                  <Field id="name" label={t("name")} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} error={told("name", "needName")} />
                  <Field id="phone" label={t("phone")} value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" inputMode="tel" maxLength={25} hint={t("phoneHint")} error={told("phone", "needPhone")} />
                </div>
              ) : null}
            </>
          ) : null}

          {current.kind === "details" ? (
            <div className="mt-3 space-y-stack">
              <Field id="name" label={t("name")} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} error={told("name", "needName")} />
              <Field id="phone" label={t("phone")} value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" inputMode="tel" maxLength={25} hint={t("phoneHint")} error={told("phone", "needPhone")} />
            </div>
          ) : null}

          {last && free ? (
            // A code took the bill to £0 (DAN-67): nothing to pay, so no way to pay is asked for.
            <Notice className="mt-3" data-testid="free-order">
              {t("nothingToPay")}
            </Notice>
          ) : null}
          {last && !free && payWith ? (
            <>
              {/* The way to pay, chosen on how to pay where there was a choice (DAN-165), and the way back to change it. */}
              <PayingBy pay={payWith} {...payText(payWith)} change={steps.some((step) => step.kind === "method") ? () => goToStep("method") : null} busy={busy} changeLabel={t("changePay")} />
              {feeLine}
            </>
          ) : null}
          {last && !steps.some((step) => step.kind === "method") ? (
            // A note for the shop: on how to pay when that step is there, otherwise on the last step above the button that sends the order.
            <div className="mt-5">
              <Field id="notes" label={t("notes")} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} />
            </div>
          ) : null}
          {last && optional ? (
            // Sent without a name or phone: they can be added on the order page once it has gone (DAN-165).
            <p className="mt-3 type-hint text-ink-soft" data-testid="details-later">
              {t("detailsLater")}
            </p>
          ) : null}
        </StepPage>
      </div>

      {/* The total and the way on, at the foot of the bill (DAN-66, DAN-101): "Confirm" on the bill, "Continue" on each step, and on the last the button that sends the order. A demo's card is paid from this button, so it says so. */}
      <BillFoot total={<Figure value={figured ? formatPence(sum) : priceFailed ? "…" : null} live testId="checkout-total" />} data-testid="checkout-bar" inert={!billOpen || undefined}>
        <BillButton type="submit" state={busy ? "busy" : "idle"} done={t("stampSent")} disabled={held && !busy} data-testid={last ? "send-order" : "checkout-next"}>
          <Roll variant="fade">{!last ? (current.kind === "order" ? t("confirmBill") : t("next")) : payWith !== "card" || free ? t("send") : shop.demo ? `${t("payNow")} ${figured ? formatPence(sum) : ""}`.trim() : t("continueToPay")}</Roll>
          <ArrowIcon className="size-5" />
        </BillButton>
      </BillFoot>
      {wallet ? (
        <WalletSheet
          shop={shop}
          amountPence={sum}
          onCancel={() => setWallet(false)}
          onPaid={() => {
            setWallet(false);
            void send(true);
          }}
        />
      ) : null}
    </form>
  );
}

/**
 * One step of the checkout, as a page of the bill. It arrives from the side
 * it is on, and the step before hands over to it (DAN-114): as that step is
 * taken away a still copy of it stays where it stood and fades while the new
 * one comes in, so the bill is never blank between two steps. The copy is for
 * the eye only: it has no names or ids, and cannot be reached or read out.
 */
function StepPage({ how, children, ...props }: { how: string; children: React.ReactNode } & Record<`data-${string}`, string>) {
  const page = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = page.current;
    // Run as this step is taken away, while it is still on the page.
    return () => {
      const parent = node?.parentElement;
      if (!node || !parent || prefersStill()) return;
      const ghost = node.cloneNode(true) as HTMLElement;
      for (const element of [ghost, ...ghost.querySelectorAll<HTMLElement>("[id], [name], [for], [data-testid]")]) {
        for (const name of ["id", "name", "for", "data-testid", "data-step"]) element.removeAttribute(name);
      }
      ghost.inert = true;
      ghost.setAttribute("aria-hidden", "true");
      ghost.className = "step-ghost";
      // Where it stood, as it was scrolled: the bill goes back to its top for the new step.
      Object.assign(ghost.style, { top: `${node.offsetTop - parent.scrollTop}px`, left: `${node.offsetLeft}px`, width: `${node.offsetWidth}px`, height: `${Math.min(node.offsetHeight, parent.clientHeight - (node.offsetTop - parent.scrollTop))}px` });
      parent.append(ghost);
      const gone = () => ghost.remove();
      ghost.addEventListener("animationend", gone, { once: true });
      window.setTimeout(gone, 400);
    };
  }, []);
  return (
    <section ref={page} className={how} {...props}>
      {children}
    </section>
  );
}

type ChoiceIcon = "card" | "collect" | "bank" | "delivery";

const CHOICE_ICONS = { card: CreditCard, collect: ShoppingBag, bank: Landmark, delivery: Truck } as const;

/** An icon for each way to pay or to get the order, from the one set (DAN-114): plain, in ink (DAN-191). */
function ChoiceGlyph({ icon }: { icon: ChoiceIcon }) {
  const Icon = CHOICE_ICONS[icon];
  return <Icon aria-hidden className="size-6 shrink-0" strokeWidth={1.75} />;
}

function PayOption({
  value,
  current,
  onChange,
  icon,
  title,
  hint,
}: {
  value: PayWith;
  current: PayWith | null;
  onChange: (value: PayWith) => void;
  icon: ChoiceIcon;
  title: string;
  hint: string;
}) {
  return <Choice name="pay" testId={`pay-${value}`} checked={current === value} onChange={() => onChange(value)} icon={icon} title={title} hint={hint} />;
}

/** The way to pay chosen, on a tile like the choice it was, with "Change" back to how to pay when there was a choice (DAN-165). */
function PayingBy({ pay, icon, title, hint, change, busy, changeLabel }: { pay: PayWith; icon: ChoiceIcon; title: string; hint: string; change: (() => void) | null; busy: boolean; changeLabel: string }) {
  return (
    <div className="mt-3 flex min-h-16 items-center gap-3.5 tile px-4 py-3" data-testid="paying-by" data-pay={pay}>
      <ChoiceGlyph icon={icon} />
      <span className="min-w-0 flex-1">
        <span className="block leading-snug font-semibold" data-testid="paying-by-title">{title}</span>
        <span className="block type-hint text-ink-soft">{hint}</span>
      </span>
      {change ? (
        <LinkButton className="shrink-0" disabled={busy} onClick={change} data-testid="change-pay">
          {changeLabel}
        </LinkButton>
      ) : null}
    </div>
  );
}

/**
 * One of several, a row of its soft track: its icon, its name and what it
 * means. The chosen one is raised onto the card with a line round it in ink
 * (DAN-191). The whole row is the button: its round mark is there for a
 * screen reader, not drawn.
 */
function Choice({ name, testId, checked, onChange, icon, title, hint }: { name: string; testId: string; checked: boolean; onChange: () => void; icon: ChoiceIcon; title: string; hint: string }) {
  return (
    <label className="choice flex min-h-[3.875rem] items-center gap-3.5 px-3.5 py-2.5">
      <ChoiceGlyph icon={icon} />
      <span className="min-w-0 flex-1">
        <span className="block leading-snug font-semibold">{title}</span>
        <span className="block type-hint text-ink-soft">{hint}</span>
      </span>
      <input type="radio" name={name} className="choice-whole" checked={checked} onChange={onChange} data-testid={testId} />
    </label>
  );
}
