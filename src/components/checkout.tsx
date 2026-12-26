"use client";

import type { StripeExpressCheckoutElementConfirmEvent } from "@stripe/stripe-js";
import { CreditCard, Landmark, ShoppingBag, Truck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { ApiError, deliveryQuote, isToken, knowsConstraints, knowsSendKeys, loadOrder, photoUrl, placeOrder, quote as askQuote, sentOrder } from "@/lib/api";
import { allergenRows, asPriced, lines, MAX_LINES, MAX_ORDER_PENCE, MAX_QTY, offSale, orderLines, sameDish, total, type AllergenRow } from "@/lib/basket";
import { billRows } from "@/lib/bill";
import { amountLabel, formatPence, gap, labelled, primaryName, secondaryName, signedPence } from "@/lib/format";
import { allergenName, errorKey, useI18n, type CopyKey } from "@/lib/i18n";
import { fill } from "@/lib/money";
import { namedItems, refusedNumbers, without } from "@/lib/serving";
import { goneItself, readRefusal, refusalText, STOCK_CODES, stillSaid, usesShort, type StockRefusal } from "@/lib/refusal";
import { readLocal, writeLocal } from "@/lib/storage";
import { emailLooksRight } from "@/lib/bookings";
import { underCardMinimum } from "@/lib/card-minimum";
import { orderRefusalKey } from "@/lib/card-refusal";
import { doneField } from "@/lib/done-key";
import { useFreshStep } from "@/lib/fresh-step";
import { clearTakenOff, forgetUnsent, markUnsent, sayTakenOff } from "@/lib/taken-off";
import { seatClosed, setSeat, tableWords, useSeat } from "@/lib/table";
import { billChanged, cartKey, cartRefused, forgetSent, keepSent, orderKey, sendAnswered, sentByThisPage, unansweredCart, unansweredKey } from "@/lib/send-key";
import { keepMissedNote, missedNote } from "@/lib/missed-note";
import { onlyTakenOff, typedSince, whatNow, type Found, type OnBill } from "@/lib/sent-order";
import { cartSays, giveUpTablePayment, guestLabel, lineProblemCopy, useLineProblems, reloadTableCart, sameGuest, sayWentThrough, soldOutUnder, useAskWhileAtBank, useOthersDid, useWentThrough } from "@/lib/table-cart";
import { askForCart, noAnswer, notHeard, useLostSend, useSentOrder } from "@/lib/use-lost-send";
import { useOrderBasket } from "@/lib/use-order-basket";
import { billOf, codeTyped, isPromoOver, isPromoRefusal, isSaid, placeRefusalKey, promoCodeOf, promoRate, promoRefusalText, sameBill, sameOrder, triesAgain, UNCHECKED, type PromoRefusal } from "@/lib/promo";
import { orderButton, withSum } from "@/lib/order-button";
import { addressTooLong, asksForEmail, MAX_NOTE, noteLength, detailProblems as detailProblemsOf, detailsOptional, deliveryAreaLine, deliveryFeeFor, deliveryHint, offerFor, paidBeforeStart, payWaysFor, postcodeLooksRight, takesSquare, takesStripe, type Way } from "@/lib/ordering";
import type { Menu, PayWith, PlaceOrderInput, PublicOrder, QuoteInput, Shop } from "@/lib/types";
import { readShopSoon, reloadShop, useConstraintGroups, useSellsFood } from "@/lib/use-shop";
import { followOrder } from "@/lib/follow";
import { onceArrived } from "@/lib/history-back";
import { forgetLatest, isOver, latestOrder, notePlaced } from "@/lib/placed";
import { sitePath } from "@/lib/site";
import { useLeaving } from "@/lib/use-leaving";
import type { StripeForm } from "@/lib/stripe-form";
import { useStripeForm } from "@/lib/use-stripe-form";
import { showProblem } from "@/lib/show-problem";
import { cameBack, canGiveUp, putOnBill, waysAreAsked, waysShown } from "@/lib/give-up";
import { useBackFromPay, type GiveUp } from "@/lib/use-give-up";
import { mayBeHeld, useWaitingHolds } from "@/lib/waiting-holds";
import { prefersStill, useMedia } from "@/lib/use-media";
import { ALLERGENS_GROUP, applying, carriedIn, nameOf, namesIn, onScreen, sentenceOf, stillTicked, toRead, type ConstraintGroup } from "@/lib/constraints";
import { firstProblemStep, partForError, partsFor, placeOf, reachable, stepBefore, stepNamed, stepOf, stepOfProblem, STEPS, type Part, type Problem, type Step } from "@/lib/checkout-steps";
import { readAnswers, useAnswer } from "@/lib/checkout-answers";
import { backToFirst, backToStep, clearStep, goToStep, isStepName, replaceStep, useStepName } from "@/lib/use-checkout-step";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { BillButton, BillFoot } from "./bill-foot";
import { BoxesBelow } from "./boxes-below";
import type { Placed } from "./bill-sheet";
import { DetailsUse } from "./details-use";
import { KeptBill } from "./kept-bill";
import { NoAnswer } from "./no-answer";
import { FORWARD } from "./page-transition";
import { buttonClass } from "./button-style";
import { OrderSummary, type SummaryRow } from "./order-summary";
import { WalletSheet } from "./pay";
import { FirstOrder } from "./first-order";
import { Figure, Figured } from "./rolling";
import type { SquarePay } from "./square-payment";
import { StripeMethods } from "./stripe-methods";
import { TableGuestName, TableRefusedNote } from "./table-cart";
import { TablePaymentBack, useStopping } from "./table-payment-back";
import { CallShop } from "./no-answer";
import { TakenOffNote, useGone } from "./taken-off-note";
import { CallNumber, Filled } from "./text-link";
import { ArrowIcon, Button, Field, Hint, Label, LinesField, LinkButton, MinusIcon, Notice, PlusIcon, QtyButton } from "./ui";

/** Square's form, loaded only where a card is paid on Square. */
const SquarePayment = lazy(() => import("./square-payment").then((module) => ({ default: module.SquarePayment })));

/** The button is always on screen, so what is wrong may not be. Collection or delivery comes up whole, message and choices (DAN-211, text 28). */
const toProblem = (form: HTMLElement | null) => showProblem(form, "[data-testid='checkout-way']");

/**
 * Pay was pressed with the card form not filled in. What is wrong stands in Stripe's own frame, where no word of it can be
 * found, so the form itself is brought up, above the button (DAN-211, text 44). A field left open gives up the keyboard,
 * which would hide the button and what is said by it.
 */
function showCardForm(form: HTMLElement | null) {
  if (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement) document.activeElement.blur();
  const show = () => form?.querySelector("[data-testid='stripe-methods']")?.scrollIntoView({ block: "start", behavior: prefersStill() ? "auto" : "smooth" });
  window.setTimeout(show, 60);
  // Once more when the line by the button has opened, and left the page less room.
  window.setTimeout(show, 480);
}

/** What the paper bill gives the checkout on it (DAN-101). */
export type BillHost = {
  /** The bill is up (always, beside the menu on a wide screen): its steps may take the keyboard and scroll. */
  open: boolean;
  /** It is drawn over the menu, as on a phone, and not beside it. */
  over: boolean;
  /** The bill is on the screen: up on a phone, or beside the menu on a wide screen even with nothing on it. What it says is then not said over the menu too. */
  seen: boolean;
  /** The bill's own scrolling body, where the steps are. */
  scroller: RefObject<HTMLDivElement | null>;
  /** The order is placed: the bill takes it from here (pay, the stamp, the slide up). `table`: the phone's table token, when it was the table's cart (DAN-145). */
  onPlaced: (placed: Placed) => void;
  /** The order placed from this checkout, while it is paid on this page, in Stripe's form (DAN-242) or Square's. */
  placed: Placed | null;
  /** Its stamp, once it is paid. */
  stamp: "paid" | "sent" | null;
  /** The time to pay for it ran out. */
  lapsed: boolean;
  /** Its payment has been taken, and the shop's word is still to come. */
  taken: boolean;
  /** It is paid, and nobody has said for ten seconds how the order stands (DAN-259). */
  unheard: boolean;
  /** Its payment has been taken, by Stripe or by Square: the bill asks the shop until it has the order, and is stamped. */
  onTaken: (token: string) => void;
  /** At a table: the payment was given up, and the table's cart is on the bill again (DAN-145). */
  onBack: () => void;
  /** Giving it up found that it had gone through. */
  onPaidAfterAll: (order: PublicOrder | null) => void;
  /** Away from a table: the order that waits for its payment is given up, to pay another way (DAN-211, text 05). */
  wayBack: GiveUp;
  /** There is something to read though nothing may be left on the bill: it stays up (DAN-211, text 05). */
  onSaying: (saying: boolean) => void;
  /** A payment is going through, whichever checkout began it: the tablet may have been turned since (DAN-211, text 05). */
  goingThrough: boolean;
  onGoingThrough: (going: boolean) => void;
};

/**
 * The order of a table's cart that waits for this guest's payment (`waits`), for this phone to carry it on (DAN-211,
 * text 26): the latest order it keeps, once the shop says that one still waits, at this table. Null on a phone that
 * kept nothing, or that has opened another order since.
 */
function useWaitingOrder(waits: boolean, table: string | null): string | null {
  const [found, setFound] = useState<string | null>(null);
  const kept = waits ? latestOrder() : null;
  const token = kept && isToken(kept) ? kept : null;
  useEffect(() => {
    if (!token) return;
    return followOrder(token, {
      onData: ({ order }) => setFound(order.status === "awaiting_payment" && order.table === table ? token : null),
      onRefused: () => setFound(null),
    });
  }, [token, table]);
  return found === token ? token : null;
}

/**
 * The checkout, on the paper bill (DAN-101), in three steps (RK, 23 Dec 2026,
 * DAN-218), each the whole bill. The order first: its lines, the charges on
 * it and how to get it. Then what the customer confirms, a note for the shop,
 * and a button for each way to pay, which leads to the last: the way chosen,
 * with what it needs (where a delivery goes, the customer's details, the card
 * form) and the button that sends the order. What each step asks, and where a
 * problem or a refusal is said, is worked out in `checkout-steps.ts`; the
 * step is in the address after "#", so the phone's back goes from paying to
 * the ways to pay, on to the order, and from the order closes the bill.
 */
export function Checkout({ shop, menu, bill: { open: billOpen, over, seen: billSeen, scroller, onPlaced, placed: unpaid, stamp, lapsed, taken, unheard, onTaken, onBack, onPaidAfterAll, wayBack, onSaying, goingThrough, onGoingThrough } }: { shop: Shop; menu: Menu; bill: BillHost }) {
  const { t, locale } = useI18n();
  const constraintGroups = useConstraintGroups();
  const sellsFood = useSellsFood();
  // At a table, the table's shared cart (DAN-136): anyone there changes any line, and whoever sends it sends it all.
  const now = useOrderBasket();
  const { change } = now;
  // An order sent and being paid here (DAN-242): the page stays as it was when it was sent, so Stripe's form, and what was
  // typed in it, stay too. The basket itself is empty by then, and the table's cart is the shop's.
  const kept = unpaid?.here ?? null;
  const { basket, table: shared } = kept ?? now;
  const cart = shared?.cart ?? null;
  const you = cart?.you ?? null;
  // Another guest is sending the cart now, or paying for it by card (DAN-145): nothing changes it until they have.
  const othersSending = cart?.sending && !sameGuest(cart.sending, you) ? cart.sending : null;
  // This guest is paying for it, on its own page (the bill was closed meanwhile): going back to the bill lets it change.
  const youPaying = Boolean(cart?.paying && cart.sending && sameGuest(cart.sending, you));
  const locked = Boolean(othersSending) || youPaying;
  // A bank still working on a payment for the table (DAN-211, text 05): a line for every phone there, which holds nothing back.
  // As the shop says it now, not as the cart was sent.
  const atBank = Boolean(now.table?.cart?.paymentAtBank);
  const [goingBack, setGoingBack] = useStopping<"busy" | "bank" | "failed">(atBank);
  useAskWhileAtBank(now.table?.token ?? null, atBank && billOpen);
  // Their payment was found to have gone through, and the cart is not yet read as paid (DAN-211, text 05).
  const paidThrough = useWentThrough(shared?.token ?? null);
  const router = useRouter();
  const seat = useSeat();
  const table = seat?.name ?? null;
  // The order this guest's waiting payment is for, where this phone still knows it: to carry on paying it (DAN-211, text 26).
  const waiting = useWaitingOrder(youPaying, table);
  // This guest changes the order instead: the payment is given up, as under the card form (DAN-145).
  const giveUp = async (token: string) => {
    setGoingBack("busy");
    const found = await giveUpTablePayment(token, waiting);
    // Given up by the guest, or found to have run out: they know it, and the menu keeps no line for it (DAN-276).
    if (waiting && (found.kind === "back" || found.kind === "lapsed")) forgetLatest(waiting);
    if (found.kind === "paid") {
      // It went through after all, and the order is shown. A phone that does not know which it is says so, on the menu too.
      if (!waiting) sayWentThrough(token);
      else {
        notePlaced(waiting);
        if (found.order) onPlaced({ token: waiting, order: found.order, table: token });
        else {
          // Not read just now: its own page reads for itself. The cart, read meanwhile, may have emptied the bill, which then
          // goes back over its entry of the history: arriving there would drop a page asked for sooner.
          onceArrived(() => {
            clearStep();
            router.push(sitePath(`/order/${waiting}`), { transitionTypes: FORWARD });
          });
        }
      }
    }
    setGoingBack(found.kind === "kept" && !found.ended ? found.why : null);
  };
  // At a table the shop's cart is what is sent: every dish of it is shown, whatever this phone's menu says of it. So is every
  // dish of the order this page has sent, which the shop keeps as it was (DAN-261).
  const asHeld = Boolean(kept) || shared !== null;
  const order = useMemo(() => lines(basket, menu.items, menu.addons, asHeld), [basket, menu.items, menu.addons, asHeld]);
  // A dish of a held cart that the menu no longer has cannot be drawn: no total is said then, rather than one without it.
  const partial = asHeld && order.length < basket.length;
  // Such a dish on the table's cart, still to be sent: nothing is sent until this phone can show it (DAN-261).
  const missing = shared !== null && !kept && partial;
  const unshown = missing && !locked;
  // The lines of the table's cart that this page's menu cannot show as the shop has them: a dish it does not have, or calls
  // sold out or not served. The menu is older than the cart, and is read again at once; the page stays where it is meanwhile,
  // and nothing goes on from there (DAN-211, text 81).
  const stale =
    shared !== null && !kept && !locked
      ? basket.filter((entry) => !order.some((line) => line.entry === entry && !line.item.soldOut && !line.item.notServed)).map((entry) => entry.id).join()
      : "";
  const [readFor, setReadFor] = useState("");
  const reading = stale !== "" && readFor !== stale;
  if (stale === "" && readFor !== "") setReadFor("");
  const cartNow = useRef(basket);
  useEffect(() => {
    cartNow.current = basket;
  }, [basket]);
  // A dish that still cannot be drawn after that is said, to refresh the page.
  const saidUnshown = unshown && !reading;
  // A line taken out stays a moment, closing, so the lines under it move up and do not jump.
  const rows = useLeaving(order, (line) => line.key);
  // Why a line's + or - did not take (DAN-211, text 60); and where that dish has since gone, said above the bill.
  const lineProblems = useLineProblems();
  const goneProblem = shared && order.length > 0 ? Object.entries(lineProblems).find(([id]) => !order.some((line) => line.entry.id === id))?.[1] : undefined;
  // What the check before ordering says of each item, as it is taken (DAN-309).
  const allergens = allergenRows(order, menu.items);
  // The groups the customer confirms for this order (DAN-69): each one that is on, and asked on every order or carried by something in it.
  const carriedNow = useMemo(() => carriedIn(order, menu.items), [order, menu.items]);
  const asked = useMemo(() => applying(constraintGroups, carriedNow), [constraintGroups, carriedNow]);
  // At a table, the code and the ticked charges are the table's, the same on every phone (DAN-211, text 83). None of
  // them away from a table, or from a cloud that keeps none: then they are this phone's own.
  const extras = shared?.cart?.extras ?? null;
  const tableToken = extras ? (shared?.token ?? null) : null;
  // A change of them on its way to the shop from this phone: nothing is sent meanwhile, and the ticks show as asked.
  const [changing, setChanging] = useState(0);
  const [tickAsked, setTickAsked] = useState<string[] | null>(null);
  if (changing === 0 && tickAsked !== null) setTickAsked(null);
  function changeForTable(change: { addons?: string[]; promoCode?: string }): Promise<void> {
    setChanging((out) => out + 1);
    if (change.addons) setTickAsked(change.addons);
    return now.setExtras(change).finally(() => setChanging((out) => out - 1));
  }
  // The shop's add-ons for the whole bill. One that is not required is the customer's to tick.
  const billAddons = useMemo(() => menu.addons.filter((addon) => addon.level === "bill"), [menu.addons]);
  const [billTicked, setBillTicked] = useAnswer("billTicked");
  const tableTicked = extras ? (tickAsked ?? extras.ticked) : null;
  const chosenTicks = tableTicked ?? billTicked;
  const billIds = useMemo(
    () => billAddons.filter((addon) => !addon.required && (chosenTicks ? chosenTicks.includes(addon.id) : addon.auto)).map((addon) => addon.id),
    [billAddons, chosenTicks],
  );
  // A shop with options or add-ons is told exactly how each dish is taken; any other gets a dish and how many.
  const explicit = menu.addons.length > 0 || menu.items.some((item) => (item.options?.length ?? 0) > 0);
  const wanted = useMemo(() => orderLines(order, explicit), [order, explicit]);
  // A promo code (DAN-67): typed on the bill, then applied. The shop checks it on every quote, for the way of ordering
  // once it is settled and the phone number once given, and works out what it takes off.
  const [promoText, setPromoText] = useAnswer("promoText");
  const [ownPromo, setPromo] = useAnswer("promo");
  const tableCode = extras?.code ?? null;
  const promo = extras ? (tableCode?.code ?? null) : ownPromo;
  // Why the shop refused the code, or took it off: said by the field, and on the step the customer is on.
  const [promoNote, setPromoNote] = useAnswer("promoNote");
  // The code last kept off the bill: "Continue" does not try it again for the same bill (DAN-211, text 27).
  const [promoOff, setPromoOff] = useAnswer("promoOff");
  // Apply was pressed with no code typed.
  const [promoMissing, setPromoMissing] = useState(false);
  const [promoPhone, setPromoPhone] = useAnswer("promoPhone");
  // A demo shop's card order: the wallet's stand-in is open, to pay before it is sent (DAN-110).
  const [wallet, setWallet] = useState(false);
  const [name, setName] = useAnswer("name");
  const [phone, setPhone] = useAnswer("phone");
  const [email, setEmail] = useAnswer("email");
  const [notes, setNotes] = useAnswer("notes");
  // The note's field is open: the customer asked to write one (DAN-218).
  const [noting, setNoting] = useState(false);
  const [mustGiveDetails, setMustGiveDetails] = useAnswer("mustGiveDetails");
  const ordering = shop.ordering;
  const offer = offerFor(ordering, table, seat?.status === "paying");
  // Collection or delivery (DAN-211, text 28): where the shop offers both, neither is chosen until the customer does. One
  // chosen before that the shop has stopped since is asked for again, and stays asked while this page is up, even with one way left.
  // The stopped one stays in the answers until then: turned or loaded again, the page still says why and asks.
  const [chosenWay, setWay] = useAnswer("way");
  const [stopped, setStopped] = useAnswer("stopped");
  const [askAgain, setAskAgain] = useState(false);
  const taking = offer.open && offer.reason !== "table_off";
  const choosing = taking && !offer.ways.includes("eat_in");
  const lost = choosing && chosenWay !== null && (!offer.ways.includes(chosenWay) || stopped === chosenWay) ? chosenWay : null;
  if (lost && !askAgain) setAskAgain(true);
  // Only the other way is left (DAN-277): the order is now for that one, which the first step says before anything is sent.
  // The stopped one stays the answer until the customer goes on, so that turned or loaded again it is still said.
  const left = offer.ways.length === 1 && offer.ways[0] !== "eat_in" ? offer.ways[0] : null;
  const switched = lost && left && left !== lost ? lost : null;
  const asksWay = kept ? kept.way !== "eat_in" && offer.ways.length > 1 : choosing && (offer.ways.length > 1 || lost !== null || askAgain);
  // Not chosen yet when the shop dropped one of its two ways: the other is what it is now, which each step says (DAN-211, text 28).
  const [wayAsked, setWayAsked] = useAnswer("wayAsked");
  const isAsked = choosing && offer.ways.length > 1;
  useEffect(() => {
    if (isAsked) setWayAsked(true);
  }, [isAsked, setWayAsked]);
  const way: Way | null = kept ? kept.way : switched ? left : !taking || lost ? null : chosenWay && offer.ways.includes(chosenWay) ? chosenWay : asksWay ? null : offer.ways[0];
  const settledWay = wayAsked && !asksWay && way !== null && way !== "eat_in";
  // Where the shop has add-ons, or a code is applied, the shop works the bill out. Asked again whenever the order changes.
  const codedInput: QuoteInput | null =
    promo && wanted.length > 0
      ? { lines: wanted, addons: billIds, promoCode: promo, ...(way ? { fulfilment: way } : {}), ...(promoPhone ? { phone: promoPhone } : {}) }
      : null;
  // The table's code, refused for this phone's bill (DAN-211, text 83): it stays on the table's, and this one is worked
  // out without it, until the order or the code changes.
  const [codeRefused, setCodeRefused] = useState<{ key: string; refusal: PromoRefusal } | null>(null);
  const heldCode = extras && codedInput && codeRefused?.key === JSON.stringify(codedInput) ? codeRefused.refusal : null;
  const quoteInput: QuoteInput | null =
    codedInput && !heldCode ? codedInput : menu.addons.length > 0 && wanted.length > 0 ? { lines: wanted, addons: billIds } : null;
  const quoteKey = quoteInput ? JSON.stringify(quoteInput) : "";
  const billNow = billOf(wanted, way, billIds);
  const menuNow = useRef(menu);
  useEffect(() => {
    menuNow.current = menu;
  }, [menu]);
  const [answer, setAnswer] = useAnswer("priced");
  const [attempt, setAttempt] = useState(0);
  // A press on Pay is being seen to, by the page or by Square's form, which is taking the payment.
  const [sending, setBusy] = useState(false);
  const [squarePaying, setSquarePaying] = useState(false);
  // From that press until the order is paid or given back the price is not asked again, and an answer on its way is
  // dropped: the order may hold the code's one use by then, and the shop would say it has been used (DAN-211, text 27).
  // An order that is placed is the shop's to work out: its code is used by the order itself.
  const priceHeld = unpaid !== null || sending || squarePaying;
  const wasHeld = useRef(false);
  // The shop refuses to price a cart that someone else has and that has a dish it cannot take now: the last answer still fits it (DAN-261).
  const unaskable = locked && (partial || order.some((line) => offSale(line.item) || line.item.notServed));
  useEffect(() => {
    // Only while the bill is up on this phone (DAN-260): at a table every phone would ask at each dish, and one Wi-Fi counts as one.
    if (priceHeld) {
      wasHeld.current = true;
      return;
    }
    if (!quoteKey || !billOpen || unaskable) return;
    // Let go after a send that did not go through, an answer the page already has for this bill stands.
    const letGo = wasHeld.current;
    wasHeld.current = false;
    const had = readAnswers().priced;
    if (letGo && had?.key === quoteKey && had.quote) return;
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
          // Not `rate_limited`: the table's code was checked as it was kept, so it is the price that was not had (DAN-260).
          if (tableToken && asked.promoCode && isPromoRefusal(code)) {
            setCodeRefused({ key: quoteKey, refusal: { code, details: error instanceof ApiError ? error.details : {} } });
            // Over for everyone: the shop takes it off the table's bill as that is read.
            if (isPromoOver(code) || code === "promo_not_started" || code === "promo_wrong_way") void reloadTableCart(tableToken).catch(() => undefined);
            setWallet(false);
            return;
          }
          // The code was refused, or too many were tried from here: it comes off, the bill is worked out without it, and the
          // reason is said by the field and on the step the customer is on.
          const last = readAnswers().priced;
          const wasOn = Boolean(asked.promoCode) && (last?.quote?.promo?.code ?? last?.codeOn) === asked.promoCode;
          const triedOn = billOf(asked.lines, asked.fulfilment, asked.addons);
          // With no answer about a code that is not on the bill yet, it stays in the box, and the next press tries it (DAN-211, text 27).
          if (!tableToken && asked.promoCode && !wasOn && noAnswer(error)) {
            setPromo(null);
            setPromoNote({ code: UNCHECKED, details: {} });
            setPromoOff({ typed: asked.promoCode, reason: UNCHECKED, bill: triedOn });
            return;
          }
          // One that is on the bill is good: too many prices were asked for from this Wi-Fi, and it stays on (DAN-260).
          if (!tableToken && asked.promoCode && (isPromoRefusal(code) || (code === "rate_limited" && !wasOn))) {
            setPromo(null);
            setPromoOff({ typed: asked.promoCode, reason: code, bill: triedOn });
            setPromoNote({ code, details: error instanceof ApiError ? error.details : {}, away: Boolean(asked.fulfilment || asked.phone), gone: wasOn && isPromoOver(code) });
            // Not paid at a total that has just changed: a demo's wallet closes, and the bill says why.
            setWallet(false);
            return;
          }
          // The menu has changed under the order: show it as it is now.
          // Its words are taken with the names the menu has now (DAN-261).
          const short = error instanceof ApiError ? readRefusal(code, error.details, menuNow.current.items) : null;
          if ([...STOCK_CODES, "menu_changed", "bad_options", "bad_addon"].includes(code)) void reloadShop();
          // What the shop asks to be confirmed changed after the page loaded: show it as it is now.
          if (["constraints_unconfirmed", "allergens_unconfirmed"].includes(code)) void reloadShop();
          setAnswer({ key: quoteKey, quote: null, code, refusal: short, ...(wasOn ? { codeOn: asked.promoCode } : {}) });
        },
      );
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [quoteKey, attempt, priceHeld, billOpen, unaskable, tableToken, setAnswer, setPromo, setPromoNote, setPromoOff]);
  const payWays = kept ? kept.payWays : way ? payWaysFor(ordering, way) : [];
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
  // Used up by this number, the number can still be put right.
  const needsPhone = Boolean(promo && (priced?.promoNeedsPhone || heldCode?.code === "promo_used_by_you"));
  // A code the shop took off the table's bill (DAN-211, text 83), until this guest goes on from the order. Not said
  // twice where the refusal of a send is saying it.
  const offKey = extras?.promoOff ? `${extras.promoOff.code} ${extras.promoOff.reason}` : null;
  const [seenOff, setSeenOff] = useState<string | null>(null);
  if (tableCode && seenOff !== null) setSeenOff(null);
  const [chosenPay, setPayWith] = useAnswer("payWith");
  const [address, setAddress] = useAnswer("address");
  const [postcode, setPostcode] = useAnswer("postcode");
  const [ticked, setTicked] = useAnswer("ticked");
  useEffect(() => {
    if (!stale) return;
    void reloadShop().then(() => {
      // Such a dish still on the bill was not on it as the customer ticked: every tick comes off, to be read and given again.
      // One the shop has taken off meanwhile leaves them: less than was read is on the order.
      const behind = stale.split(",");
      if (cartNow.current.some((entry) => behind.includes(String(entry.id)))) {
        setTicked((before) => Object.fromEntries(Object.entries(before).map(([id, list]) => [id, list && null])));
      }
      setReadFor(stale);
    });
  }, [stale, setTicked]);
  const [quote, setQuote] = useAnswer("deliveryQuote");
  const [quoting, setQuoting] = useState(false);
  // What the customer has been told is missing, by pressing on with it missing. Each is said only while it is still so.
  const [flagged, setFlagged] = useState<Problem[]>([]);
  /** Why Uber's price could not be had: the shop's code. */
  // `menu`: the one it was said with (DAN-261).
  const [quoteFailed, setQuoteFailed] = useState<{ code: string; short: StockRefusal | null; menu: Menu } | null>(null);
  // A refusal from the shop when the order was sent, and the part of a page it is said at: where it is put right (DAN-76, DAN-218).
  // `short`: what it named (DAN-261). `said`: the note has named the dish it was about, so its own line says no more.
  // `details`: all it sent beside the code, which words some of them (DAN-265).
  // `sum`: what the bill came to as a card was said to be too small for it (DAN-263).
  const [refused, setRefused] = useState<{ code: string; at: Part | null; short?: StockRefusal | null; said?: boolean; menu?: Menu; sum?: number; details?: Record<string, unknown> } | null>(null);
  // The order the shop has of a send that had no answer, while the customer says what to do about it (DAN-211, text 76).
  const [first, setFirst] = useState<NonNullable<Found> | null>(null);
  // "Send this one too" was pressed: the first order's key, not asked about again on that press's way to the shop. A press that stops short forgets it.
  const alsoFor = useRef<string | null>(null);
  // A code that came off is tried again once the way or the dishes change: what was said of it may no longer be so
  // (DAN-211, text 27). Not while somebody else has the table's cart, which they are sending. At a table it is the
  // table's code (text 83): tried by this phone while its bill is up, and only while the table has none.
  const retried = !promo && !priceHeld && !locked && changing === 0 && (!extras || billOpen) && wanted.length > 0 && triesAgain(promoOff, codeTyped(promoText), billNow) ? promoOff.typed : null;
  // Nor do the words stand that a refused send left by the button.
  if (retried && refused && isPromoRefusal(refused.code)) setRefused(null);
  /** The table's code goes by the shop before it is kept: refused, the reason is this phone's alone, and is said once. */
  function codeForTable(code: string) {
    const bill = billNow;
    setPromoNote(null);
    setPromoOff(null);
    changeForTable({ promoCode: code }).catch((error: unknown) => {
      if (!(error instanceof ApiError)) return;
      setPromoNote({ code: error.code, details: error.details });
      setPromoOff({ typed: code, reason: error.code, bill });
    });
  }
  const retryForTable = useEffectEvent(codeForTable);
  useEffect(() => {
    if (!retried) return;
    if (!tableToken) {
      setPromoNote(null);
      setPromo(retried);
      return;
    }
    // A moment's wait, as for the price, so that three quick presses on "+" try once.
    const timer = window.setTimeout(() => retryForTable(retried), 250);
    return () => window.clearTimeout(timer);
  }, [retried, tableToken, setPromo, setPromoNote]);
  // A code somebody put on the table's bill, or the next round, leaves this phone's refused one behind.
  const tableMovedOn = Boolean(tableToken) && (Boolean(tableCode) || wanted.length === 0);
  useEffect(() => {
    if (tableMovedOn) setPromoOff(null);
  }, [tableMovedOn, setPromoOff]);
  // The note that names what came off the order says a "no longer served" refusal better than its own line would.
  const goneNow = useGone();
  const namedGone = Boolean(refused?.short && goneItself(refused.short) && goneNow.some((item) => item.number === refused.short?.item.number));
  if (refused && !refused.said && billSeen && namedGone) setRefused({ ...refused, said: true });
  const saidWhich = billSeen && ((goneNow.length > 0 && refused?.code === "not_served") || namedGone || Boolean(refused?.said));
  // What it named is put right once the order no longer asks for it: said until then, and not after (DAN-261).
  const stands = (said: { short?: StockRefusal | null; menu?: Menu } | null) => stillSaid(said, order, menu) !== null;
  /** What is kept of a refusal as the customer goes on or back: one that still stands, so that it is there on their return. */
  const stillShort = (before: typeof refused) => (before?.short && !goneItself(before.short) && stands(before) ? before : null);
  /** The words of a refusal: its own where it named what is short, or else the code's. */
  const refusalWords = (code: string, short: StockRefusal | null | undefined, plain: CopyKey) => (short && refusalText(short, t, locale)) || t(plain);
  // A bill that has emptied starts the next order clean: no old refusal, and nothing ticked (DAN-261).
  const emptyNow = order.length === 0;
  const [wasEmpty, setWasEmpty] = useState(emptyNow);
  const hadLines = useRef(!emptyNow);
  if (wasEmpty !== emptyNow) {
    setWasEmpty(emptyNow);
    if (!emptyNow) setRefused(null);
  }
  // The card form, Stripe's or Square's, is on the page and can be used; and why its payment did not go through, or was not taken (DAN-242).
  const [cardReady, setCardReady] = useState(false);
  // How the bill's button presses Square's Pay.
  const square = useRef<SquarePay>(null);
  // Kept with the answers: a card can be refused while the tablet is being turned, and the checkout drawn again says so (DAN-211, text 28).
  const [failed, setFailed] = useAnswer("payFailed");
  const orderNow = unpaid?.token ?? null;
  const failedNow = failed?.order === orderNow ? failed : null;
  // Pay was pressed with the card form not filled in; and the phone's own wallet, by name, which needs no card typed (DAN-211, text 44).
  const [fillIn, setFillIn] = useState(false);
  const [walletName, setWalletName] = useState<string | null>(null);
  // The total on the screen as a wallet's sheet opened; and whether it was agreed to while the shop was still working another
  // out, which is said once that is known.
  const sheetTotal = useRef<number | null>(null);
  const [agreedMeanwhile, setAgreedMeanwhile] = useState(false);
  // The total on the screen as the pointer went down on the bill's button. None: pressed with the keyboard.
  const pressTotal = useRef<number | null>(null);
  // Stripe's form has been on the page: from then on it stays there, out of sight on the other steps, with what is typed in it.
  const [formOpened, setFormOpened] = useState(false);
  const sayPayFailed = (why: string | null, order = orderNow) => {
    setAgreedMeanwhile(false);
    wayBack.forget();
    setFailed(why === null ? null : { order, why });
  };
  /** The total is another than the one agreed to. Only that is kept: the words are written from the bill as it is now, which can change again. */
  const sayTotalChanged = (order = orderNow) => {
    setAgreedMeanwhile(false);
    wayBack.forget();
    setFailed({ order, why: null });
  };
  // A card was typed in a form that is no longer there: the tablet was turned, and this one's is new (DAN-211, text 28).
  const [, setCardTyped] = useAnswer("cardTyped");
  const [cardAgain, setCardAgain] = useState(() => readAnswers().cardTyped);
  function cardIsTyped() {
    setCardTyped(true);
    setCardAgain(false);
  }
  /** The card form can be used, or no longer: the next one is new and empty, so a card typed in it has to be typed again. */
  function cardFormIs(ready: boolean) {
    setCardReady(ready);
    if (!ready && readAnswers().cardTyped) setCardAgain(true);
  }
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const shownBefore = useRef<Step | null>(null);
  // "Change" was pressed: the first step comes up at the choice, not at its top.
  const toWay = useRef(false);
  // The page the address names (DAN-76), and the one last shown.
  const named = useStepName();
  const [lastStep, setLastStep] = useState<Step | null>(null);

  const quoted = way === "delivery" && Boolean(ordering.deliveryQuoted);
  const addressKey = `${address.trim()}|${postcode.replace(/\s+/g, "").toUpperCase()}`;
  const currentQuote = quoted && quote?.for === addressKey ? quote.quote : null;

  // The shop's own figures where it has worked the bill out; otherwise the dishes with their choices, which is the whole bill.
  const priceFailed = quoteKey && answer?.key === quoteKey && !answer.quote ? (answer.code ?? "error") : null;
  // Worked out by the shop for the bill as it is now. A bill carried over while the code is checked again is not, but its
  // figures stand: they are shown, and the order may be sent on them, as the shop checks the code once more when it is.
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
  // How to pay is the customer's to choose, even where there is one way, by its button. A free order is asked for none.
  const payWith: PayWith | null = chosenPay && payWays.includes(chosenPay) ? chosenPay : free ? (payWays[0] ?? null) : null;
  // It is chosen before the details (RK, 17 Dec 2026, DAN-165), and says whether the order needs them: never at a
  // table, nor on collection paid when it is placed; always to pay on collection or for a delivery. An order that may go
  // without them is not asked for them: it goes to the kitchen first, and the customer adds them on the order page after.
  // The cloud refuses the rest (`details_needed`).
  const optionalFor = (pay: PayWith | null) => detailsOptional(way, pay) && !needsPhone && !mustGiveDetails;
  const optional = optionalFor(payWith);
  const belowMinimum = figured && foodBefore < minimum;
  const tooLarge = figured && sum > MAX_ORDER_PENCE;

  // What the steps ask on this visit (DAN-218).
  const asksEmail = asksForEmail(shop, way);
  const parts = partsFor({ ways: asksWay ? offer.ways : [], way, askAgain: asksWay, checks: asked.length, free, details: !optional, email: asksEmail });
  const unticked = asked.filter((group) => !stillTicked(ticked[group.id], toRead(group, carriedNow, allergens))).map((group) => group.id);
  // Everything that stops the order going further now, said or not. First what stops it however it is paid.
  const found: Problem[] = [];
  if (taking && !way) found.push("way");
  // A bill not worked out yet goes back to the bill, unless the code is only being checked again (DAN-67), or somebody at the
  // table has changed it under a guest who is past the first step (DAN-211, text 44): they stay, and the button waits for it.
  // So does one who has come back from an order they gave up (DAN-211, text 05).
  const reworking = (shared !== null || cameBack(answer)) && !kept && lastStep !== null && lastStep !== "order" && !priceFailed && Boolean(answer?.quote);
  if (!known && !rechecking && !reworking) found.push("price");
  if (tooLarge) found.push("size");
  // A set meal short of a dish (DAN-261): the guest takes it off before going on.
  const shortSets = kept || locked ? [] : order.filter((line, at) => line.item.short && order.findIndex((other) => other.item.number === line.item.number) === at).map((line) => line.item);
  if (shortSets.length > 0) found.push("short");
  if (saidUnshown) found.push("unshown");
  if (belowMinimum) found.push("minimum");
  if (way === "delivery") {
    // One too long counts as not filled in yet (DAN-211, text 29): the shop would refuse it.
    if (!address.trim() || addressTooLong(address)) found.push("address");
    if (!postcodeLooksRight(postcode)) found.push("postcode");
    if (quoted && !currentQuote) found.push("quote");
  }
  for (const id of unticked) found.push(`confirm:${id}`);
  // A note the shop would refuse as too long holds the order on its step until it fits (DAN-211, text 29).
  if (noteLength(notes) > MAX_NOTE) found.push("note");
  // Who is ordering: needed where the order cannot go without it (DAN-117, DAN-165).
  const detailProblems: Problem[] = detailProblemsOf(name, phone);
  // Where to email a confirmation (DAN-313): it may be left empty, and what is typed there must be an address.
  if (asksEmail && email.trim() && !emailLooksRight(email)) found.push("email");
  const foundFor = (pay: PayWith | null): Problem[] => [...found, ...(pay || free ? [] : (["method"] as const)), ...(optionalFor(pay) ? [] : detailProblems)];
  const problems = foundFor(payWith);
  // The page shown: the one the address names, unless the order still has something to do. An address that
  // names something else (the link that skips to the page's content) leaves the page where it is.
  const inAddress = stepNamed(named);
  // A card order on its way to the shop from here keeps the last step up too: the phone's Back does nothing then (DAN-211,
  // text 05). Not while Square has the customer's bank still asking, before there is an order: going back then charges nothing.
  const [squarePlacing, setSquarePlacing] = useState(false);
  const cardGoing = (sending || squarePlacing) && !shared && payWith === "card";
  // Switched to the other way (DAN-277), it is back at the first step until the customer has gone past it from there.
  const shown = kept || cardGoing ? "pay" : switched ? "order" : reachable(named ? (inAddress ?? lastStep) : null, problems);
  if (shown !== lastStep) setLastStep(shown);
  // "Send order" and "Pay" take no press in the first half second of their step (DAN-263).
  const fresh = useFreshStep(shown);
  // Which way the customer went, so the page arrives from that side (DAN-100): the next from the right, the one before from the left.
  const [travel, setTravel] = useState<{ step: Step | null; how: "arrive" | "step-forward" | "step-back" }>({ step: null, how: "arrive" });
  if (travel.step !== shown) setTravel({ step: shown, how: travel.step === null ? "arrive" : STEPS.indexOf(shown) < STEPS.indexOf(travel.step) ? "step-back" : "step-forward" });
  const arrival = travel.how;
  // A refusal is said where it is put right, worked out once, with the shop as it is after the refusal; the customer is taken to that page.
  if (refused && refused.at === null) setRefused({ ...refused, at: partForError(refused.code, parts, quoted), menu });
  const landOn = refused?.at ? stepOf(refused.at) : null;
  useEffect(() => {
    if (!landOn) return;
    goToStep(landOn);
    toProblem(form.current);
    // And for the same refusal again: found on the page (DAN-263), it replaces the one before with no wait between.
  }, [landOn, refused]);
  // The address says the page that is shown, so the browser's back and forward are never a page out.
  // Not once there is no order to step through: the one just sent has emptied the basket, and the page is leaving.
  const stepping = order.length > 0 && (taking || kept !== null);
  // A card order that waits for its payment, and is not a table's: it can be given up, to pay another way (DAN-211, text 05).
  const backable = canGiveUp(unpaid, stamp !== null);
  // Meanwhile, and while it is being sent, the phone's Back is not a step back (`watchBackFromPay`).
  const backHeld = backable || (cardGoing && !stamp);
  // Nor while it is given up: the address is then on its way to the ways to pay, ahead of the bill.
  const movingBack = backHeld || wayBack.busy;
  useEffect(() => {
    if (stepping && inAddress && named !== shown && !movingBack) replaceStep(shown);
  }, [stepping, inAddress, named, shown, movingBack]);
  const allTicked = unticked.length === 0;
  // A new page of the bill starts at its top, and its heading is where a keyboard or a screen reader is.
  useEffect(() => {
    const was = shownBefore.current;
    shownBefore.current = shown;
    if (was === null || was === shown) return;
    scroller.current?.scrollTo({ top: 0 });
    // Sent back because the way chosen has been stopped: the reason stands there too, under all the dishes.
    if ((toWay.current || lost || switched) && shown === "order") {
      toWay.current = false;
      const choice = form.current?.querySelector("[data-testid='checkout-way']");
      choice?.scrollIntoView({ block: "center" });
      if (billOpen) (choice?.querySelector<HTMLInputElement>("input:checked") ?? heading.current)?.focus({ preventScroll: true });
      return;
    }
    // Back from the last step, to pay another way: with every box ticked, the ways to pay are what is left to choose there.
    if (was === "pay" && shown === "check" && allTicked) form.current?.querySelector("[data-testid='checkout-method'] button")?.scrollIntoView({ block: "nearest" });
    if (billOpen) heading.current?.focus({ preventScroll: true });
  }, [shown, billOpen, scroller, lost, switched, allTicked]);
  // Gone past the first step where there is delivery alone: a delivery is what the customer expects. Kept as if chosen, so
  // that a shop that stops delivering then says so, and does not make it a collection by itself.
  const expected = !kept && choosing && chosenWay === null && way === "delivery" && shown !== "order";
  useEffect(() => {
    if (expected) setWay("delivery");
  }, [expected, setWay]);

  // From an order's own page, given up there (DAN-211, text 05): on to the ways to pay, once the bill is up and worked out.
  useEffect(() => {
    if (!waysAreAsked() || !billOpen || !isStepName(named) || (!known && !priceFailed)) return;
    waysShown();
    if (reachable("check", problems) === "check") goToStep("check");
  });
  // What is to pay: the bill, or once the order is placed what the shop made it.
  const due = unpaid ? unpaid.order.totalPence : sum;
  // The shop as it is now as the bill is opened, and on each step of it (DAN-277): closed, or with other ways to pay, it
  // says so before the last button. Nothing is asked on a timer.
  useEffect(() => {
    if (billOpen) readShopSoon();
  }, [billOpen, shown]);
  // The way to pay that was tapped has been switched off since, for the way the order is had: said where another is chosen.
  const [chosenFor, setChosenFor] = useState<Way | null>(null);
  const payGone = !kept && way !== null && chosenFor === way && chosenPay !== null && !payWays.includes(chosenPay);
  // The ticks go with the last of the bill (DAN-261).
  useEffect(() => {
    if (!emptyNow) hadLines.current = true;
    else if (hadLines.current) {
      hadLines.current = false;
      setTicked({});
    }
  }, [emptyNow, setTicked]);
  // Stripe's own ways to pay (DAN-242).
  const byStripe = takesStripe(shop) && payWays.includes("card") && !free;
  // Or Square's form, on the last step as Stripe's is.
  const bySquare = takesSquare(shop) && payWays.includes("card") && !free;
  const busy = sending || squarePaying || taken || goingThrough;
  // Given up by the shop with its answer lost on the way, the order then reads as run out of time, which it has not. It
  // is asked once more, and the shop's word that it has ended brings the dishes back to the ways to pay (DAN-211, text 05).
  const endedUnheard = backable && lapsed && wayBack.said !== null && !wayBack.busy;
  const askedAgain = useRef<string | null>(null);
  useEffect(() => {
    if (!endedUnheard || askedAgain.current === orderNow) return;
    askedAgain.current = orderNow;
    wayBack.go();
  }, [endedUnheard, orderNow, wayBack]);
  // Under 600px of screen, the reason and the way back, or the line about a changed table's bill, would make the fixed foot
  // more than a third of it: they go to the end of the bill's body, and are brought into sight there (DAN-211, text 05).
  const short = useMedia("(max-height: 599px)");
  useBackFromPay(backHeld, () => {
    // Nothing while the payment is going through.
    if (backable && !busy) wayBack.go();
  });
  // The order refused for what their own waiting one may hold (DAN-211, text 05).
  const waitingHolds = useWaitingHolds(!unpaid && [refused?.code, promoNote?.code, heldCode?.code, priceFailed].some(mayBeHeld));
  const heldBy = (code: string | null | undefined) =>
    waitingHolds && mayBeHeld(code) ? (
      <p className="pt-1.5 type-hint font-medium" data-testid="waiting-holds">
        {t("waitingMayUseIt")}
      </p>
    ) : null;
  // A dish gone itself is said by the note that names it, in place of the refusal's own line (DAN-261): the line about the
  // waiting order stands under that note instead, and goes with it.
  const heldByNote = billSeen && namedGone ? heldBy(refused?.code) : null;
  // A refusal the phone's own earlier order may have caused is not to leave with the bill, where the dish it names was
  // the only one. A phone that knows no such order has its bill go down as before. So does a bill with nothing left to say:
  // the note that named the dish closed, or what was short no longer asked for (DAN-261).
  const sayRefusal = !unpaid && refused !== null && mayBeHeld(refused.code) && (namedGone || (!saidWhich && stands(refused)));
  useEffect(() => onSaying(sayRefusal && latestOrder() !== null), [sayRefusal, onSaying]);
  const onCardForm = shown === "pay" && payWith === "card" && byStripe;
  if (onCardForm && !formOpened) setFormOpened(true);
  // Asked for once the customer has come to pay online, and not before (DAN-286): the page tells Stripe nothing of one who
  // pays another way. Stripe draws no form for less than 30p, the least it takes: under that the shop refuses the card, and says why.
  const stripe = useStripeForm({ shop, wanted: onCardForm && billOpen && order.length > 0 && figured && sum > 0, amountPence: unpaid || figured ? Math.max(due, 30) : 0 });
  // Somebody else at the table changed the bill while this guest was past its first step (DAN-211, texts 44 and 83), sent
  // back a step by it or not. Said by the button until they have looked at the order, or it is as it was. Their own changes
  // are none of these.
  const did = useOthersDid(shared?.token ?? null);
  const [tableChanged, setTableChanged] = useAnswer("tableChanged");
  const changesSeen = useRef(did.changes);
  const wasPast = useRef(false);
  const isUnpaid = unpaid !== null;
  useEffect(() => {
    const more = did.changes > changesSeen.current;
    changesSeen.current = did.changes;
    if (shown === "order") setTableChanged(null);
    else if (more && wasPast.current && !isUnpaid) setTableChanged((before) => before ?? did.before);
    wasPast.current = shown !== "order";
  }, [did, shown, isUnpaid, setTableChanged]);
  // Come back to from a bank's own page with the browser's back: the page is as it was left, and is not still paying.
  useEffect(() => {
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);

  // At a table, a cart that went to the shop with its answer lost: the order is found by itself once the line is back,
  // and the bill goes on with it as if the answer had come (DAN-257).
  useLostSend({
    table: now.table,
    idle: !busy && !unpaid,
    billOpen,
    onFound: (found) => openTables(found, now.table?.token),
  });

  // This phone's own order, sent and never heard back about, is asked about the same way, after a reload too (DAN-211,
  // text 76). With something else on the bill since, the customer says whether that goes too.
  useSentOrder({
    idle: !busy && !squarePaying && !wallet && !unpaid && !first,
    onFound: (there) => {
      // Nothing on the bill to be sent, or a table's bill in its place: there is nothing changed that could go too.
      const changed = taking && !shared && order.length > 0 && changedFrom(there);
      const then = whatNow(there, changed);
      if (then === "open") openFound(there);
      else if (then === "ask") {
        setFirst(there);
        setRefused(null);
      }
      // Over, and the bill changed since: there is nothing more to ask of it, and its key goes.
      else if (changed && isOver(there.order.status)) forgetSent();
    },
  });
  // The bill emptied while the question is up: there is nothing to send too, and the first order is asked about again, and opens.
  if (first && order.length === 0) setFirst(null);

  /** The bank's line, wherever this bill shows it (DAN-211, text 05). */
  const bankLine = (spacing: string) => (
    <div className={spacing} data-testid="cart-at-bank">
      <Notice tone="warn">{t("payAtBank")}</Notice>
    </div>
  );

  if (order.length === 0 && !missing) {
    return (
      <div className="px-clear-5 py-6 text-center" data-testid="bill-empty">
        {atBank ? bankLine("mb-4 text-left") : null}
        {/* The order was refused and nothing of it is left: an item that has just sold out, say. */}
        {billSeen ? <TableRefusedNote className="mb-4 text-left" /> : null}
        {billSeen ? <TakenOffNote className="mb-4 text-left" /> : null}
        {/* Not "press the button again" where there is no button: the page asks about the order by itself (DAN-211, text 76). */}
        {heldByNote ? <div className="-mt-2.5 mb-4 text-left">{heldByNote}</div> : null}
        {refused && !saidWhich && refused.code !== "no_answer" && stands(refused) ? (
          <div className="mb-4 text-left">
            <Notice tone="alert">{refusalWords(refused.code, refused.short, tableWords(placeRefusalKey(refused.code, refused.details), table !== null))}</Notice>
            {heldBy(refused.code)}
          </div>
        ) : null}
        <span aria-hidden className="mx-auto grid size-14 place-items-center rounded-full bg-accent-tint text-accent-ink">
          <PlusIcon className="size-6" />
        </span>
        <p className="mt-3 type-sub">{t("orderPanelEmpty")}</p>
        <p className="mt-1 type-hint text-ink-soft">{t("orderPanelEmptyHint")}</p>
      </div>
    );
  }

  /** What is missing, said under its own field: only what the customer pressed on without, and only while it is missing. */
  const told = (problem: Problem, key: CopyKey) => (flagged.includes(problem) && problems.includes(problem) ? t(key) : undefined);

  /** Why there is no delivery fee yet: what Uber or the shop said, or that it has still to be asked for. */
  const quoteSaid = stillSaid(quoteFailed, order, menu);
  const quoteProblem = quoteSaid ? refusalWords(quoteSaid.code, quoteSaid.short, errorKey(quoteSaid.code)) : told("quote", "needQuote");

  /** Asks Uber, through the shop, what a courier to this address costs. */
  async function getQuote() {
    const missing = [...found, ...detailProblems].filter((problem) => problem === "address" || problem === "postcode" || problem === "phone");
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
      const code = error instanceof ApiError ? error.code : "error";
      setQuoteFailed({ code, short: error instanceof ApiError ? readRefusal(code, error.details, menu.items) : null, menu });
      // A dish sold out or left the menu meanwhile: the menu as it is now (DAN-261), or moved to another number.
      if (STOCK_CODES.includes(code) || code === "menu_changed") void reloadShop();
    } finally {
      setQuoting(false);
    }
  }

  /** "Continue": on to the next step, once this one has what it asks for (DAN-218). */
  function advance(from: Step, next: Step) {
    const here = problems.filter((problem) => stepOfProblem(problem) === from);
    // A code typed and not applied is applied first, and the customer stays to read what it comes to (DAN-211, text 27).
    const typed = from === "order" && !promo && !locked && (ordering.promoCodes || promoNote) ? codeTyped(promoText) : "";
    const tries = typed !== "" && !isSaid(promoOff, typed, billNow);
    setFlagged(here);
    // Apply clears what was said of the last send, so what is still short is said after it.
    // Not twice over while the table's code is on its way to the shop.
    if (tries && changing === 0) applyPromo();
    setRefused(stillShort);
    // The dish may be back meanwhile: the menu as it is now, and the price asked again where the shop works one out (DAN-261).
    if (here.includes("short") || here.includes("unshown") || (priceFailed && [...STOCK_CODES, "menu_changed"].includes(priceFailed))) {
      void reloadShop();
      setAttempt((tried) => tried + 1);
    }
    if (here.length) return toProblem(form.current);
    if (tries) return showCode();
    if (from === "order") {
      // That the order is now for the other way has been read (DAN-277).
      if (switched && left) setWay(left);
      setStopped(null);
      setPromoNote(null);
      setSeenOff(offKey);
      // A code is checked for the phone number where it was given before (DAN-67).
      phoneGiven();
    }
    goToStep(next);
  }

  /** Collection or delivery is chosen, and what was said about it is put right. */
  function chooseWay(option: Way) {
    if (option !== "eat_in") setWay(option);
    setStopped(null);
    setFlagged((before) => before.filter((problem) => problem !== "way"));
    if (refused?.at === "way") setRefused(null);
  }

  /** "Change", beside how the order is had on the later steps: back to the choice. */
  function changeWay() {
    toWay.current = true;
    setFlagged([]);
    setRefused(null);
    backToFirst(over);
  }

  /** A way to pay is tapped: on to it, once what the customer confirms is ticked. */
  function choosePay(pay: PayWith) {
    setChosenFor(way);
    const here = foundFor(pay).filter((problem) => stepOfProblem(problem) === "check");
    setFlagged(here);
    setRefused(stillShort);
    if (here.length) return toProblem(form.current);
    if (tooSmallForCard(pay)) return;
    setPayWith(pay);
    sayPayFailed(null);
    setFillIn(false);
    goToStep("pay");
  }

  /** The phone number is given: a code counted by it is checked for it, and the total is right before the order is sent (DAN-67). */
  function phoneGiven() {
    if (needsPhone && !detailProblems.includes("phone")) setPromoPhone(phone.trim());
  }

  /** The last box is ticked: the ways to pay are next, so the first is brought up where the screen is too short to show it (DAN-218). */
  function showWaysToPay() {
    window.setTimeout(() => form.current?.querySelector("[data-testid='checkout-method'] button")?.scrollIntoView({ block: "nearest", behavior: prefersStill() ? "auto" : "smooth" }), 60);
  }

  /** "Add a note for the shop": its field opens in the button's place, ready to type in. */
  function openNote() {
    // Drawn before the tap is over, so that a phone brings its keyboard up.
    flushSync(() => setNoting(true));
    const field = form.current?.querySelector<HTMLTextAreaElement>("#notes");
    field?.focus({ preventScroll: true });
    // Once it has its height, all of it is over the bill's foot.
    window.setTimeout(() => field?.closest("[data-testid='note']")?.scrollIntoView({ block: "nearest", behavior: prefersStill() ? "auto" : "smooth" }), 480);
  }

  /** The code's place comes to the middle of the bill: the line of a code taken, or why it was not, shows there. */
  function showCode() {
    window.setTimeout(() => form.current?.querySelector("[data-testid='promo']")?.scrollIntoView({ block: "center", behavior: prefersStill() ? "auto" : "smooth" }), 60);
  }

  /** "Apply": the code typed, checked by the shop with the bill (DAN-67). One that cannot be a code is not sent. */
  function applyPromo() {
    setRefused(null);
    // Asked for with nothing typed: the button is not dead, it says what it needs (DAN-303).
    if (!promoText.trim()) {
      setPromoNote(null);
      setPromoMissing(true);
      form.current?.querySelector<HTMLElement>("#promo-code")?.focus();
      return;
    }
    const code = promoCodeOf(promoText);
    if (!code) {
      if (!extras) setPromo(null);
      setPromoNote({ code: "promo_unknown", details: {} });
      setPromoOff({ typed: codeTyped(promoText), reason: "promo_unknown", bill: billNow });
      return;
    }
    setPromoNote(null);
    setPromoOff(null);
    if (!extras) return setPromo(code);
    codeForTable(code);
  }

  /** "Remove": the bill without the code. */
  function removePromo() {
    setRefused(stillShort);
    if (extras) void changeForTable({ promoCode: "" }).catch(() => undefined);
    else setPromo(null);
    setPromoNote(null);
    setPromoOff(null);
    setPromoText("");
  }

  /** Whether something is missing for the order to go, paid this way: said under its own field, on the page that asks for it. */
  function isStuck(pay: PayWith | null): boolean {
    const missing = foundFor(pay);
    const stuck = firstProblemStep(missing);
    if (!stuck) return false;
    setFlagged(missing);
    if (stuck === shown) toProblem(form.current);
    else goToStep(stuck);
    return true;
  }

  /**
   * Takes the payment for an order placed from here, with what the customer gave Stripe's form (DAN-242). A bank that has
   * to ask them on its own page brings them back to the order's page. Not taken, they stay here and pay for the same order
   * again: it is never placed twice. Taken, the button keeps turning until the shop's word comes and the bill is stamped.
   */
  async function charge(placed: Placed, card: StripeForm, sheet?: StripeExpressCheckoutElementConfirmEvent) {
    onGoingThrough(true);
    try {
      await confirmed(placed, card, sheet);
    } finally {
      onGoingThrough(false);
    }
  }

  async function confirmed(placed: Placed, card: StripeForm, sheet?: StripeExpressCheckoutElementConfirmEvent) {
    const { error } = await card.stripe
      .confirmPayment({
        elements: sheet ? card.wallets : card.elements,
        clientSecret: placed.order.clientSecret ?? "",
        redirect: "if_required",
        confirmParams: { return_url: new URL(sitePath(`/order/${placed.token}`), window.location.origin).href },
      })
      .catch(() => ({ error: { type: "api_error", message: undefined } }));
    if (error) {
      // Not the bank's or the form's word: the answer may have been lost on the way, with the payment made. The shop knows.
      if (error.type !== "card_error" && error.type !== "validation_error") {
        const now = await loadOrder(placed.token).catch(() => null);
        if (now && now.status !== "awaiting_payment" && now.status !== "expired") return onPaidAfterAll(now);
      }
      sheet?.paymentFailed({ reason: "fail" });
      sayPayFailed(error.message ?? t("paymentFailed"), placed.token);
      setBusy(false);
      return;
    }
    // Asked, the cloud asks Stripe, rather than wait to be told.
    onTaken(placed.token);
  }

  /** Has Stripe check what its form holds, before anything is sent. What is wrong is said in the form itself, which is brought into sight. */
  async function checked(card: StripeForm, sheet?: StripeExpressCheckoutElementConfirmEvent): Promise<boolean> {
    const { error } = await (sheet ? card.wallets : card.elements).submit().catch(() => ({ error: { type: "api_error", message: undefined } }));
    if (!error) return true;
    sheet?.paymentFailed({ reason: "fail" });
    if (error.type !== "validation_error" || sheet) sayPayFailed(error.message ?? t("paymentFailed"));
    else {
      setFillIn(true);
      showCardForm(form.current);
    }
    setBusy(false);
    return false;
  }

  /** Pays again through Stripe for the order placed from here, after a payment that was not taken. */
  async function payAgain(placed: Placed, sheet?: StripeExpressCheckoutElementConfirmEvent) {
    if (!stripe.form) return;
    sayPayFailed(null);
    setFillIn(false);
    setBusy(true);
    if (await checked(stripe.form, sheet)) await charge(placed, stripe.form, sheet);
  }

  /** Whether the order can go as it is, paid this way. What is missing is said where it is asked for. */
  function mayGo(pay: PayWith | null): pay is PayWith {
    setRefused(null);
    sayPayFailed(null);
    setFillIn(false);
    if (reading || isStuck(pay) || !way || !pay || !figured || tooSmallForCard(pay)) return false;
    // At a table, the cart as this phone shows it (DAN-136), while nobody else is sending it.
    return !(shared && (!cart || locked || changing > 0));
  }

  /** The order as a press would send it now, paid this way. */
  function wantsFor(pay: PayWith): PlaceOrderInput {
    const bare = optionalFor(pay) && detailProblems.length > 0;
    return {
      // An order that may go without them (DAN-165): sent without, unless they were given whole on the way here
      // (for pay at the counter, before another way was chosen after all). The customer adds them on the order page.
      customerName: bare ? "" : name.trim(),
      phone: bare ? "" : phone.trim(),
      // For the confirmation alone, in this page's language (DAN-313).
      ...(asksEmail && email.trim() ? { email: email.trim(), locale } : {}),
      notes: notes.trim(),
      // The table's cart is the order: the cloud takes its lines as they are now (DAN-136).
      lines: shared ? [] : wanted,
      // At a table the code and the ticks are the cart's: both are left out (DAN-211, text 83).
      ...(billAddons.length > 0 && !extras ? { addons: billIds } : {}),
      payWith: pay,
      // The total the customer is looking at: the shop places nothing at another (DAN-277; at a table text 83). By card
      // away from a table it is asked before anything is charged, as before (`totalMoved`).
      ...(extras || pay !== "card" ? { expectedTotalPence: sum } : {}),
      // Every group asked was ticked, or the form would not have got here; the shop checks it again.
      allergensConfirmed: asked.some((group) => group.id === ALLERGENS_GROUP),
      // With each tick, what was listed under it: the shop takes it for that list and nothing more (DAN-211, text 81).
      ...(knowsConstraints() ? { confirmed: asked.map((group) => group.id), confirmedEntries: onScreen(asked, ticked) } : {}),
      // At a table, the phone's token says which (DAN-130); its name never goes.
      table: null,
      ...(way === "eat_in" && seat ? { tableToken: seat.token } : {}),
      fulfilment: way === "delivery" ? "delivery" : "collection",
      ...(way === "delivery" ? { address: address.trim(), postcode: postcode.trim() } : {}),
      ...(currentQuote ? { deliveryQuote: currentQuote.token } : {}),
      // The code the bill was worked out with: the shop checks it again (DAN-67).
      ...(applied && !extras ? { promoCode: applied.code } : {}),
    };
  }

  /** A table's order the shop already had, and a note on this phone's bill that is not on it: its page says so (DAN-211, text 76). */
  function sayMissed(there: NonNullable<Found>) {
    const missed = missedNote(notes, there.order.notes);
    if (missed) keepMissedNote(there.token, missed);
  }

  /** The table's order, found after its answer was lost: the bill goes on with it as if the answer had come (DAN-257). */
  function openTables(found: NonNullable<Found>, table: string | undefined) {
    sayMissed(found);
    notePlaced(found.token);
    onPlaced({ ...found, ...(table ? { table } : {}) });
    goToStep("pay");
  }

  /** The dishes the page itself took off the bill, and said so, leave it as the customer had it (DAN-211, text 76). */
  const cutOnly = (there: NonNullable<Found>) => onlyTakenOff(basket, there.order.lines, goneNow.map((item) => item.number));

  /** What is typed and chosen on the bill, to set beside an order the shop has. */
  const onBill = (): OnBill => ({
    notes,
    name,
    phone,
    address,
    postcode,
    way: chosenWay,
    payWith: chosenPay,
    promo: applied?.code ?? null,
    addons: billTicked ? billIds : null,
    offered: billAddons.filter((addon) => !addon.required).map((addon) => addon.id),
  });

  /**
   * Whether the bill has changed since that order was sent (DAN-211, text 76). The page that sent it compares what it would
   * send now, as the key would. After a load, or where the page itself took a dish off, what is typed and chosen is set
   * beside the order found: a note must not be dropped unsaid.
   */
  function changedFrom(there: NonNullable<Found>): boolean {
    const cut = cutOnly(there);
    const sendsNow = way && payWith ? wantsFor(payWith) : null;
    if (!cut && sentByThisPage()) return billChanged(sendsNow, basket);
    return (!cut && billChanged(sendsNow, basket)) || typedSince(onBill(), there.order);
  }

  /** The order the shop already has, gone on with as one just placed: the bill empties and its page opens (DAN-211, text 76). */
  function openFound(there: NonNullable<Found>) {
    // Said on its page where the bill has a note the order has not: the shop takes no more orders, or the customer chose to see it.
    sayMissed(there);
    sendAnswered();
    setFirst(null);
    setRefused(null);
    notePlaced(there.token);
    onPlaced(there);
    writeLocal({ basket: [] });
    clearTakenOff();
    goToStep("pay");
  }

  /**
   * "Send this one too": the changed bill as a new order, with a key of its own. The first stays, to be seen, until the
   * second is placed: the press may stop at an empty card, a field, or the shop's refusal.
   */
  function sendAsWell() {
    // From an earlier step, on to the last one, stopping where something is still to do.
    if (shown !== "pay") return goToStep("pay");
    alsoFor.current = unansweredKey();
    void send();
  }

  /**
   * Places the order with the shop. `inPage`: whether it is then paid for on this page, which stays up as it is. Null when
   * the shop refused it, which is said where it is put right.
   */
  async function placeWith(pay: PayWith, inPage: (order: PublicOrder) => boolean, sheet?: StripeExpressCheckoutElementConfirmEvent): Promise<Placed | null> {
    // "Send this one too" covers the one press that reaches here: stopped or refused, the next press asks again.
    const also = alsoFor.current;
    alsoFor.current = null;
    if (!way) return null;
    const wants = wantsFor(pay);
    // Where it stops before anything is sent, a wallet's sheet says it was not paid.
    const stop = () => sheet?.paymentFailed({ reason: "fail" });
    // With the key of this order, or of the table's cart as it is now: pressed again after its answer was lost, it opens
    // the order the shop already has, and makes no other (DAN-257).
    // Whether the table's cart went from here before with no answer: the shop may then answer with that order.
    const sentVersion = shared ? unansweredCart(shared.token) : null;
    const cartSentBefore = sentVersion !== null;
    // The bill has moved on since, and this phone has a note on it: the note would go with the new cart alone. So the first
    // one is asked about first, and nothing is sent until the shop has said (DAN-211, text 76).
    if (shared && cart && sentVersion !== null && sentVersion !== cart.version && notes.trim()) {
      try {
        const there = await askForCart(shared.token, sentVersion);
        sendAnswered();
        stop();
        setBusy(false);
        openTables(there, shared.token);
        return null;
      } catch (error) {
        if (notHeard(error)) {
          stop();
          sayNotSent(error instanceof ApiError ? error.code : "error");
          return null;
        }
        // It never arrived: the cart goes as it is now.
        cartRefused();
      }
    }
    const tableCart = shared && cart ? { version: cart.version, sendKey: cartKey(shared.token, cart.version) } : null;
    const sendKey = !tableCart && knowsSendKeys() ? orderKey(wants) : null;
    const once = tableCart ? { tableCart } : sendKey ? { sendKey } : {};
    // An order sent from here had no answer, and this is another: the shop is asked about that one first, and nothing is
    // sent until it has said (DAN-211, text 76). The same order again goes with the same key, as before (DAN-257).
    const before = unansweredKey();
    if (before && before !== sendKey && before !== also) {
      let there: Found;
      try {
        there = await sentOrder(before);
      } catch (error) {
        stop();
        sayNotSent(error instanceof ApiError ? error.code : "error");
        return null;
      }
      // Another key is a changed order, unless the page itself took a dish off and nothing else differs.
      const then = whatNow(there, !there || !cutOnly(there) || typedSince(onBill(), there.order));
      if (there && then !== "nothing") {
        stop();
        if (then === "open") openFound(there);
        else {
          setFirst(there);
          setRefused(null);
          setBusy(false);
        }
        return null;
      }
      forgetSent();
    }
    const notSent = sendKey ? keepSent(wants, basket) : null;
    try {
      const placed = await placeOrder({ ...wants, ...once });
      sendAnswered();
      setFirst(null);
      if (tableCart && cartSentBefore) sayMissed(placed);
      // To be paid here: this page stays up, as it is, before the basket under it is emptied.
      const here = inPage(placed.order);
      const next: Placed = { ...placed, ...(tableCart && shared ? { table: shared.token } : {}), ...(here ? { here: { basket, table: shared, way, payWays } } : {}) };
      if (here) flushSync(() => onPlaced(next));
      // The table's cart empties itself, on every phone; this phone's own basket stays for another day.
      if (!tableCart) {
        writeLocal({ basket: [] });
        clearTakenOff();
      } else forgetUnsent();
      // The order page shows the moment it goes through, once, to whoever placed it.
      notePlaced(placed.token);
      return next;
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "error";
      // A wallet's sheet is told at once: the menu and the table may be slow to read, and the sheet does not wait (DAN-261).
      sheet?.paymentFailed({ reason: "fail" });
      // Refused, there is no order of the table's cart to ask the shop about. Nor of this phone's own, unless it was sent
      // before with the same key and not heard of; one kept before it, for "Send this one too", is kept again. A cart sent
      // before is still asked about where the shop did not look at it.
      if (tableCart && !(cartSentBefore ? notHeard(error) : noAnswer(error))) cartRefused();
      if (sendKey !== before && !noAnswer(error)) notSent?.();
      // No answer for the changed bill: it may be there too, and is now the one asked about.
      if (noAnswer(error)) setFirst(null);
      // Another total than the one on the screen (DAN-277; DAN-211, text 83): read again, and the new total is said under
      // the bill. Nothing is placed until the customer presses again.
      if (code === "total_changed") {
        if (shared) {
          void reloadShop();
          void reloadTableCart(shared.token).catch(() => undefined);
          setAttempt((tried) => tried + 1);
          sayTotalChanged();
        } else {
          setAnswer(null);
          await reloadShop();
          setAttempt((tried) => tried + 1);
          setRefused(null);
          sayTotalChanged(null);
        }
        setBusy(false);
        return null;
      }
      // A code of the table's bill that this guest cannot use stays on it: said with the reason, and not as taken off.
      if (extras && codedInput && (code === "promo_used_by_you" || code === "promo_below_minimum")) {
        setCodeRefused({ key: JSON.stringify(codedInput), refusal: { code, details: error instanceof ApiError ? error.details : {} } });
        setBusy(false);
        return null;
      }
      // What the shop named (DAN-261): a dish gone itself comes off this phone's own order, and the note names it. A table's
      // cart lost it at the shop. The names are the menu's as it was, before it is read again.
      // The numbers are those of the dishes that were sent, which this phone may show under others by now (DAN-211, text 81).
      const named = [...order.map((line) => line.item), ...menu.items];
      const short = error instanceof ApiError ? readRefusal(code, error.details, named) : null;
      if (short && goneItself(short) && !shared) {
        const only = basket.every((entry) => sameDish(entry, short.item));
        const gone = { ...short.item, reason: code === "sold_out" ? ("sold_out" as const) : ("off_menu" as const), unsent: code === "sold_out" && only };
        writeLocal({ basket: without(readLocal().basket, [gone]) });
        sayTakenOff([gone]);
      }
      // All the table's order had was the dish just sold out: this phone, which sent it, is told that nothing went.
      if (short && code === "sold_out" && goneItself(short) && shared && basket.every((entry) => sameDish(entry, short.item))) markUnsent(short.item);
      // A dish sold out or left the menu after it loaded: the menu as it is now, before anything is said about it. So too
      // where its number is another dish's now: read again, the bill follows the dish, and the table's cart is read with it.
      if (STOCK_CODES.includes(code) || code === "menu_changed") await reloadShop();
      if (code === "bad_options" || code === "bad_addon") void reloadShop();
      // The shop has changed how it takes orders since the page read it (DAN-277): read again before the reason is said, so
      // that the ways to pay, the minimum and the open sign beside it are right.
      if (["not_taking_orders", "card_unavailable", "pay_in_person_off", "bank_transfer_off", "below_minimum", "card_minimum"].includes(code)) await reloadShop();
      // Room for no more, but another way is open (DAN-265): it may be one the owner has just switched on, so the shop is read
      // again before the customer goes back to choose.
      if (code === "busy" && error instanceof ApiError && error.details.otherWay === true) await reloadShop();
      if (code === "not_served") {
        // No longer served at this time of day (DAN-166): what the shop named comes off the order, and the note on the bill
        // says which and why. The table's cart lost them at the shop, which says so as it is read with the menu; this phone's own
        // loses them here.
        const gone = namedItems(refusedNumbers(error instanceof ApiError ? error.details : {}), named);
        if (!shared && gone.length > 0) {
          writeLocal({ basket: without(basket, gone) });
          sayTakenOff(gone);
        }
        void reloadShop();
      }
      // What the shop asks to be confirmed changed after the page loaded: have it as it is now before saying where to tick.
      if (["constraints_unconfirmed", "allergens_unconfirmed"].includes(code)) await reloadShop();
      // Stopped since the page loaded: it is asked for again, with what the shop offers now (DAN-211, text 28).
      if (code === "delivery_off" || code === "collection_off") {
        await reloadShop();
        const off = code === "delivery_off" ? "delivery" : "collection";
        setWay(off);
        setStopped(off);
      }
      if (code === "quote_expired") setQuote(null);
      // The table closed, or has a new key: the phone is no longer at it. Its bill is out: it takes nothing new.
      if (code === "table_closed" || code === "table_code_old") seatClosed();
      if (code === "table_paying" && seat) setSeat({ ...seat, status: "paying" });
      // The table's cart moved on, or someone else is sending it: show it as it is now.
      if (shared && ["cart_changed", "cart_sending", "cart_paying", "cart_sent", "cart_empty"].includes(code)) {
        const read = reloadTableCart(shared.token).catch(() => undefined);
        // A reading that came before the send may have taken all the order had off the cart, sold out (DAN-261). The bill has
        // gone down with it, so the sender is told that nothing went, and the menu is read again to mark the dish.
        void read.then(() => {
          const gone = code === "cart_changed" || code === "cart_empty" ? soldOutUnder(shared.token, basket) : null;
          if (!gone) return;
          markUnsent(gone);
          setRefused(null);
          void reloadShop();
        });
      }
      // The code needs the phone number, or the order needs the details: they are asked for before it is sent again
      // (DAN-165). Any other refusal of the code takes it off, and the bill is worked out again without it for the
      // customer to check before sending again (DAN-67).
      if (code === "promo_needs_phone" || code === "details_needed") setMustGiveDetails(true);
      else if (isPromoRefusal(code)) {
        if (extras && shared) void reloadTableCart(shared.token).catch(() => undefined);
        else setPromo(null);
        setPromoNote(null);
        if (wants.promoCode) setPromoOff({ typed: wants.promoCode, reason: code, bill: billNow });
      }
      sayNotSent(code, short, error instanceof ApiError ? error.details : undefined);
      return null;
    }
  }

  /** Said where it is put right, on the step the customer is taken to (DAN-76). No answer may mean it arrived (DAN-211, text 76). */
  function sayNotSent(code: string, short?: StockRefusal | null, details?: Record<string, unknown>) {
    // Said where it is put right, on the step the customer is taken to (DAN-76).
    setRefused({ code: code === "unreachable" ? "no_answer" : code, at: null, short, details });
    setBusy(false);
  }

  /** The shop's prices moved while the page was open. Nobody is charged a total they were not shown: they see it, and press Pay again. */
  function totalMoved(placed: Placed): boolean {
    if (placed.order.totalPence === sum) return false;
    sayTotalChanged(placed.token);
    setBusy(false);
    return true;
  }

  /** The order Square's form has the card for: the one placed from here before, or placed now. Null: none to charge. */
  async function orderForSquare(): Promise<string | null> {
    if (unpaid) return unpaid.token;
    setSquarePlacing(true);
    const next = await placeWith("card", (order) => Boolean(order.squarePayment));
    setSquarePlacing(false);
    if (!next) return null;
    if (!next.here) {
      // The shop has moved its cards from Square since the page loaded: the bill takes the order from here.
      onPlaced(next);
      return null;
    }
    return totalMoved(next) ? null : next.token;
  }

  /**
   * Sends the order. A demo shop's card order is paid with the wallet's stand-in first (`paid`), and the cloud has it paid
   * at once (DAN-105, DAN-110). One paid through Stripe is paid from the same press (DAN-242): Stripe checks its form, the
   * order is placed, and the payment is taken for it. So is one paid on Square, whose form asks for the order itself.
   * `sheet`: a wallet's, where its button sends the order.
   */
  async function send({ paid = false, sheet }: { paid?: boolean; sheet?: StripeExpressCheckoutElementConfirmEvent } = {}) {
    // Not to be sent as things are: a wallet's sheet, if one is up, says it was not paid.
    const stop = () => {
      alsoFor.current = null;
      sheet?.paymentFailed({ reason: "fail" });
    };
    // Being given up to be paid another way: not paid as well.
    if (wayBack.busy) return stop();
    if (bySquare && payWith === "card") {
      // Square's form asks for the order itself, or stops before it does.
      await square.current?.pay();
      alsoFor.current = null;
      return;
    }
    if (unpaid) return payAgain(unpaid, sheet);
    if (!mayGo(payWith)) {
      if (sheet && !figured) setAgreedMeanwhile(true);
      return stop();
    }
    // The customer agreed to the total that was there as the sheet opened. Another one by now, by a friend at the table or a
    // code that came off, is not charged: they see it, and press again (DAN-211, text 44).
    if (sheet && sheetTotal.current !== null && sheetTotal.current !== due) {
      sayTotalChanged();
      return stop();
    }
    const card = payWith === "card" && byStripe ? stripe.form : null;
    if (payWith === "card" && byStripe && !card) return stop();
    if (shop.demo && payWith === "card" && !paid && !free) {
      setWallet(true);
      return;
    }
    setBusy(true);
    if (card && !(await checked(card, sheet))) {
      // Stripe's form says what is wrong, and the sheet has been told.
      alsoFor.current = null;
      return;
    }
    const next = await placeWith(payWith, (order) => card !== null && Boolean(order.clientSecret), sheet);
    if (!next) return;
    if (!card || !next.here) {
      // The bill takes it from here: stamped, and sent up (DAN-101).
      stop();
      onPlaced(next);
      // A table's cart can empty itself, and put a phone's bill down, before this answer comes: up again, for its stamp.
      goToStep("pay");
    } else if (totalMoved(next)) stop();
    else await charge(next, card, sheet);
  }

  /** The button at the bottom, and Enter in a field: on to the next step, and on the last the order itself. Among the ways to pay it is their own buttons that go on. */
  function submit(event: React.FormEvent) {
    event.preventDefault();
    const agreed = pressTotal.current;
    pressTotal.current = null;
    // Nor is a press taken in the first half second of the last step (DAN-263): nothing is said or shown of it.
    if (busy || !fresh.takes()) return;
    // Another total by the release, by a friend at the table: the press was for the one before, so nothing is sent, whatever
    // the way to pay. They see the new one, and press again (DAN-211, text 44).
    if (shown === "pay" && agreed !== null && agreed !== due) {
      setRefused(null);
      setFillIn(false);
      return sayTotalChanged();
    }
    if (shown === "pay") void send();
    else if (shown === "order") advance("order", "check");
    else if (free) advance("check", "pay");
  }

  if (!taking && !kept) {
    // The shop frame says why (not taking orders, or a table link to switch); the bill only that it cannot be sent now, or that the table's bill is out.
    // The dishes kept on this phone stay under it, to read, and a long list scrolls inside the bill (DAN-211, text 70). A table's are kept by the shop.
    const reading = !table && order.length > 0;
    return (
      <div
        ref={reading ? scroller : undefined}
        className={`px-clear-5 py-6 ${reading ? "min-h-0 flex-1 overflow-y-auto overscroll-contain" : ""}`}
        inert={(reading && !billOpen) || undefined}
        data-testid="checkout-held"
        data-reason={offer.reason ?? ""}
      >
        <Notice tone="warn">{t(offer.reason === "table_paying" ? "tablePaying" : offer.reason === "closed" ? tableWords("notTakingOrders", table !== null) : "orderingClosed")}</Notice>
        {/* At a table a member of staff takes the order (DAN-274). */}
        {offer.reason === "closed" && table === null && shop.phone ? (
          <div className="mt-3">
            <CallShop phone={shop.phone} />
          </div>
        ) : null}
        {/* What has sold out or left the menu since is off the list, and named (DAN-261). */}
        {reading && billSeen ? <TakenOffNote withDishes className="mt-3" /> : null}
        {reading ? <KeptBill lines={order} addons={menu.addons} differs={order.length < basket.length || promo !== null} /> : null}
        {atBank ? bankLine("pt-3") : null}
      </div>
    );
  }
  // Each way to pay as the customer reads it.
  const payText = (pay: PayWith): { icon: ChoiceIcon; title: string; hint: string } =>
    pay === "card"
      ? byStripe
        ? { icon: "card", title: t("payOnline"), hint: t("payOnlineHint") }
        : { icon: "card", title: t("payCard"), hint: shop.demo ? t("demoCardNote") : t("payCardHint") }
      : pay === "bank_transfer"
        ? { icon: "bank", title: t("payBank"), hint: t("payBankHint") }
        : {
            icon: "collect",
            title: way === "delivery" ? t("payCashOnDelivery") : way === "eat_in" ? t("payAtCounter") : t("payAtShop"),
            hint: way === "delivery" ? t("payCashOnDeliveryHint") : way === "eat_in" ? t(paidBeforeStart(ordering, way) ? "payAtCounterHint" : "payAtCounterEndHint") : t("payAtShopHint"),
          };
  const place = placeOf(shown);
  const paying = shown === "pay";
  // Under the card form the way back says it. That is not drawn while the payment is being taken, and the bill says it then.
  const underForm = paying && Boolean(unpaid?.table) && !busy && !stamp;
  const atBankHere = !stamp && !underForm && (unpaid ? Boolean(unpaid.table) && atBank : atBank || (youPaying && goingBack === "bank"));
  // Once it is placed, Back gives the order up, to the ways to pay; once its time ran out, its own way back stands below.
  // Not while it is being given up: the shop's word that it has ended can come before the answer. Nor once a give-up was
  // tried: then it was the customer who ended it, or is about to, and not the clock (see `endedUnheard`).
  const lapsedHere = unpaid !== null && lapsed && !stamp && !wayBack.busy && wayBack.said === null;
  // Over, however that is said: nothing more is paid for it.
  const timeRanOut = unpaid !== null && lapsed && !stamp;
  const before = !unpaid ? stepBefore(shown) : backable && !lapsedHere ? "check" : null;
  // The order is placed and only its payment is left: what it was sent with is not to be changed.
  const settled = unpaid !== null;
  const asPlaced = settled ? "pointer-events-none opacity-55 transition-opacity duration-300" : "transition-opacity duration-300";
  // The step's heading: what it is about. On the last it is the way to pay. The order's is the bill's own name, and what is confirmed has headings of its own, so those are read out and not shown.
  const chosen = payWith && !free ? payText(payWith) : null;
  const title = shown === "order" ? t("yourOrder") : shown === "check" ? t("beforeYouPay") : (chosen?.title ?? t("freeOrder"));
  // The whole bill is known: not while a delivery's price has still to be asked for, nor while a held cart has a dish that
  // cannot be drawn (DAN-261). The page that sent the order says the order's own total.
  const whole = (Boolean(unpaid) || !partial) && figured && (!quoted || currentQuote !== null);
  /**
   * Less than a card can be charged (DAN-263): said on step 1, as the shop's own refusal of it is, before anything is sent,
   * so that no try counts against the orders the shop takes. Not while a delivery's price has still to be asked for.
   */
  function tooSmallForCard(pay: PayWith): boolean {
    if (!whole || !underCardMinimum(pay, sum, free)) return false;
    setRefused({ code: "card_minimum", at: null });
    return true;
  }
  // The words about 30p are put away once the bill has become another sum, of 30p or more (DAN-263). Not merely while it is
  // that much: the shop refuses a card too, where its price has fallen and this page still shows the old one.
  if (refused?.code === "card_minimum" && whole) {
    if (refused.sum === undefined) setRefused({ ...refused, sum });
    else if (refused.sum !== sum && !underCardMinimum("card", sum, free)) setRefused(null);
  }
  // What holds the button: a price not worked out yet, or another guest sending the table's order, on the first step only where
  // a dish of it cannot be drawn, so that no list of allergens leaves it out (DAN-261). What is missing is said when it is pressed.
  // Why a payment did not go through is said with the way it was tried, and not beside the others.
  const otherTotal = agreedMeanwhile || (failedNow !== null && failedNow.why === null);
  // What the last button says: that it places the order, what that comes to and how it is paid (DAN-286). The sentence about
  // the total names the button by the words it begins with.
  const lastButton = orderButton({ payWith, way, free, payFirst: way === null || paidBeforeStart(ordering, way) });
  const totalNow = (lastButton === "payNowSum" ? t("payTotalChanged") : t("sendTotalChanged").replace("{button}", t("send"))).replace("{amount}", formatPence(due));
  const dueNow = unpaid || whole ? formatPence(due) : null;
  // The order as the last step lists it, above what places it. Its figures wait while the shop works them out, and a courier's until it is asked.
  const listed: SummaryRow[] = unpaid
    ? billRows(unpaid.order, locale, t)
    : [
        ...billRows({ ...(priced ?? { lines: order.map(asPriced) }), deliveryFeePence: fee }, locale, t).map((row) => (figured ? row : { ...row, amount: null })),
        ...(figured && !whole ? [{ label: t("deliveryFee"), notes: [], amount: null }] : []),
      ];
  const notPaid = !otherTotal ? (failedNow?.why ?? null) : unpaid || figured ? totalNow : null;
  // Why it could not be given up, where that was tried, in place of why the payment did not go through.
  const notice = wayBack.said ? t(wayBack.said) : notPaid;
  const failedHere = paying && notice !== null && !lapsedHere;
  // Under why the payment did not go through, under a total that changed, and under why it could not be given up.
  const anotherWay = backable && (wayBack.said !== null || failedNow !== null);
  // Somebody else at the table changed the bill meanwhile: said with the new total, and with the way to the dishes (DAN-211, text 44).
  const changedSaid = (
    <div data-testid="table-changed">
      <Notice tone="warn">{t("tableChanged").replace("{amount}", formatPence(due))}</Notice>
      <LinkButton
        className="mt-1"
        disabled={busy}
        onClick={() => {
          setFlagged([]);
          setRefused(null);
          backToFirst(over);
        }}
        data-testid="see-the-order"
      >
        {t("seeTheOrder")}
      </LinkButton>
    </div>
  );
  const whyNot = (
    <>
      <div data-testid="pay-failed">
        <Notice tone="alert">{notice}</Notice>
      </div>
      {anotherWay ? (
        <LinkButton className="mt-1" disabled={busy || wayBack.busy} onClick={wayBack.go} data-testid="pay-another-way">
          {t("payAnotherWay")}
        </LinkButton>
      ) : null}
    </>
  );
  const fillInHere = fillIn && onCardForm && !lapsedHere;
  const changedHere = shown !== "order" && !unpaid && figured && cart !== null && tableChanged !== null && tableChanged !== cartSays(cart);
  const waitsForCard = (byStripe || bySquare) && payWith === "card" && !cardReady;
  const held = unpaid ? !cardReady || timeRanOut || wayBack.busy : reading || (shown === "order" ? (!known && !priceFailed) || (locked && partial) : !figured || locked || (paying && (!payWith || waitsForCard)));
  /** What the shop said when it refused the order, beside what puts it right. */
  // The shop refused a tick for what the order has come to carry, and the menu read again has taken that tick off: said under
  // the box itself, to read and tick again, and not a second time above it (DAN-211, text 81).
  const saidByTick = ["allergens_unconfirmed", "constraints_unconfirmed"].includes(refused?.code ?? "") && asked.some((group) => unticked.includes(group.id) && ticked[group.id] !== undefined);
  const refusedAt = (part: Part, spacing = "pt-3") => {
    const here = refused !== null && refused.at === part && !saidWhich && !saidByTick && stands(refused);
    return (
      <Collapse open={here}>
        {here ? (
          <div className={spacing} data-testid="checkout-refused" data-code={refused.code} data-at={part}>
            <Notice tone="alert">{refusalWords(refused.code, refused.short, tableWords(orderRefusalKey(refused.code, payWays, refused.details), table !== null))}</Notice>
            {heldBy(refused.code)}
            {refused.code === "not_taking_orders" && table === null && shop.phone ? (
              <div className="mt-2">
                <CallShop phone={shop.phone} />
              </div>
            ) : null}
          </div>
        ) : null}
      </Collapse>
    );
  };
  // Said of each set on the order that the menu marks (DAN-261), in the words a refusal of it would have. Not twice, where
  // a refusal at the send or of the price is saying it already, nor while a send is out: its refusal is about to.
  const saidOf = (number: number) =>
    (refused?.at === "items" && refused.short?.item.number === number && stands(refused)) || (priceFailed !== null && answer?.refusal?.item.number === number);
  const setShort = shortSets
    .filter((item) => !sending && !saidOf(item.number))
    .flatMap((item) => {
      const refusal = readRefusal(item.short!.reason === "sold_out" ? "sold_out" : "bad_item", { item: item.number, short: item.short!.number, left: 0 }, menu.items);
      return refusal ? [{ number: item.number, words: refusalText(refusal, t, locale) }] : [];
    });
  // How far the shop delivers, in its own words (DAN-211, text 33): by the delivery choice, under the items where there
  // is no choice, and above the address.
  const area = deliveryAreaLine(ordering, t, locale);
  // How the order is had, on the steps after the one that asks (DAN-211, text 28), and the way back to change it until it is placed.
  const wayWords = t(way === "delivery" ? "chosenDelivery" : "chosenCollection");
  const wayLine =
    (asksWay || settledWay) && way && (shown !== "order" || settledWay) ? (
      <div className="mt-2 flex min-h-control items-center gap-2.5" data-testid="chosen-way" data-way={way}>
        <ChoiceGlyph icon={way === "delivery" ? "delivery" : "collect"} />
        <span className="min-w-0 flex-1 font-medium">{wayWords}</span>
        {settled || settledWay ? null : (
          <LinkButton className="shrink-0" disabled={busy} aria-label={labelled(t("changeWay"), wayWords, locale)} onClick={changeWay} data-testid="change-way">
            {t("changeWay")}
          </LinkButton>
        )}
      </div>
    ) : null;
  // What is said of a code: that this phone's bill cannot have the table's, or what was said of one typed here, or that
  // the shop took the table's off.
  const tableOff = extras?.promoOff && offKey !== seenOff && !(refused && isPromoRefusal(refused.code)) ? extras.promoOff : null;
  const note = heldCode ? { ...heldCode, away: true, gone: false } : (promoNote ?? (tableOff ? { code: tableOff.reason, details: {}, away: false, gone: true } : null));
  // Said on whichever step the customer is, and then not under the code's field too.
  const promoGone = Boolean(note?.gone);
  // Under the code's field: why the shop refused it, or that there is none yet.
  // Where the whole price could not be had, that is said once, by the line under the total (DAN-211, text 27).
  const promoSays = note && !promoGone && !(note.code === UNCHECKED && priceFailed) ? promoRefusalText(note, t, locale, way) : promoMissing && !promo ? t("needPromo") : null;
  // Its field is open once it is asked for, and while there is a note in it.
  const noteOpen = noting || notes !== "";
  const phoneField = <Field {...doneField} id="phone" label={t("phone")} value={phone} onChange={(e) => setPhone(e.target.value)} onBlur={phoneGiven} type="tel" autoComplete="tel" inputMode="tel" maxLength={25} hint={t("phoneHint")} error={told("phone", "needPhone")} />;
  return (
    // Three steps, each the whole bill (DAN-101, DAN-218). The gaps between a step's parts are each part's own, so a part that opens (the details, an error) brings its gap with it.
    <form ref={form} onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-clear-5 pb-4" inert={!billOpen || undefined}>
        {/* The way back and where the customer is, said once (DAN-114). These stay while the page under them changes: the way back fades in, and the step's number rolls. With nothing to go back to, the step is said at the left; it moves over for the way back. */}
        <div className="relative flex min-h-14 items-center pt-3">
          <LinkButton
            className={`absolute bottom-0 left-0 transition-opacity duration-200 ${before ? "delay-75" : "pointer-events-none opacity-0"}`}
            // Not while it is hidden: a button that waits is drawn faint, and this one is not to be seen at all.
            disabled={(busy || wayBack.busy) && before !== null}
            tabIndex={before ? undefined : -1}
            aria-hidden={!before || undefined}
            onClick={() => (!before ? undefined : unpaid ? wayBack.go() : backToStep(before, before === STEPS[0], over))}
            data-testid={before ? "checkout-back" : undefined}
          >
            <ArrowIcon back />
            {t("back")}
          </LinkButton>
          <span aria-hidden className={`transition-[flex-grow] duration-300 ease-(--ease-travel) ${shown === "order" ? "grow-0" : "grow"}`} />
          <p id="checkout-progress" className="type-label text-ink-soft" data-testid="checkout-progress">
            <Roll>{t("stepOf").replace("{n}", String(place.number)).replace("{count}", String(place.of))}</Roll>
          </p>
        </div>

        {/* What came off the order because it is no longer served at this time of day (DAN-166), on whichever page the customer is. */}
        {billSeen ? <TableRefusedNote className="mt-3" /> : null}
        {billSeen ? <TakenOffNote withDishes className="mt-3" /> : null}
        {heldByNote}

        {/* Keyed by the page, so each one arrives from the side it is on, as the one before hands over to it. While the order is being sent, what it was sent with is not to be changed. */}
        <StepPage key={shown} how={arrival} still={busy || wayBack.busy || stamp !== null} data-testid="checkout-step" data-step={shown} data-pay={paying && !free && payWith ? payWith : undefined}>
          <h2 ref={heading} tabIndex={-1} aria-describedby="checkout-progress" className={`${paying ? "mt-4 type-section" : "sr-only"} outline-none`}>
            {title}
          </h2>
          {/* Another guest is sending the table's cart (DAN-136), or paying for it (DAN-145): it waits for them. */}
          <Collapse open={Boolean(othersSending)}>
            {othersSending ? (
              <div className="pt-3" data-testid="cart-sending" data-paying={cart?.paying || undefined}>
                <Notice tone="warn">{t(cart?.paying ? "cartPayingBy" : "cartSendingBy").replace("{name}", guestLabel(othersSending, t("guestN")))}</Notice>
              </div>
            ) : null}
          </Collapse>
          {/* This guest's payment for it waits, on the order's own page: carry on there, or give it up to change the order (DAN-145, DAN-211, text 26). */}
          <Collapse open={youPaying}>
            {youPaying && shared ? (
              <div className="pt-3" data-testid="cart-you-paying">
                <Notice tone={paidThrough ? "ok" : "warn"}>{t(paidThrough ? "errAlreadyPaid" : goingBack === "failed" ? "payNotStopped" : "payStillWaiting")}</Notice>
                {paidThrough ? null : (
                  <div className="mt-2 flex flex-col gap-2">
                    {waiting ? (
                      <Link href={sitePath(`/order/${waiting}`)} prefetch={false} transitionTypes={FORWARD} className={buttonClass("accent", "w-full")} data-testid="cart-carry-on">
                        {t("payCarryOn")}
                      </Link>
                    ) : null}
                    <Button type="button" variant="line" className="w-full" busy={goingBack === "busy"} working={t("backToBillWorking")} onClick={() => void giveUp(shared.token)} data-testid="cart-back-to-bill">
                      {t("changeOrder")}
                    </Button>
                  </div>
                )}
              </div>
            ) : null}
          </Collapse>
          {/* The bank is still working on a payment for this table (DAN-211, text 05). */}
          <Collapse open={atBankHere}>{atBankHere ? bankLine("pt-3") : null}</Collapse>

          {shown === "order" ? null : wayLine}
          {shown === "order" ? (
            <>
              {refusedAt("items")}
              <Collapse open={setShort.length > 0}>
                {setShort.length > 0 ? (
                  <div className="space-y-2 pt-3" data-testid="set-short">
                    {setShort.map((set) => (
                      <Notice key={set.number} tone="alert">
                        {set.words}
                      </Notice>
                    ))}
                  </div>
                ) : null}
              </Collapse>
              <Collapse open={saidUnshown}>
                {saidUnshown ? (
                  <div className="pt-3" data-testid="unshown">
                    <Notice tone="alert">{t("unshownDish")}</Notice>
                  </div>
                ) : null}
              </Collapse>
              {shared ? <TableGuestName token={shared.token} you={you} /> : null}
              {/* The dish it was said of is off the bill: somebody took it off first. */}
              {goneProblem ? (
                <p className="pt-2 type-hint font-medium text-bad-ink" role="alert" data-testid="line-not-changed">
                  {t(lineProblemCopy(goneProblem))}
                </p>
              ) : null}
              <ul data-testid="checkout-lines">
                {rows.map(({ key, item: line, leaving }) => {
                  const { item, qty, entry } = line;
                  // The shop's line, where it has priced the order: the add-ons on the item are its to say.
                  const shops = leaving ? undefined : priced?.lines[order.indexOf(line)];
                  const onDish = shops?.addons ?? [];
                  const thumb = photoUrl(item.photo, "thumb");
                  // One to take from, for what the shop refused the order for, or a set it says cannot be made (DAN-261).
                  const short = !leaving && !locked && Boolean(item.short || (refused?.short && stands(refused) && usesShort(refused.short, line)));
                  // A dish of the table's cart that this phone's menu calls sold out: listed, and said as on the menu (DAN-261).
                  const off = !leaving && !locked && shared !== null && !kept && item.soldOut;
                  return (
                    // A line printed on: it feeds out (DAN-101). Going, it fades as its space closes, and is not to be used.
                    <li key={key} className={leaving ? "line-leaving" : "print-in"} data-testid={leaving ? undefined : "checkout-line"} inert={leaving} aria-hidden={leaving || undefined}>
                      <Collapse open={!leaving}>
                        <div className={`flex gap-3 py-2.5 ${short ? "-mx-2 rounded-tile bg-warn-soft px-2" : ""}`} data-short={short || undefined}>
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
                                {off ? (
                                  <span className="mt-1 inline-block rounded-small bg-ink px-3 py-1 type-tag text-paper" data-testid="line-sold-out">
                                    {t("soldOut")}
                                  </span>
                                ) : null}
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
                                <QtyButton label={labelled(t("remove"), String(item.number), locale)} className="size-10" disabled={locked} onClick={() => change(entry, -1)}>
                                  <MinusIcon className="size-4" />
                                </QtyButton>
                                <span className="w-7 text-center font-display">
                                  <Figure value={String(qty)} live testId="line-qty" />
                                </span>
                                {/* A dish sold out, or a set that cannot be made, is to be taken off, not added to (DAN-261). */}
                                <QtyButton label={labelled(t("add"), String(item.number), locale)} tone="accent" className="size-10" disabled={locked || offSale(item) || qty >= MAX_QTY} onClick={() => change(entry, 1)}>
                                  <PlusIcon className="size-4" />
                                </QtyButton>
                              </span>
                            </div>
                            {/* A + or - that did not take says so under its own dish (DAN-211, text 60). */}
                            {shared && !leaving && entry.id && lineProblems[entry.id] ? (
                              <p className="mt-1 type-hint font-medium text-bad-ink" role="alert" data-testid="line-not-changed">
                                {t(lineProblemCopy(lineProblems[entry.id]))}
                              </p>
                            ) : null}
                            {/* Why the + stops there (DAN-211, text 29). */}
                            {qty >= MAX_QTY ? (
                              <p className="mt-1.5 type-hint text-ink-soft" data-testid="line-limit">
                                {t("lineFull")}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </Collapse>
                    </li>
                  );
                })}
              </ul>
              {/* The shop takes 30 lines (DAN-211, text 29): said before a dish that needs another is tried. */}
              {basket.length >= MAX_LINES && !locked ? (
                <Notice className="mt-2" data-testid="basket-full">
                  {t(shared ? "errCartFull" : "errBasketFull")}
                </Notice>
              ) : null}
              {billAddons.length > 0 ? (
                <fieldset className="mt-1" data-testid="checkout-addons">
                  <legend className="sr-only">{t("billAddOns")}</legend>
                  {billAddons.map((addon) => {
                    const applied = priced?.addons.find((entry) => entry.id === addon.id);
                    const ticked = addon.required || billIds.includes(addon.id);
                    // At a table, who ticked it or took it off (DAN-211, text 83). One as the shop set it says nothing.
                    const set = addon.required ? undefined : extras?.set.find((entry) => entry.id === addon.id);
                    const mine = sameGuest(set?.by, you);
                    return (
                      <label key={addon.id} className={`flex min-h-control items-center gap-3 py-1.5 ${addon.required ? "" : "cursor-pointer"}`}>
                        {/* A required add-on is a line of the bill, not a choice. */}
                        {addon.required ? null : (
                          <input
                            type="checkbox"
                            checked={ticked}
                            disabled={extras !== null && locked}
                            onChange={() => {
                              const next = ticked ? billIds.filter((id) => id !== addon.id) : [...billIds, addon.id];
                              if (extras) void changeForTable({ addons: next }).catch(() => undefined);
                              else setBillTicked(next);
                            }}
                            data-testid={`bill-addon-${addon.id}`}
                          />
                        )}
                        <span className="min-w-0 flex-1">
                          {primaryName(addon.nameEn, addon.nameZh, locale)}
                          <span className="ml-2 font-zh type-hint text-ink-soft">{secondaryName(addon.nameEn, addon.nameZh, locale)}</span>
                          <span className="ml-2 type-hint text-ink-soft">{amountLabel(addon)}</span>
                          {set ? (
                            <span className="mt-0.5 block type-label text-accent-ink" data-testid={`bill-addon-by-${addon.id}`}>
                              {set.ticked ? (mine ? t("addedByYou") : t("addedBy").replace("{name}", guestLabel(set.by, t("guestN")))) : mine ? t("takenOffByYou") : t("takenOffBy").replace("{name}", guestLabel(set.by, t("guestN")))}
                            </span>
                          ) : null}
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
                      {tableCode ? (
                        <span className="mt-0.5 block type-label text-accent-ink" data-testid="checkout-promo-by">
                          {sameGuest(tableCode.by, you) ? t("addedByYou") : t("addedBy").replace("{name}", guestLabel(tableCode.by, t("guestN")))}
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 font-display tabular-nums">
                      <Figure value={signedPence(applied.amountPence)} align="end" testId="checkout-promo-amount" />
                    </span>
                  </div>
                ) : null}
              </Collapse>
              {ordering.promoCodes || promo || note ? (
                <div className="mt-4" data-testid="promo">
                  {promo ? (
                    <>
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
                    {/* The table's code, which this guest's bill cannot have now (DAN-211, text 83). */}
                    {heldCode ? (
                      <p id="promo-code-error" className="pt-1.5 type-hint font-medium text-bad-ink" role="alert" data-testid="promo-held" data-code={heldCode.code}>
                        {promoRefusalText(heldCode, t, locale, way)}
                      </p>
                    ) : null}
                    </>
                  ) : (
                    <>
                      <Label htmlFor="promo-code">{t("promoCode")}</Label>
                      <div className="mt-1.5 flex items-stretch gap-2">
                        <input
                          id="promo-code"
                          className="field min-w-0 flex-1 text-lg uppercase"
                          value={promoText}
                          onChange={(event) => {
                            setPromoText(event.target.value);
                            setPromoMissing(false);
                          }}
                          // Enter applies the code; it does not confirm the bill.
                          onKeyDown={(event) => {
                            if (event.key !== "Enter") return;
                            event.preventDefault();
                            applyPromo();
                          }}
                          autoComplete="off"
                          autoCapitalize="characters"
                          spellCheck={false}
                          maxLength={30}
                          aria-invalid={promoSays ? true : undefined}
                          aria-describedby={promoSays ? "promo-code-error" : undefined}
                          disabled={locked}
                          data-testid="promo-input"
                        />
                        <Button type="button" variant="line" disabled={locked} onClick={applyPromo} data-testid="promo-apply">
                          {t("promoApply")}
                        </Button>
                      </div>
                      <Collapse open={Boolean(promoSays)}>
                        {promoSays ? (
                          <p id="promo-code-error" className="pt-1.5 type-hint font-medium text-bad-ink" role="alert" data-testid="promo-error" data-code={note?.code}>
                            {promoSays}
                          </p>
                        ) : null}
                        {/* Said once: where it is by the button too, it is said there. */}
                        {note && !promoGone && !(note.away && shown !== "order") ? heldBy(note.code) : null}
                      </Collapse>
                    </>
                  )}
                </div>
              ) : null}
              {/* How to get it, where there is a choice. */}
              {parts.includes("way") ? (
                <div className="mt-6" data-testid="checkout-way">
                  <h3 className="type-sub">{t("howToGet")}</h3>
                  {/* The one chosen has been stopped since: why it is asked again, however that was found. */}
                  {lost || (switched && (refused?.code === "delivery_off" || refused?.code === "collection_off")) ? null : refusedAt("way")}
                  <Collapse open={lost !== null || switched !== null}>
                    {lost || switched ? (
                      <div className="pt-3" data-testid="way-stopped">
                        <Notice tone="alert">
                          {switched ? t(switched === "delivery" ? "nowCollection" : "nowDelivery") : t(lost === "delivery" ? "errDeliveryOff" : "errCollectionOff")}
                        </Notice>
                      </div>
                    ) : null}
                  </Collapse>
                  <Collapse open={Boolean(told("way", "chooseWay"))}>
                    {told("way", "chooseWay") ? (
                      <div className="pt-3" data-testid="choose-way">
                        <Notice tone="alert" id="choose-way">{t("chooseWay")}</Notice>
                      </div>
                    ) : null}
                  </Collapse>
                  <fieldset role="radiogroup" className="mt-3 grid choice-track gap-1" aria-invalid={told("way", "chooseWay") ? true : undefined} aria-describedby={told("way", "chooseWay") ? "choose-way" : undefined}>
                    <legend className="sr-only">{t("howToGet")}</legend>
                    {offer.ways.map((option) => (
                      <Choice
                        key={option}
                        name="way"
                        testId={`way-${option}`}
                        checked={way === option}
                        onChange={() => chooseWay(option)}
                        icon={option === "delivery" ? "delivery" : "collect"}
                        title={t(option === "delivery" ? "wayDelivery" : "wayCollection")}
                        hint={option !== "delivery" ? t("wayCollectionHint") : deliveryHint(ordering, t, formatPence, locale)}
                        more={option === "delivery" ? area : null}
                      />
                    ))}
                  </fieldset>
                </div>
              ) : null}
              {/* The choice has gone, as the shop is left with one way: which it is stands in its place. */}
              {settledWay ? (
                <div className="mt-6">
                  <h3 className="type-sub">{t("howToGet")}</h3>
                  {wayLine}
                </div>
              ) : null}
              {way === "delivery" && !parts.includes("way") && area ? (
                <p className="pt-3 type-hint text-ink-soft wrap-anywhere" data-testid="delivery-area">
                  {area}
                </p>
              ) : null}
              {/* The delivery fee, a line of the bill. The total is at the bill's foot (DAN-114), and on the last step under all it is made of (DAN-286). */}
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
              <Collapse open={belowMinimum}>
                {belowMinimum ? (
                  <div className="pt-3" data-testid="below-minimum">
                    {/* How much more, held against the food before any code (DAN-211, text 29). */}
                    <Notice tone="alert">{fill(t("deliveryShort"), { short: formatPence(minimum - foodBefore), minimum: formatPence(minimum) })}</Notice>
                  </div>
                ) : null}
              </Collapse>
              <Collapse open={!figured && !priceFailed}>{figured || priceFailed ? null : <Hint className="pt-3">{t("priceWorking")}</Hint>}</Collapse>
              <Collapse open={Boolean(priceFailed)}>
                {priceFailed ? (
                  <div className="space-y-2 pt-3" data-testid="price-failed">
                    <Notice tone="alert">
                      {[...STOCK_CODES, "menu_changed", "bad_options", "bad_addon"].includes(priceFailed)
                        ? refusalWords(priceFailed, answer?.refusal, errorKey(priceFailed))
                        : t(priceFailed === "rate_limited" ? "priceLimited" : "priceFailed")}
                    </Notice>
                    {heldBy(priceFailed)}
                    <Button
                      type="button"
                      variant="line"
                      onClick={() => {
                        // What was short may be back: the menu is asked for again with the price (DAN-261).
                        if (STOCK_CODES.includes(priceFailed)) void reloadShop();
                        setAttempt((n) => n + 1);
                      }}
                    >
                      {t("retry")}
                    </Button>
                  </div>
                ) : null}
              </Collapse>
              <Collapse open={tooLarge}>
                {tooLarge ? (
                  <div className="pt-3">
                    <Notice tone="alert">{t("errTooLarge")}</Notice>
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
            </>
          ) : shown === "check" ? (
            <>
              {/* What the customer confirms, before paying (DAN-69, DAN-218). A group that starts to apply, as a dish that carries it is added, opens its own space. */}
              {refusedAt("checks", "pt-6")}
              {constraintGroups.map((group) => {
                const asks = asked.includes(group);
                return (
                  <Collapse key={group.id} open={asks} inert={!asks || undefined}>
                    {asks ? (
                      <GroupCheck
                        group={group}
                        names={namesIn(group, carriedNow, locale)}
                        allergens={group.id === ALLERGENS_GROUP ? allergens : null}
                        phone={shop.phone}
                        atTable={table !== null}
                        checked={!unticked.includes(group.id)}
                        // Ticked before, and there is something new to read since.
                        again={unticked.includes(group.id) && ticked[group.id] !== undefined}
                        missing={flagged.includes(`confirm:${group.id}`)}
                        onChange={(on) => {
                          setTicked((before) => ({ ...before, [group.id]: on ? toRead(group, carriedNow, allergens) : undefined }));
                          setFlagged((before) => before.filter((problem) => problem !== `confirm:${group.id}`));
                          if (on && unticked.every((id) => id === group.id)) showWaysToPay();
                        }}
                      />
                    ) : null}
                  </Collapse>
                );
              })}

              {/* A note for the shop, for every order, under what is confirmed (RK, 23 Dec 2026): a line to tap, which opens its field (DAN-218). */}
              <div className="mt-6" data-testid="note">
                <Collapse open={!noteOpen} inert={noteOpen || undefined}>
                  {noteOpen ? null : (
                    <LinkButton className="w-fit" onClick={openNote} data-testid="add-note">
                      <PlusIcon />
                      {t("addNote")}
                    </LinkButton>
                  )}
                </Collapse>
                <Collapse open={noteOpen} inert={!noteOpen || undefined}>
                  {noteOpen ? (
                    <>
                      {/* Nothing is cut: what is pasted or dictated stays whole, and is said to be too much. It goes to the shop
                          as one line, so return puts the keyboard away. */}
                      <LinesField
                        {...doneField}
                        id="notes"
                        label={t("notes")}
                        rows={3}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value.replace(/[\r\n]+/g, " "))}
                        hint={noteLength(notes) === MAX_NOTE ? t("noteFull") : null}
                        error={noteLength(notes) > MAX_NOTE ? t("noteFull") : null}
                      />
                      <DetailsUse className="pt-2" />
                    </>
                  ) : null}
                </Collapse>
              </div>

              {/* How to pay: a button for each way, which goes on to it (RK, 23 Dec 2026). A free order goes on by the button at the foot. */}
              {parts.includes("method") ? (
                <div className="mt-6" data-testid="checkout-method">
                  <h3 className="type-sub">{t("payWith")}</h3>
                  {payGone ? (
                    <div className="pt-3" data-testid="pay-changed">
                      <Notice tone="alert">{t("payWaysChanged")}</Notice>
                    </div>
                  ) : (
                    refusedAt("method")
                  )}
                  <div className="mt-3 grid gap-2">
                    {payWays.map((pay) => (
                      <PayButton key={pay} disabled={held} onClick={() => choosePay(pay)} testId={`pay-${pay}`} {...payText(pay)} />
                    ))}
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <>
              {/* The way chosen, said once in its own words. Stripe's form speaks for itself. */}
              {chosen && !(byStripe && payWith === "card") ? <p className="mt-1.5 text-ink-soft">{chosen.hint}</p> : null}
              {/* All that placing the order means (DAN-286), first on the step: on the screen with the button as the step opens, and
                  above the phone's wallet and the card form, which place the order too. */}
              <OrderSummary shop={shop} rows={listed} total={dueNow} free={free} freshFood={sellsFood}>
                {parts.includes("details") ? null : <DetailsUse />}
              </OrderSummary>
              {parts.includes("address") ? (
                <div data-testid="delivery-address" className={asPlaced} inert={settled || undefined}>
                  {area ? (
                    <p className="mt-3 type-hint text-ink-soft wrap-anywhere" data-testid="delivery-area">
                      {area}
                    </p>
                  ) : null}
                  {refusedAt("address")}
                  <div className="mt-3 space-y-stack">
                    <Field {...doneField} id="address" label={t("deliveryAddress")} value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="street-address" error={addressTooLong(address) ? t("addressLong") : told("address", "needAddress")} />
                    <Field {...doneField} id="postcode" label={t("postcode")} value={postcode} onChange={(e) => setPostcode(e.target.value)} autoComplete="postal-code" autoCapitalize="characters" spellCheck={false} maxLength={10} error={told("postcode", "needPostcode")} />
                    {quoted ? (
                      <>
                        {/* Uber prices a delivery with the number its courier calls, so that is asked for here, and not again with the name. */}
                        {phoneField}
                        <div data-testid="delivery-quote">
                          {currentQuote ? (
                            <p>
                              {t("deliveryFee")} <strong className="font-display" data-testid="quote-fee">{formatPence(fee)}</strong>{" "}
                              <span className="type-hint text-ink-soft">{t("quoteHeld")}</span>
                            </p>
                          ) : (
                            <Hint>{t("wayUberHint")}</Hint>
                          )}
                          <Button type="button" variant="line" className="mt-2" busy={quoting} working={t("feeWorking")} aria-describedby={quoteProblem ? "quote-problem" : undefined} onClick={() => void getQuote()} data-testid="get-quote">
                            {t("getQuote")}
                          </Button>
                          <Collapse open={Boolean(quoteProblem)}>
                            {quoteProblem ? (
                              <div className="pt-2">
                                <Notice tone="alert" id="quote-problem">{quoteProblem}</Notice>
                              </div>
                            ) : null}
                          </Collapse>
                        </div>
                      </>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {free ? (
                // A code took the bill to £0 (DAN-67): nothing to pay, so no way to pay was asked for.
                <Notice className="mt-3" data-testid="free-order">
                  {t("nothingToPay")}
                </Notice>
              ) : null}
              {/* Who is ordering, where the way to pay needs to know (DAN-165). It opens here too, when the shop says after all that it does. */}
              <Collapse open={parts.includes("details")} inert={!parts.includes("details") || undefined}>
                {parts.includes("details") ? (
                  <div className={`pt-6 ${asPlaced}`} inert={settled || undefined} data-testid="checkout-details">
                    <h3 className="type-sub">{t("yourDetails")}</h3>
                    {refusedAt("details")}
                    <div className="mt-3 space-y-stack">
                      <Field {...doneField} id="name" label={t("name")} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} error={told("name", "needName")} />
                      {quoted ? null : phoneField}
                      <DetailsUse />
                    </div>
                  </div>
                ) : null}
              </Collapse>
              {/* Where to email a confirmation, if the customer wants one (DAN-313): after the name and phone, or alone where the order goes without them. */}
              <Collapse open={asksEmail} inert={!asksEmail || undefined}>
                {asksEmail ? (
                  <div className={`${parts.includes("details") ? "pt-stack" : "pt-6"} ${asPlaced}`} inert={settled || undefined} data-testid="checkout-email">
                    <Field
                      {...doneField}
                      id="confirm-email"
                      label={t("confirmEmail")}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={200}
                      hint={t("confirmEmailHint")}
                      error={told("email", "confirmEmailWrong")}
                    />
                    {refusedAt("email")}
                  </div>
                ) : null}
              </Collapse>
              <Collapse open={cardAgain && payWith === "card" && !stamp && !busy}>
                {cardAgain && payWith === "card" && !stamp && !busy ? (
                  <div className="pt-4" data-testid="card-again">
                    <Notice tone="warn">{t("cardAgain")}</Notice>
                  </div>
                ) : null}
              </Collapse>
              {/* The card form, by the button that pays: Stripe's own ways to pay (DAN-242), or Square's form (DAN-98). A demo's card is pretend, and its stand-in opens from the button (DAN-110). */}
              {payWith === "card" && bySquare ? (
                <div className="mt-4">
                  <Suspense fallback={<Hint>{t("paymentLoading")}</Hint>}>
                    <SquarePayment
                      payRef={square}
                      applicationId={shop.squareApplicationId ?? ""}
                      locationId={shop.squareLocationId ?? ""}
                      environment={shop.squareEnvironment}
                      theme={shop.theme}
                      label={shop.name}
                      amountPence={due}
                      customer={{ customerName: name, phone }}
                      allowed={() => (unpaid ? !timeRanOut && !wayBack.busy : mayGo("card"))}
                      place={orderForSquare}
                      onPaid={(token) => {
                        // The button keeps turning until the shop's word comes and the bill is stamped.
                        setBusy(true);
                        onTaken(token);
                      }}
                      onState={(state) => {
                        cardFormIs(state.ready);
                        setSquarePaying(state.paying);
                      }}
                      onTyped={cardIsTyped}
                      onFailed={(why) => sayPayFailed(why && t(why))}
                      onGoing={onGoingThrough}
                    />
                  </Suspense>
                </div>
              ) : null}
            </>
          )}
        </StepPage>
        {/* Stripe's own ways to pay, for as long as this checkout is up: taken off the page they lose what was typed in them, so
            they stand apart from the steps, which are drawn anew, and are only out of sight on the others (DAN-211, text 44). */}
        {takesStripe(shop) && (formOpened || onCardForm) ? (
          <div className={onCardForm ? arrival : "hidden"} inert={!onCardForm || busy || wayBack.busy || stamp !== null || undefined}>
            <StripeMethods
              form={stripe.form}
              failed={stripe.failed}
              onRetry={stripe.retry}
              onReady={cardFormIs}
              onTyped={cardIsTyped}
              onWhole={() => setFillIn(false)}
              onWallets={setWalletName}
              onWallet={(event) => {
                // A wallet's button sends the order too, so what is missing is asked for before its sheet opens.
                if (busy || wayBack.busy || (unpaid ? timeRanOut : locked || reading || !figured || isStuck("card") || tooSmallForCard("card"))) return event.reject();
                sheetTotal.current = due;
                event.resolve();
              }}
              onWalletPaid={(event) => void send({ sheet: event })}
            />
          </div>
        ) : null}
        {paying ? (
          <div className={arrival} inert={busy || wayBack.busy || stamp !== null || undefined}>
            {/* At a table, the way back to the bill while the payment waits, or once its time ran out (DAN-145). */}
            {unpaid?.table && !busy && !stamp ? <TablePaymentBack token={unpaid.token} table={unpaid.table} timeUp={lapsedHere} taken={false} onBack={onBack} onPaidAfterAll={onPaidAfterAll} /> : null}
            {/* Anywhere else the time to pay is longer, and can still run out with the page left open: the order goes back on the bill, to be sent again. */}
            {unpaid && !unpaid.table && lapsedHere ? (
              <div className="mt-4" data-testid="pay-lapsed">
                <Notice tone="warn" className="mb-2">
                  {t("statusExpired")}
                </Notice>
                {/* Not while a payment waits for its answer: this part of the bill takes no press then. */}
                {busy ? null : (
                  <LinkButton
                    onClick={() => {
                      // Given up, as above: the dishes are back on the bill.
                      forgetLatest(unpaid.token);
                      putOnBill(basket);
                      onBack();
                    }}
                  >
                    <ArrowIcon back />
                    {t("backToBill")}
                  </LinkButton>
                )}
              </div>
            ) : null}
            {/* Sent without a name or phone: they can be added on the order page once it has gone (DAN-165). */}
            <Collapse open={optional}>
              {optional ? (
                <p className="pt-3 type-hint text-ink-soft" data-testid="details-later">
                  {t("detailsLater")}
                </p>
              ) : null}
            </Collapse>
          </div>
        ) : null}
        {/* On a short screen the line about a changed table's bill is here too, and brought into sight again at each new total (DAN-211, text 83). */}
        {short && changedHere ? (
          <div key={due} ref={intoSight} className="py-3">
            {changedSaid}
          </div>
        ) : null}
        {/* On a short screen, here and not in the foot. Keyed by its words, so that new ones are brought into sight too.
            The room under them keeps the last part of a pixel out from under the foot. */}
        {short && failedHere ? (
          <div key={notice} ref={intoSight} className="py-3">
            {whyNot}
          </div>
        ) : null}
        {first ? <FirstOrder order={first.order} busy={busy} atPay={paying} onSee={() => openFound(first)} onAlso={sendAsWell} /> : null}
      </div>

      {/* Why the order was not sent, or why what it comes to has just changed, said by the total and the button, so it is on the screen wherever the page is scrolled (DAN-218). */}
      {shown !== "order" || promoGone ? (
        <div className="px-clear-5">
          {paying ? refusedAt("send", "pb-3.5") : null}
          {/* Somebody else at the table changed the bill meanwhile: said with the new total, and with the way to the dishes (DAN-211, text 44). */}
          <Collapse open={changedHere && !short}>{changedHere && !short ? <div className="pb-3.5">{changedSaid}</div> : null}</Collapse>
          <Collapse open={fillInHere}>
            {fillInHere ? (
              <div className="pb-3.5" data-testid="pay-fill-in">
                <Notice tone="alert">{[t("fillInPayment"), ...(walletName ? [t("orUseWallet").replace("{wallet}", walletName)] : [])].join(locale === "en" ? " " : "")}</Notice>
              </div>
            ) : null}
          </Collapse>
          <Collapse open={failedHere && !short}>{failedHere && !short ? <div className="pb-3.5">{whyNot}</div> : null}</Collapse>
          {/* Paid, and the shop cannot be asked how the order stands: said here, while the button goes on turning (DAN-259). */}
          <Collapse open={unheard}>
            {unheard ? (
              <div className="pb-3.5">
                <NoAnswer shop={shop} />
              </div>
            ) : null}
          </Collapse>
          <Collapse open={promoGone || Boolean(note?.away)}>
            {note && (promoGone || note.away) ? (
              <div className="pb-3.5" data-testid="promo-dropped" data-code={note.code}>
                <Notice tone="alert">{promoGone ? t("promoGone") : promoRefusalText(note, t, locale, way)}</Notice>
                {heldBy(note.code)}
                {/* The table's code still stands in the way of this send: it can be taken off from here (DAN-211, text 83). */}
                {heldCode ? (
                  <LinkButton className="mt-1" disabled={busy || locked} onClick={removePromo} data-testid="promo-remove-here">
                    {t("promoRemove")}
                  </LinkButton>
                ) : null}
              </div>
            ) : null}
          </Collapse>
        </div>
      ) : null}

      {/* The total and the way on, at the foot of the bill (DAN-66, DAN-101): on to the next step, and on the last the button that sends the order. A demo's card, and one in Stripe's form (DAN-242) or Square's, is paid from this button, so it says so. Where the ways to pay are the buttons, there is no other. */}
      <BillFoot total={<Figure value={!unpaid && partial ? "…" : unpaid || figured ? formatPence(due) : priceFailed ? "…" : null} live testId="checkout-total" />} data-testid="checkout-bar" data-long={(paying && lastButton.startsWith("sendPay")) || undefined} inert={!billOpen || undefined}>
        {shown === "check" && !free ? <BoxesBelow scroller={scroller} /> : first && shown === "pay" ? null : (
          <BillButton
            type="submit"
            state={stamp ? "done" : busy ? "busy" : "idle"}
            done={t(stamp === "paid" ? "stampPaid" : "stampSent")}
            disabled={held && !busy && !stamp}
            className={fresh.closed ? "pointer-events-none" : ""}
            onPress={() => {
              pressTotal.current = due;
            }}
            onClick={(event) => {
              // From the keyboard (Enter in a field clicks the button too) the press is over as it is made.
              if (event.isTrusted && event.detail === 0) pressTotal.current = null;
            }}
            data-testid={paying ? "send-order" : "checkout-next"}
          >
            {paying ? (
              <span className="min-w-0 break-keep wrap-anywhere text-balance">
                <Figured words={dueNow === null ? withSum(t(lastButton), null) : t(lastButton)} mark="{amount}" figure={dueNow ?? ""} />
              </span>
            ) : (
              <Roll variant="fade">{t("next")}</Roll>
            )}
            <ArrowIcon className="size-5 shrink-0" />
          </BillButton>
        )}
      </BillFoot>
      {wallet ? (
        <WalletSheet
          shop={shop}
          amountPence={sum}
          onCancel={() => {
            alsoFor.current = null;
            setWallet(false);
          }}
          onPaid={() => {
            setWallet(false);
            void send({ paid: true });
          }}
        />
      ) : null}
    </form>
  );
}

/** Scrolls the bill's body as far as it takes to show this, as it is put there. */
function intoSight(node: HTMLDivElement | null) {
  node?.scrollIntoView({ block: "nearest" });
}

/**
 * One step of the checkout, on the bill. It arrives from the side it is on,
 * and the page before hands over to it (DAN-114): as that page is taken away
 * a still copy of it stays where it stood and fades while the new one comes
 * in, so the bill is never blank between the two. The copy is for the eye
 * only: it has no names or ids, and cannot be reached or read out. `still`:
 * nothing on the page can be used for now.
 */
function StepPage({ how, still, children, ...props }: { how: string; still: boolean; children: React.ReactNode } & Record<`data-${string}`, string | undefined>) {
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
      // A form of Stripe's is a page of its own inside this one: a copy would load it again. Its space is kept.
      const frames = node.querySelectorAll("iframe");
      ghost.querySelectorAll("iframe").forEach((frame, at) => {
        const space = document.createElement("div");
        space.style.height = `${frames[at]?.offsetHeight ?? 0}px`;
        frame.replaceWith(space);
      });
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
    <section ref={page} className={how} inert={still || undefined} {...props}>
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

/** A way to pay: its icon, its name and what it means. The whole of it is the button, and it goes on to that way. */
function PayButton({ icon, title, hint, testId, disabled, onClick }: { icon: ChoiceIcon; title: string; hint: string; testId: string; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="press flex min-h-16 w-full cursor-pointer items-center gap-3.5 tile [--press:0.98] px-4 py-3 text-left transition-colors duration-150 hover:bg-tint-3 disabled:cursor-not-allowed disabled:text-ink-soft"
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
    >
      <ChoiceGlyph icon={icon} />
      <span className="min-w-0 flex-1">
        <span className="block leading-snug font-semibold">{title}</span>
        <span className="block type-hint text-ink-soft">{hint}</span>
      </span>
      <ArrowIcon className="size-5 shrink-0" />
    </button>
  );
}

/** What a group is about in the order, each on a tag. */
function Tags({ names, className }: { names: string[]; className: string }) {
  return (
    <ul className={`flex flex-wrap gap-1.5 ${className}`}>
      {names.map((entry) => (
        <li key={entry} className="rounded-small bg-accent-tint px-3 py-1 font-medium text-accent-tint-ink">
          {entry}
        </li>
      ))}
    </ul>
  );
}

/**
 * The order's allergens, item by item (DAN-309), so that a customer can tell which one to take off: what each lists, what
 * the shop has not filled in, or that it has checked the item and has none of the 14 to declare. What to do about it is
 * said once, under them all, with whom to ask: a member of staff at a table.
 */
function ItemAllergens({ rows, phone, atTable }: { rows: AllergenRow[]; phone: string; atTable: boolean }) {
  const { t, locale } = useI18n();
  const named = (thing: { nameEn: string; nameZh: string }) => primaryName(thing.nameEn, thing.nameZh, locale);
  const nothing = ({ allergens }: AllergenRow) => allergens.listed.length === 0 && allergens.notGivenFor.length === 0;
  const someNotGiven = rows.some(({ allergens }) => allergens.notGivenFor.length > 0);
  const someNone = rows.some((row) => nothing(row) && row.allergens.known);
  const ask = (words: "askAllergens" | "askTraces") => (atTable ? t("askStaffFirst") : <Filled words={t(words)} parts={{ phone: <CallNumber phone={phone} /> }} />);
  return (
    <>
      <ul className="mt-1 divide-y divide-rule-faint" data-testid="allergen-items">
        {rows.map((row) => {
          const { item, taken, allergens } = row;
          const [first, ...more] = allergens.notGivenFor;
          const onlyItself = first !== undefined && more.length === 0 && first.nameEn === item.nameEn && first.nameZh === item.nameZh;
          return (
            <li key={row.key} className="py-2.5" data-testid="allergen-item">
              <p className="leading-snug font-semibold">{named(item)}</p>
              {taken.length ? <p className="type-hint text-ink-soft">{taken.map(named).join(" · ")}</p> : null}
              {allergens.listed.length ? <Tags names={allergens.listed.map((allergen) => allergenName(allergen, locale))} className="mt-1.5" /> : null}
              {first ? (
                <p className="mt-1.5 leading-snug font-medium text-warn-ink" data-testid="allergens-not-given">
                  {onlyItself ? t("notFilled") : t("noneGivenFor").replace("{names}", allergens.notGivenFor.map(named).join(locale === "zh-Hant" ? "、" : ", "))}
                </p>
              ) : nothing(row) ? (
                // A cloud from before does not say whether it is none, or not filled in.
                <p className="mt-0.5 leading-snug text-ink-soft">{t(allergens.known ? "itemNoneOf14" : "noAllergens")}</p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {someNotGiven ? (
        <p className="mt-1.5" data-testid="allergens-ask">
          {t("someNotGiven")}
          {gap(locale)}
          {ask("askAllergens")}
        </p>
      ) : null}
      {someNone ? (
        <p className="mt-1.5 text-ink-soft" data-testid="allergens-traces">
          {t("noneNoClaim")}
          {gap(locale)}
          {someNotGiven ? t("askTracesToo") : ask("askTraces")}
        </p>
      ) : null}
      {rows.every((row) => nothing(row) && !row.allergens.known) ? <p className="mt-1.5 text-ink-soft">{t("allergenCheckNone")}</p> : null}
    </>
  );
}

/**
 * One group the customer confirms (DAN-69): what in the order it is about, on
 * the bill, and one box for the tick. Allergens keep their own words and go
 * item by item; a shop's own group says its own. `again`: it was ticked, and
 * something new to read has come with the order since (`stillTicked`).
 * `missing`: the customer went on without it.
 */
function GroupCheck({ group, names, allergens, phone, atTable, checked, again, missing, onChange }: { group: ConstraintGroup; names: string[]; allergens: AllergenRow[] | null; phone: string; atTable: boolean; checked: boolean; again: boolean; missing: boolean; onChange: (on: boolean) => void }) {
  const { t, locale } = useI18n();
  const isAllergens = allergens !== null;
  const problemId = `confirm-${group.id}-problem`;
  const says = checked ? null : again ? t("confirmAgain") : missing ? t(isAllergens ? "needConfirm" : "needConfirmGroup") : null;
  return (
    <div className="pt-6" data-testid={isAllergens ? "allergen-check" : `constraint-check-${group.id}`} data-constraint={group.id}>
      <h3 className="type-sub">{isAllergens ? t("allergenCheckTitle") : nameOf(group, locale)}</h3>
      {isAllergens ? <ItemAllergens rows={allergens} phone={phone} atTable={atTable} /> : names.length ? <Tags names={names} className="mt-2" /> : null}
      <label className="mt-2.5 flex cursor-pointer items-center gap-4 tile p-4">
        <span className="min-w-0 flex-1">{isAllergens ? t(atTable ? "allergenConfirmTable" : "allergenConfirm") : sentenceOf(group, locale)}</span>
        <input
          type="checkbox"
          className="size-8 rounded-small"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          aria-invalid={missing && !checked ? true : undefined}
          aria-describedby={says ? problemId : undefined}
          data-testid={isAllergens ? "allergen-confirm" : `constraint-confirm-${group.id}`}
          data-must-tick
        />
      </label>
      {/* Something to know, until the customer goes on without it. */}
      <Collapse open={says !== null}>
        {says !== null ? (
          <p id={problemId} className={`pt-2 type-hint font-medium ${missing ? "text-bad-ink" : "text-warn-ink"}`} role={missing ? "alert" : "status"} data-testid="confirm-problem">
            {says}
          </p>
        ) : null}
      </Collapse>
    </div>
  );
}

/**
 * One of several, a row of its soft track: its icon, its name and what it
 * means. The chosen one is raised onto the card with a line round it in ink
 * (DAN-191). The whole row is the button: its round mark is there for a
 * screen reader, not drawn.
 */
function Choice({ name, testId, checked, onChange, icon, title, hint, more = null }: { name: string; testId: string; checked: boolean; onChange: () => void; icon: ChoiceIcon; title: string; hint: string; more?: string | null }) {
  return (
    <label className="choice flex min-h-[3.875rem] items-center gap-3.5 px-3.5 py-2.5">
      <ChoiceGlyph icon={icon} />
      <span className="min-w-0 flex-1">
        <span className="block leading-snug font-semibold">{title}</span>
        <span className="block type-hint text-ink-soft">{hint}</span>
        {/* On a line of its own, broken where the owner's words are too long for one. */}
        {more ? <span className="block type-hint text-ink-soft wrap-anywhere">{more}</span> : null}
      </span>
      <input type="radio" name={name} className="choice-whole" checked={checked} onChange={onChange} data-testid={testId} />
    </label>
  );
}
