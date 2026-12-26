"use client";

import { Check, Copy, Landmark } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { isToken, photoUrl } from "@/lib/api";
import { bankChanged, bankCopyText, copyToClipboard, type BankField } from "@/lib/bank";
import { paidAtShop, toPayAtCounter, transferNotMade } from "@/lib/bill";
import { askAfterCollected } from "@/lib/after-collected";
import { askUntilPaid, followOrder } from "@/lib/follow";
import { formatPence, formatTime, gap, orderLabel } from "@/lib/format";
import { errorKey, useI18n, type CopyKey } from "@/lib/i18n";
import { linkLocale } from "@/lib/language";
import type { LiveStatus } from "@/lib/live";
import { askForWays, canPayAnotherWay } from "@/lib/give-up";
import { offerFor, paidBeforeStart, readsShopAgain } from "@/lib/ordering";
import { paymentStand } from "@/lib/payment-stand";
import { followLink } from "@/lib/storage";
import { useAskShopAboutBank, useBankWord } from "@/lib/use-bank-word";
import { usePaymentIntent } from "@/lib/use-payment-intent";
import { useFormWait } from "@/lib/stripe-wait";
import { useSeat } from "@/lib/table";
import { useGiveUpOnPage } from "@/lib/use-give-up";
import { useShopReadAgain } from "@/lib/use-shop";
import { useStoppedShop } from "@/lib/use-stopped-shop";
import { useSitePath } from "@/lib/use-site-path";
import type { Menu, OrderWait, PublicOrder, Shop, StoppedShop } from "@/lib/types";
import { AFTER_COLLECTED_MS, dropHanded, finishOrder, forgetLatest, handedOrder, isOver, noteLatest, PLACED_KEY, placedHere } from "@/lib/placed";
import { ORDER_PAGE } from "@/lib/slip";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { States } from "@/stageshow/kit/motion/States";
import { Bill } from "./bill";
import { buttonClass } from "./button-style";
import { DemoNote } from "./demo";
import { MissedNote } from "./missed-note";
import { MyDetails } from "./my-details";
import { callHref, CallShop, NoAnswer } from "./no-answer";
import { GiveBack, OrderChanges } from "./order-money";
import { NotifyMe } from "./notify-me";
import { BACK } from "./page-transition";
import { PayStep } from "./pay";
import { Figured } from "./rolling";
import { ShopFrame, useOwnTitle } from "./shop-frame";
import { FormFailed } from "./stripe-methods";
import { CallNumber, Filled } from "./text-link";
import { ArrowIcon, Button, Hint, IconButton, LinkButton, Notice } from "./ui";
import { Words } from "./words";

const STEPS: { status: PublicOrder["status"]; label: CopyKey }[] = [
  { status: "new", label: "stepReceived" },
  { status: "preparing", label: "stepPreparing" },
  { status: "ready", label: "stepReady" },
  { status: "completed", label: "stepCollected" },
];

/** How long a paid order may wait for the shop's yes before its page says what to do (DAN-286). */
const ACCEPTED_WITHIN_MINUTES = 15;

/** An eat-in order is brought to the table, so its last two steps read differently. */
const TABLE_LABELS: Partial<Record<CopyKey, CopyKey>> = {
  stepReady: "stepOnItsWay",
  stepCollected: "stepServed",
  statusReady: "statusReadyTable",
  statusCompleted: "statusServed",
};

const STATUS_COPY: Record<PublicOrder["status"], CopyKey> = {
  awaiting_payment: "statusAwaiting",
  new: "statusNew",
  preparing: "statusPreparing",
  ready: "statusReady",
  completed: "statusCompleted",
  expired: "statusExpired",
  rejected: "statusRejected",
  cancelled: "statusCancelled",
};

/** The sentences an order on its way goes through: the status line holds room for the longest, so nothing under it shifts. */
const AHEAD: CopyKey[] = ["statusNew", "statusPreparing", "statusReady", "statusCompleted"];

/** What is said of a bank transfer not made: once it is the order after all, neither comes back, and no room is kept for them (DAN-272). */
const NOT_MADE: CopyKey[] = ["statusExpiredTransfer", "statusRejected"];

/** A delivery is brought to the door, so its last steps read differently too. */
const DELIVERY_LABELS: Partial<Record<CopyKey, CopyKey>> = {
  stepReady: "stepOnItsWay",
  stepCollected: "stepDelivered",
  statusReady: "statusReadyDelivery",
  statusCompleted: "statusDelivered",
};

export function OrderStatusScreen() {
  const { stopped, heard } = useStoppedShop(String(useParams<{ token: string }>().token ?? ""));
  return (
    <ShopFrame page="yourOrder" stopped={stopped}>
      {(shop, menu) => <OrderStatus shop={shop} menu={menu} onStopped={heard} />}
    </ShopFrame>
  );
}

/** The page marks itself, so the bill lifting off it knows it is there (`liftSlip`). */
const HERE = { [ORDER_PAGE]: "" };

/**
 * Follows one order (`followOrder`): live over the shop's WebSocket channel,
 * a demo shop's too (DAN-110), and by asking the shop while that is not open
 * (DAN-259). It is told the order as it is now first, then each change. Come
 * to from the bill, it starts from the order the bill handed over, so it is
 * whole from its first frame (DAN-114).
 *
 * What comes and goes as the order moves on (the Ready banner, how to pay,
 * the wait, the demo's note) opens and closes its own space, so the page
 * never jumps; the words and the figures hand over in place.
 *
 * The order's own card is the card sheet's (RK, 22 Dec 2026, DAN-191): the
 * food in its own photo, the number, what is happening, four bars that fill
 * as it moves along, and one tile for the wait.
 */
function OrderStatus({ shop, menu, onStopped }: { shop: Shop; menu: Menu; onStopped: (stopped: StoppedShop | null) => void }) {
  const { t, locale } = useI18n();
  const path = useSitePath();
  const params = useParams<{ token: string }>();
  const token = String(params.token ?? "");
  const [live, setOrder] = useState<PublicOrder | null>(() => handedOrder(token));
  const [problem, setProblem] = useState<string | null>(isToken(token) ? null : "not_found");
  const [connection, setConnection] = useState<LiveStatus>("connecting");
  const [noAnswer, setNoAnswer] = useState(false);
  const lastStatus = useRef<PublicOrder["status"] | null>(null);
  // Whether it was still to pay at the counter: the phone buzzes once the shop marks it Paid (DAN-118).
  const wasToPay = useRef<boolean | null>(null);

  // Whether the bank has the payment, as the shop last said (DAN-262).
  const bankSays = useBankWord();
  const { hear, fromFollower, doubt } = bankSays;
  // Collected (DAN-211, text 31): the live line has ended, so until then the shop is asked whether the order was put
  // back. Followed afresh when it was (`round`).
  const [askUntil, setAskUntil] = useState<number | null>(null);
  const [round, setRound] = useState(0);

  // The bill's copy of the order has been taken: a later visit starts from the shop's word alone.
  useEffect(() => dropHanded(), []);

  // The link of a confirmation by email says the language the order was placed in (DAN-313).
  useEffect(() => {
    const said = linkLocale(window.location.search);
    if (said) followLink(said);
  }, []);

  useEffect(() => {
    if (!isToken(token)) return;
    // Back from the bank's own page (3-D Secure), where the payment was made: as after any payment, the shop is asked
    // until it has it (DAN-259). Stripe names the payment in the address, and says when it failed.
    const back = new URLSearchParams(window.location.search);
    if (back.has("payment_intent") && back.get("redirect_status") !== "failed") askUntilPaid(token);
    return followOrder(token, {
      onData: ({ order: next }) => {
        const was = lastStatus.current;
        lastStatus.current = next.status;
        const owed = wasToPay.current;
        wasToPay.current = next.payment.method === "at_shop" && next.payment.status === "due";
        const reached = next.status === "new" || next.status === "preparing";
        // Without tab storage there is no way to know it was placed here: no celebration.
        const mine = placedHere(token);
        // The menu leads back to an order still on its way, whoever's link this is (DAN-89). Over without the food,
        // opening it is what takes its line away. Collected, it is kept out of sight for half an hour.
        if (next.status === "completed") {
          // Since when: as this phone knows it, or from now when it was seen to happen. An order found collected that
          // the phone keeps nothing of is not asked about.
          const since = finishOrder(token) ?? (was !== null && was !== "completed" ? Date.now() : null);
          setAskUntil((known) => known ?? (since === null ? null : since + AFTER_COLLECTED_MS));
        } else {
          setAskUntil(null);
          if (isOver(next.status)) forgetLatest(token);
          else noteLatest(token, Date.parse(next.createdAt));
        }
        // Ready while the page is open: a longer buzz, said in the tab's title too, for a phone in a pocket or another tab.
        if (next.status === "ready" && was !== null && was !== "ready") {
          navigator.vibrate?.([200, 100, 200]);
        }
        // Gone through: just placed, just paid, or a transfer the shop marked Paid late (DAN-272).
        if (reached && ((was === null && mine) || was === "awaiting_payment" || was === "expired" || was === "rejected")) {
          try {
            window.sessionStorage.removeItem(PLACED_KEY);
          } catch {
            // Nothing to clear.
          }
          // The moment the order goes through (DAN-66), for the person who just placed it: a short buzz where the phone has one.
          navigator.vibrate?.(30);
        } else if (owed && paidAtShop(next)) {
          // Paid at the counter while the page is open: the same buzz, and the page says it is paid.
          navigator.vibrate?.(30);
        }
        setOrder(next);
        fromFollower(next.paymentAtBank);
        setProblem(null);
      },
      onStatus: setConnection,
      onNoAnswer: setNoAnswer,
      onRefused: (code) => setProblem(code),
    });
  }, [token, round, fromFollower]);

  // Collected and still to be paid at the shop is followed live to the end, so there is nothing to ask beside it.
  const gone = live?.status === "completed" && !(live.payment.method === "at_shop" && live.payment.status === "due");
  useEffect(() => {
    if (!gone || askUntil === null) return;
    return askAfterCollected(token, askUntil, { found: () => setRound((n) => n + 1) });
  }, [gone, askUntil, token]);

  // "Pay another way" (DAN-211, text 05): the order given up, its dishes on the bill, and the bill on the ways to pay.
  const router = useRouter();
  const seat = useSeat();
  // Paid as it was being given up, and the shop not yet read: nothing asks for the money again.
  const [tookIt, setTookIt] = useState(false);
  const wayBack = useGiveUpOnPage({
    token,
    live,
    addons: menu.addons,
    onBack: () => {
      askForWays();
      // In this page's place: there is nothing to come back to on it.
      router.replace(path("/"), { transitionTypes: BACK });
    },
    onShow: setOrder,
    onTaken: () => {
      setTookIt(true);
      askUntilPaid(token);
    },
  });
  const order = wayBack.order;

  // Dan has stopped the shop (DAN-211, text 64): the order is read, and nothing more. The frame is told, so that nothing
  // on the page leads to a menu that is gone.
  const stopped = order?.shopStopped ?? null;
  const heardOf = order ? stopped : undefined;
  useEffect(() => {
    if (heardOf !== undefined) onStopped(heardOf);
  }, [heardOf, onStopped]);

  // An owner who changes when tables pay during service is heard here, with no reload (DAN-211, text 71).
  useShopReadAgain(readsShopAgain(order));

  // A card order that waits: Stripe is asked how its payment stands before any money is asked for (DAN-262). A shop that
  // Stripe has paused gives no key to ask or to pay with, and the page says so.
  const card = order?.status === "awaiting_payment" && !stopped && !shop.demo && !order.squarePayment ? order.clientSecret : null;
  const payment = usePaymentIntent({ publishableKey: shop.stripePublishableKey, stripeAccount: shop.stripeAccount, clientSecret: card });
  const canPay = Boolean(shop.stripePublishableKey);
  const stand = tookIt ? "checking" : card ? paymentStand(payment.intent, canPay, payment.faulted, bankSays.said) : null;
  // A "no" from before Stripe said the bank has it is of the past.
  useEffect(() => {
    if (payment.intent?.status === "processing") doubt();
  }, [payment.intent, doubt]);
  // Where the page's own question to Stripe cannot settle it, the shop is asked: with no key, after a fault, and where the
  // shop says the bank has it and Stripe has not told the page the same. Not at once after a fault: the try may still be on
  // its way to Stripe.
  const leans = stand === "no_card" || stand === "unsure" || (stand === "working" && !(canPay && payment.intent?.status === "processing"));
  useAskShopAboutBank(token, bankSays, Boolean(card) && leans, stand !== "unsure");
  // The one clock for Stripe's form: from when the page wants one until one is ready, whatever it waits for in between.
  const [formReady, setFormReady] = useState(false);
  const formWait = useFormWait((stand === "form" || stand === "refused") && !formReady);
  function askAgain() {
    // Its script failed: the loader asks once more, by itself. Still on its way after 15 seconds: the page is loaded again,
    // as nothing has been typed on it yet, and Stripe's script is never asked for a second time beside the first.
    if (!payment.failed) return window.location.reload();
    formWait.again();
    payment.retry();
  }
  // Paid, and the shop has not heard: it is asked until it has, as after a payment made here (DAN-259).
  const checking = stand === "checking";
  useEffect(() => {
    if (checking) askUntilPaid(token);
  }, [checking, token]);

  // A try to pay is going through, by the form's button or a wallet's: nothing is given up meanwhile.
  const [trying, setTrying] = useState(false);
  const [formPaying, setFormPaying] = useState(false);
  const going = trying || formPaying;
  // Giving it up found the bank still at work (DAN-211, text 05): Stripe is asked, so that the page shows no form meanwhile.
  const atBank = wayBack.said === "payAtBank";
  const { ask } = payment;
  useEffect(() => {
    if (!atBank) return;
    // The shop's own word, whatever it said before.
    hear(true);
    ask();
  }, [atBank, ask, hear]);
  // The bank has answered: what was said of going back is of the past.
  const working = stand === "working";
  const { forget } = wayBack;
  useEffect(() => (working ? forget : undefined), [working, forget]);

  // While the order is ready the tab says so, with its number (a delivery: that it is on its way); the page's own title comes back after.
  const readyTitle = order?.status === "ready" && !stopped ? `${t(order.fulfilment === "eat_in" ? "readyTableTitle" : order.fulfilment === "delivery" ? "stepOnItsWay" : "readyTitle")}${order.number != null ? ` · ${orderLabel(order.number)}` : ""}` : null;
  useOwnTitle(readyTitle);

  if (problem) {
    return (
      <div className="arrive mx-auto card max-w-read space-y-stack p-6 text-center" data-testid="order-problem" {...HERE}>
        <p className="type-sub">{t(errorKey(problem))}</p>
        <Link href={path("/")} prefetch={false} transitionTypes={BACK} className={buttonClass("accent")}>
          {t("orderAgain")}
          <ArrowIcon />
        </Link>
      </div>
    );
  }
  if (!order && noAnswer) {
    return (
      <div className="arrive mx-auto card max-w-read space-y-stack p-6 text-center" data-testid="order-no-answer" {...HERE}>
        <p className="type-sub" role="status">
          {t("orderNoAnswer")}
        </p>
        {shop.phone ? <CallShop phone={shop.phone} /> : null}
      </div>
    );
  }
  if (!order) {
    return (
      <div className="mx-auto max-w-read space-y-4" aria-busy="true" {...HERE}>
        <p className="sr-only" role="status">
          {t("checking")}
        </p>
        <div aria-hidden className="shimmer h-44 rounded-panel" />
        <div aria-hidden className="shimmer h-64 rounded-panel" />
      </div>
    );
  }

  const step = STEPS.findIndex((entry) => entry.status === order.status);
  const atTable = order.fulfilment === "eat_in";
  const delivering = order.fulfilment === "delivery";
  const say = (key: CopyKey) => t((atTable && TABLE_LABELS[key]) || (delivering && DELIVERY_LABELS[key]) || key);
  // Sent to pay at the counter, not yet marked Paid (DAN-118): the order's card says what to pay, and whether the shop
  // starts it first (DAN-239).
  const counter = toPayAtCounter(order);
  const payFirst = paidBeforeStart(shop.ordering, order.fulfilment);
  // A demo's card order is paid when it is sent (DAN-110): it never waits here, and Stripe is never loaded for it.
  const paying =
    order.status === "awaiting_payment" &&
    !stopped &&
    !shop.demo &&
    (stand !== null || (Boolean(order.squarePayment) && Boolean(shop.squareApplicationId) && Boolean(shop.squareLocationId)));
  const ready = order.status === "ready";
  const over = order.status === "expired" || order.status === "completed" || order.status === "rejected" || order.status === "cancelled";
  const waiting = !stopped && (order.status === "new" || order.status === "preparing");
  // On its way at a shop Dan has stopped (DAN-211, text 64): the shop can move it no more, so the page says that in place of
  // how far it is, and nothing is promised or asked for.
  const halted = Boolean(stopped) && !over;
  // The shop's number, as the order gives it where the shop is stopped.
  const phone = stopped ? stopped.phone : shop.phone;
  // The money has gone and the shop has not said yes (DAN-286): what to do if it goes on, and that the order can still be taken back.
  const unaccepted = order.status === "new" && order.payment.status === "paid" && order.payment.method !== "at_shop" && !order.payment.free && !shop.demo;
  const bank = order.status === "awaiting_payment" && !stopped ? order.bankTransfer : null;
  // A transfer that ran out or was marked not received (DAN-272): the customer may have paid. The page keeps the reference
  // to read out on the phone, and goes on listening for a late Paid.
  const unmade = transferNotMade(order);
  // Turned down, cancelled, or a transfer the shop never saw: the one thing left to do is ask the shop (RK, 21 Dec 2026).
  // So too at a shop Dan has stopped (DAN-211, text 64).
  const callable = (order.status === "cancelled" || order.status === "rejected" || unmade || Boolean(stopped)) && Boolean(phone);
  // The reference alone, to read out, where no account is shown (DAN-272): not made, or a shop that is stopped, where a
  // customer may have paid already and nobody is to be sent to pay.
  const referred = (unmade || (halted && order.payment.method === "bank_transfer" && order.payment.status !== "paid")) && Boolean(order.bankReference);
  // Late, or a wish to change it (DAN-211, text 31): whom to ask, while it is on its way. At a table, the staff; a shop
  // with no number has nobody to call.
  const whomToAsk = over || stopped || order.status === "awaiting_payment" ? null : atTable ? "table" : shop.phone ? "call" : null;
  // "Pay another way" (DAN-211, text 05), and why the order was not given up where that was tried.
  const another = !tookIt && !stopped && canPayAnotherWay({ order, shop, stand, atTable: Boolean(seat && shop.ordering.table) });
  // A second round from where the guest sits (DAN-211, text 60): from the moment the order is sent, while the phone is at a
  // table that takes orders, or whose bill is on its way, which the menu says.
  const offer = seat ? offerFor(shop.ordering, seat.name, seat.status === "paying") : null;
  const sent = order.status !== "awaiting_payment" || Boolean(order.bankTransfer);
  const orderMore = !stopped && atTable && sent && offer && (offer.reason === "table_paying" || offer.ways.includes("eat_in")) ? (
    <Link href={path("/")} prefetch={false} transitionTypes={BACK} className={buttonClass("accent", "w-full")} data-testid="order-more">
      {t("orderMore")}
      <ArrowIcon />
    </Link>
  ) : null;
  const notStopped = wayBack.said ? (
    <Notice tone="alert" data-testid="pay-failed">
      {t(wayBack.said)}
    </Notice>
  ) : null;
  // The food in the order's own card: the first item on it with a photo. An item off the menu since has none.
  const photo = order.lines.map((line) => photoUrl(menu.items.find((item) => item.number === line.number)?.photo, "thumb")).find(Boolean) ?? null;
  return (
    <div className="mx-auto max-w-read pb-10" data-testid="order-status" data-status={order.status} data-payment={order.payment.status} {...HERE}>
      <MissedNote token={token} order={order} />

      {/* The shop cannot be asked: what is under this is what it said last (DAN-259). */}
      <Collapse open={noAnswer && !over} className="grid-cols-1">
        {noAnswer && !over ? (
          <div className="pb-4">
            <NoAnswer shop={shop} />
          </div>
        ) : null}
      </Collapse>

      {/* Ready: the banner drops in from above and the page moves down under it; collected, its space closes again. */}
      <Collapse open={ready && !delivering && !stopped} reveal="drop" className="grid-cols-1">
        {ready && !delivering && !stopped ? (
          <div className="pb-4">
            <Ready number={order.number} atTable={atTable} />
          </div>
        ) : null}
      </Collapse>

      <Collapse open={paying} className="grid-cols-1">
        {paying ? (
          <div className="pb-4">
            {stand === "working" || stand === "checking" || stand === "unsure" ? (
              // No amount, no form and no button: nothing here asks for the money again (DAN-262).
              <section className="card p-5">
                <p className="notice-strong rounded-tile px-3.5 py-3" role="status" data-testid={`payment-${stand}`}>
                  {t(stand === "working" ? (atBank ? "payAtBank" : "bankWorking") : stand === "checking" ? "paymentChecking" : "paymentUnsure")}
                </p>
              </section>
            ) : stand === "no_card" ? (
              <section className="space-y-4 card p-5">
                <Notice tone="strong" data-testid="payment-no_card">
                  {/* "Nothing was charged" only where the shop has asked Stripe and heard that it was not (DAN-262). */}
                  {t(bankSays.said === false ? (another ? "orderNoCardNotChargedAnother" : "orderNoCardNotCharged") : another ? "orderNoCardAnother" : "orderNoCard")}
                </Notice>
                {another ? (
                  <>
                    {notStopped}
                    <Button type="button" variant="accent" className="w-full" disabled={wayBack.busy} aria-busy={wayBack.busy || undefined} onClick={wayBack.go} data-testid="pay-another-way">
                      {t("payAnotherWay")}
                    </Button>
                  </>
                ) : (
                  <Link href={path("/")} prefetch={false} transitionTypes={BACK} className={buttonClass("accent", "w-full")} data-testid="new-order">
                    {t("orderAgain")}
                    <ArrowIcon />
                  </Link>
                )}
              </section>
            ) : card && !payment.answered && !payment.failed && !formWait.late ? (
              <section className="card p-5" data-testid="payment-asking">
                <Hint>{t("paymentLoading")}</Hint>
              </section>
            ) : (
              <section className="space-y-4 card p-5" aria-labelledby="pay-title">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h2 id="pay-title" className="type-section">
                      {t("payNow")}
                    </h2>
                    <Hint className="mt-0.5">{t("payToSend")}</Hint>
                    {order.payBy ? (
                      <Hint>
                        {t("payBy")} {formatTime(order.payBy, locale)}
                      </Hint>
                    ) : null}
                  </div>
                  <p className="shrink-0 type-figure">{formatPence(order.totalPence)}</p>
                </div>
                {stand === "refused" ? (
                  <Notice tone="alert" data-testid="payment-refused">
                    {t("payRefused")}
                  </Notice>
                ) : null}
                {card && !payment.answered ? (
                  // Stripe's script has not come: no form to draw, and no answer either (DAN-262).
                  <FormFailed onRetry={askAgain} />
                ) : (
                  // Paying later, from the order's own page: the same as on the bill (DAN-101). Not while it is being given up.
                  // Nor once the shop says it is over, which a failed try to give it up can leave on the page.
                  <div inert={wayBack.busy || live?.status === "expired" || undefined}>
                    <PayStep
                      shop={shop}
                      order={order}
                      token={token}
                      onPaid={() => {
                        askUntilPaid(token);
                        payment.ask();
                      }}
                      onPaying={(on) => {
                        setTrying(on);
                        if (on) wayBack.forget();
                        // Whatever the shop said of the bank before this try, or during it, says nothing after it (DAN-262).
                        doubt();
                        payment.paying(on);
                      }}
                      onUnsure={() => {
                        doubt();
                        payment.unsure();
                      }}
                      onState={(state) => {
                        setFormReady(state.ready);
                        setFormPaying(state.paying);
                        if (state.paying) wayBack.forget();
                      }}
                      formWait={formWait}
                    />
                  </div>
                )}
                {another ? (
                  <div>
                    {notStopped}
                    <LinkButton className={notStopped ? "mt-1" : ""} disabled={wayBack.busy || going} onClick={wayBack.go} data-testid="pay-another-way">
                      {t("payAnotherWay")}
                    </LinkButton>
                  </div>
                ) : null}
              </section>
            )}
          </div>
        ) : null}
      </Collapse>

      {/* A tile at the card's foot sits 8px inside it, so its corners follow the card's. */}
      <section className={`arrive card p-5 transition-[padding] duration-300 ease-(--ease-open) ${(waiting && order.wait) || delivering ? "pb-2" : ""}`} aria-label={t("orderTitle")}>
        <div className="flex items-start gap-3.5">
          <Food photo={photo} status={order.status} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              {/* The number is the one big figure here. It is given when the order reaches the shop: at once, or once it is
                  paid. Until then its place says so, and the number takes that place when it comes. */}
              <p className="min-w-0">
                <span className="sr-only">{t("orderNumber")} </span>
                <States
                  align="start"
                  value={order.number != null ? "number" : "waiting"}
                  states={{
                    waiting: (
                      <span className="type-sub text-ink-soft" data-testid={order.number == null ? "order-number" : undefined}>
                        {/* Unpaid, the number waits for the payment. An order never paid (expired, or a transfer not received) has none. */}
                        {t(order.status === "awaiting_payment" ? "awaitingNumber" : "noNumber")}
                      </span>
                    ),
                    // Its room is kept while it is awaited, so nothing under it moves when it comes.
                    number: (
                      <span className="type-figure" data-testid={order.number != null ? "order-number" : undefined}>
                        {order.number != null ? orderLabel(order.number) : "#"}
                      </span>
                    ),
                  }}
                />
              </p>
              {/* Followed live while there is something to wait for; once the order is over the mark fades. */}
              <span className={`inline-flex shrink-0 items-center gap-1.5 type-hint text-ink-soft transition-opacity duration-300 ${over || stopped ? "opacity-0" : ""}`} aria-hidden={over || Boolean(stopped) || undefined}>
                <span className={`live-dot transition-colors duration-300 ${connection === "live" ? "text-ok" : "text-ink-soft/50"}`} aria-hidden />
                <Roll variant="fade">{connection === "live" ? t("liveNow") : t("checking")}</Roll>
              </span>
            </div>
            <p className="mt-1 text-[1.0625rem] leading-snug">
              <Words value={halted ? "shopStopped" : counter && payFirst && order.status === "new" ? "statusToPay" : order.status === "cancelled" && order.rejected ? "statusTurnedDown" : unmade && order.status === "expired" ? "statusExpiredTransfer" : STATUS_COPY[order.status]} ahead={AHEAD} gone={unmade ? undefined : NOT_MADE} say={say} testId="order-message" />
            </p>
            {stopped && over ? (
              <p className="mt-2 leading-snug" data-testid="order-stopped">
                {t("shopStopped")}
              </p>
            ) : null}
            {atTable && order.table ? (
              <p className="mt-0.5 text-ink-soft" data-testid="order-table">
                {t("eatInAt")} {order.table}
              </p>
            ) : null}
          </div>
        </div>
        {/* The bank card's reference, as it was shown while the order waited, with no account: nothing more is to be paid. */}
        <Collapse open={referred} className="-mx-3 grid-cols-1">
          {referred ? (
            <div className="pt-4">
              <div className="rounded-tile bg-accent-tint px-3 py-3" data-testid="order-reference">
                <p className="type-hint text-ink-soft">{t("bankReference")}</p>
                <p className="font-display text-2xl tracking-[0.06em] break-words tabular-nums select-all" data-testid="order-reference-value">
                  {order.bankReference}
                </p>
              </div>
            </div>
          ) : null}
        </Collapse>
        <Collapse open={callable} className="grid-cols-1">
          {callable ? (
            <div className="pt-4">
              <CallShop phone={phone} />
            </div>
          ) : null}
        </Collapse>
        {/* Still to pay at the counter: what it comes to, under the number, so the two things the counter asks for are on one
            card (DAN-219). Marked paid by the shop, its space closes and the bill below says how it was paid. */}
        <Collapse open={counter && !halted} className="-mx-3 grid-cols-1">
          {counter && !halted ? (
            <div className="pt-4">
              <p className="notice-strong flex min-h-[4.25rem] items-center justify-between gap-4 rounded-tile px-3.5 py-3" data-testid="pay-at-counter">
                <span className="min-w-0 font-semibold">{t(payFirst ? "payAtCounter" : "payAtCounterLeaving")}</span>
                <span className="shrink-0 type-figure">{formatPence(order.totalPence)}</span>
              </p>
            </div>
          ) : null}
        </Collapse>
        {step >= 0 && !halted ? <Stations step={step} labels={STEPS.map((entry) => say(entry.label))} /> : null}

        {/* About how long, where the shop's owner shows it (DAN-58): the minutes, or the queue alone
            while the shop has too few finished orders to tell. Ready, there is nothing left to wait
            for and its space closes. */}
        <Collapse open={waiting && Boolean(order.wait)} className="-mx-3 grid-cols-1">
          {waiting && order.wait ? (
            <div className="pt-4">
              {order.wait.readyBy ? <Wait wait={{ ...order.wait, readyBy: order.wait.readyBy }} locale={locale} /> : <Queue ahead={order.wait.ahead} />}
            </div>
          ) : null}
        </Collapse>
        <Collapse open={unaccepted} className="grid-cols-1">
          {unaccepted ? (
            <p className="pt-4 pb-3 type-hint text-ink-soft" data-testid="not-accepted">
              <Filled words={t("notAccepted")} parts={{ n: ACCEPTED_WITHIN_MINUTES, phone: <CallNumber phone={shop.phone} /> }} />
            </p>
          ) : null}
        </Collapse>
        {delivering ? (
          <div className={`-mx-3 tile px-3.5 py-3 ${waiting && order.wait ? "mt-2" : "mt-4"}`} data-testid="order-delivery">
            <p>
              {t("deliveringTo")} <span className="font-semibold">{order.address}</span>
            </p>
            {order.deliveryBy && !halted ? <Hint>{t(order.deliveryBy === "uber_direct" ? "deliveredByUber" : "deliveredByShop")}</Hint> : null}
          </div>
        ) : null}
      </section>

      <Collapse open={whomToAsk !== null} className="grid-cols-1">
        {whomToAsk === null ? null : (
          // Chinese breaks at its punctuation here, so the words that ask to call stay together.
          <p className="px-5 pt-3 text-center type-hint break-keep text-ink-soft [overflow-wrap:anywhere]" data-testid="order-late">
            {whomToAsk === "table" ? (
              t("orderLateTable")
            ) : (
              <>
                {t("orderLate")}
                {/* The Chinese colon has its own room. */}
                {locale === "en" ? " " : null}
                <a className="inline-flex min-h-control items-center font-medium whitespace-nowrap text-ink tabular-nums underline underline-offset-4" href={callHref(shop.phone)}>
                  {shop.phone}
                </a>
              </>
            )}
          </p>
        )}
      </Collapse>

      {/* Sent, and still on its way: the page asks whether to tell the phone when it is ready (DAN-187). */}
      {stopped ? null : <NotifyMe token={token} waiting={waiting} over={over} />}

      <Collapse open={Boolean(shop.demo) && !over} className="grid-cols-1">
        {shop.demo && !over ? (
          <div className="pt-4">
            <DemoNote />
          </div>
        ) : null}
      </Collapse>

      <Collapse open={Boolean(bank)} className="grid-cols-1">
        {bank ? (
          <div className="pt-4">
            <BankTransfer details={bank} payBy={order.payBy} changed={bankChanged(order)} />
          </div>
        ) : null}
      </Collapse>

      <GiveBack order={order} />

      {orderMore && !over ? <div className="mt-4">{orderMore}</div> : null}

      {delivering && order.status !== "cancelled" ? (
        <div className="mt-4 empty:hidden">
          <Courier courier={order.courier ?? null} />
        </div>
      ) : null}

      {/* Sent without a name or phone (DAN-165): added here, or changed, until the order is finished. */}
      {order.detailsOpen && !stopped ? (
        <div className="mt-4">
          <MyDetails order={order} token={token} onSaved={setOrder} />
        </div>
      ) : null}

      <div className="mt-4">
        {/* A stopped shop emails no bill; the phone can still save one (DAN-211, text 64). */}
        <Bill shop={stopped ? { ...shop, emailBills: false } : shop} order={order} token={token} />
      </div>

      {/* A bank transfer, or a cash delivery from before DAN-118: how it is paid, said plainly beside the bill. Paid by card or at the shop, the bill says so; still to pay at the counter, the order's card does. */}
      {((order.payment.method === "bank_transfer" && !unmade) || (order.payment.method === "at_shop" && order.payment.status === "due" && delivering)) && !(halted && order.payment.status !== "paid") ? (
        <div className="mt-4 px-5 type-hint text-ink-soft">
          <p data-testid="order-payment">
            {order.payment.method === "at_shop" ? t("payOnDelivery") : order.payment.status === "paid" ? t("paidByBank") : t("statusAwaiting")}
          </p>
          {order.payment.method === "bank_transfer" && order.payment.status === "paid" && order.bankReference ? (
            <p data-testid="order-payment-reference">
              {t("bankReference")} <span className="whitespace-nowrap">{order.bankReference}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      {/* What the shop changed since it was paid (DAN-273). */}
      <OrderChanges order={order} phone={shop.phone} />

      {/* On its way, a word on keeping the page; over, the way to order again takes its place. */}
      <Collapse open={!over} className="grid-cols-1">
        {!over ? <Hint className="px-5 pt-5 text-center">{t("keepLink")}</Hint> : null}
      </Collapse>
      <Collapse open={over && !stopped} className="grid-cols-1">
        {over && !stopped ? (
          <div className="pt-4">
            {orderMore ?? (
              <Link href={path("/")} prefetch={false} transitionTypes={BACK} className={buttonClass("accent", "w-full")}>
                {t("orderAgain")}
                <ArrowIcon />
              </Link>
            )}
          </div>
        ) : null}
      </Collapse>
    </div>
  );
}

/** How full a bar is once its stage is reached: being prepared goes on for a while, so its bar is part of the way. */
const REACHED = [1, 0.6, 1, 1];

/**
 * The order's stations (RK, 2 Dec 2026, DAN-101): its stages as bars side by
 * side, each filling as the order reaches it (DAN-191; stops on a line
 * before). They are the shop's colour on the way, and green once the order is
 * ready or done. The stage it has reached is the one in ink.
 */
function Stations({ step, labels }: { step: number; labels: string[] }) {
  const { t } = useI18n();
  const at = Math.max(0, step);
  return (
    <div className="@container mt-5">
      <ol className="grid grid-cols-4 gap-1.5" aria-label={t("stationsLabel")} data-testid="order-stations" data-station={at}>
        {labels.map((label, index) => (
          <li key={index} className="min-w-0" aria-current={index === at ? "step" : undefined}>
            <span aria-hidden className="block h-1.5 overflow-hidden rounded-[3px] bg-tint-3">
              <span
                className={`rail-fill block h-full rounded-[3px] ${at >= 2 ? "bg-ok" : "bg-accent"}`}
                style={{ transform: `translateX(${((index < at ? 1 : index === at ? REACHED[index] : 0) - 1) * 100}%)` }}
              />
            </span>
            {/* Four names side by side need the room. Without it (the smallest phone, or large text) only the stage it is at
                is named, whole, under its own bar; the last one from the right. */}
            <span
              className={`mt-2 block text-[0.8125rem] leading-tight transition-colors duration-300 ${
                index === at
                  ? `font-semibold text-ink @max-[17rem]:flex @max-[17rem]:whitespace-nowrap ${index === labels.length - 1 ? "@max-[17rem]:justify-end" : ""}`
                  : "text-ink-soft @max-[17rem]:mt-0 @max-[17rem]:h-0 @max-[17rem]:overflow-hidden"
              }`}
            >
              {label}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * The food in the order's card: its own photo (DAN-191), greyed when the
 * order will not be made. With no photo of anything in it, what is happening,
 * drawn small.
 */
function Food({ photo, status }: { photo: string | null; status: PublicOrder["status"] }) {
  const lost = status === "cancelled" || status === "rejected" || status === "expired";
  if (photo) {
    // eslint-disable-next-line @next/next/no-img-element -- sized by the cloud already
    return <img src={photo} alt="" className={`size-[4.5rem] shrink-0 rounded-row bg-accent-tint object-cover ${lost ? "opacity-60 grayscale" : ""}`} />;
  }
  if (lost || status === "awaiting_payment") return null;
  return <StageArt status={status === "new" ? "new" : "preparing"} />;
}

/**
 * Ready (DAN-89): the one thing the customer needs, at the top, in the
 * shop's colour, as on the website's demo (DAN-114). A collection order is
 * shown at the counter by its number; an eat-in one is on its way to the
 * table. It holds still: the tab's title and the phone's buzz are what call
 * from a pocket.
 */
function Ready({ number, atTable }: { number: number | null; atTable: boolean }) {
  const { t } = useI18n();
  return (
    <section className="rounded-panel bg-accent p-5 text-on-accent" role="status" data-testid="order-ready">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="type-figure">{t(atTable ? "readyTableTitle" : "readyTitle")}</p>
          <p className="mt-1 leading-snug">{atTable ? t("readyTable") : t("readyCollect").replace("{number}", number != null ? orderLabel(number) : "")}</p>
        </div>
        {!atTable && number != null ? (
          <span className="-my-2 -mr-2 grid shrink-0 place-items-center self-stretch rounded-tile bg-card px-4 py-3 font-display text-[1.75rem] leading-none tracking-[-0.02em] text-ink tabular-nums">{orderLabel(number)}</span>
        ) : null}
      </div>
    </section>
  );
}

/**
 * About how long until the order is ready (DAN-58, DAN-100): the time it
 * should be ready by and the orders before it, and beside them the minutes
 * left, said once and rolling as they go down (DAN-114, DAN-191).
 */
function Wait({ wait, locale }: { wait: OrderWait & { readyBy: string }; locale: string }) {
  const { t } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const left = Math.max(0, Date.parse(wait.readyBy) - now);
  const minutes = Math.ceil(left / 60_000);
  const ahead = wait.ahead ?? 0;
  return (
    <div className="flex min-h-[4.25rem] items-center justify-between gap-4 tile px-3.5 py-3" data-testid="order-wait">
      <p className="sr-only">
        {t("waitLabel")} {minutes} {t("waitMinutesUnit")}
      </p>
      <div className="min-w-0">
        <p className="font-semibold">
          <States
            className="words"
            align="start"
            value={minutes > 0 ? "around" : "almost"}
            states={{ around: <Figured words={t("readyAround")} mark="{time}" figure={formatTime(wait.readyBy, locale)} />, almost: t("almostReady") }}
          />
        </p>
        <Collapse open={ahead > 0} className="grid-cols-1">
          {ahead > 0 ? (
            <p className="type-hint text-ink-soft">
              <Ahead count={ahead} />
            </p>
          ) : null}
        </Collapse>
      </div>
      <p className="flex shrink-0 items-baseline gap-1.5 type-figure" aria-hidden>
        <span data-testid="wait-minutes">
          <Roll>{String(minutes)}</Roll>
        </span>
        <span className="text-xl">{t("waitMinutesUnit")}</span>
      </p>
    </div>
  );
}

/**
 * How many orders are before this one, as a sentence. Its forms (several, one
 * and, in the queue, none) are stacked in one place and hand over to each
 * other; the box holds the tallest, so nothing under it moves.
 */
function Ahead({ count, next = false }: { count: number; next?: boolean }) {
  const { t } = useI18n();
  const many = <Figured words={t("aheadMany")} mark="{n}" figure={String(Math.max(count, 2))} />;
  return next ? (
    <States className="words" align="start" value={count === 0 ? "next" : count === 1 ? "one" : "many"} states={{ many, one: t("aheadOne"), next: t("queueNext") }} />
  ) : (
    <States className="words" align="start" value={count === 1 ? "one" : "many"} states={{ many, one: t("aheadOne") }} />
  );
}

/**
 * The queue alone (DAN-58): how many orders are before this one, while the
 * shop has too few finished orders to tell the minutes.
 */
function Queue({ ahead }: { ahead: number | null }) {
  const { t } = useI18n();
  const count = ahead ?? 0;
  return (
    <div className="flex min-h-[4.25rem] items-center justify-between gap-4 tile px-3.5 py-3" data-testid="order-queue">
      <div className="min-w-0">
        <p className="type-hint text-ink-soft">{t("queueLabel")}</p>
        <p className="font-semibold">
          <Ahead count={count} next />
        </p>
      </div>
      {/* None before it, the words say it all. */}
      <p className="shrink-0 type-figure" aria-hidden>
        <Roll align="end">{count > 0 ? String(count) : ""}</Roll>
      </p>
    </div>
  );
}

/** What is happening, drawn: received (a slip with a tick), then being prepared (a bowl, its steam still). The two hand over in place. Decoration only. */
function StageArt({ status }: { status: "new" | "preparing" }) {
  return (
    <div className="grid size-[4.5rem] shrink-0 place-items-center rounded-row bg-accent-tint" aria-hidden>
      <States
        value={status}
        states={{
          new: (
            <svg viewBox="15 0 90 90" className="size-12 text-accent">
              <path d="M34 10h52v68l-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5L34 78Z" fill="currentColor" opacity="0.18" />
              <path d="M34 10h52v68l-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5L34 78Z" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinejoin="round" />
              <path className="placed-tick" d="M47 44l9 9 18-20" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" pathLength="1" />
            </svg>
          ),
          preparing: (
            <svg viewBox="10 0 100 90" className="size-12 text-accent">
              <path d="M44 30c-5-6 5-10 0-17" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity="0.7" />
              <path d="M60 26c-5-6 5-10 0-17" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity="0.7" />
              <path d="M76 30c-5-6 5-10 0-17" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity="0.7" />
              <path d="M18 44h84c0 22-18 38-42 38S18 66 18 44Z" fill="currentColor" />
              <path d="M18 44h84" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
              <ellipse cx="60" cy="44" rx="38" ry="5" fill="white" opacity="0.35" />
            </svg>
          ),
        }}
      />
    </div>
  );
}

/** The bank card's rows, in the order a bank app asks for them (DAN-163). */
const BANK_ROWS: { field: BankField; label: CopyKey; copy: CopyKey; id: string }[] = [
  { field: "name", label: "bankName", copy: "bankCopyName", id: "bank-name" },
  { field: "sortCode", label: "bankSortCode", copy: "bankCopySortCode", id: "bank-sort-code" },
  { field: "account", label: "bankAccount", copy: "bankCopyAccount", id: "bank-account" },
  { field: "amount", label: "bankAmount", copy: "bankCopyAmount", id: "bank-amount" },
  { field: "reference", label: "bankReference", copy: "bankCopyReference", id: "bank-reference" },
];

/**
 * How to pay an unpaid bank-transfer order: the shop's details, the amount
 * and the reference. Each row has its label over its value and a button that
 * copies it as a bank app wants it: the sort code as six digits, the amount
 * without the pound sign (DAN-163). Where the browser will not copy, the value
 * is selected instead. Nothing here says it is paid: the shop confirms that.
 */
function BankTransfer({ details, payBy, changed }: { details: NonNullable<PublicOrder["bankTransfer"]>; payBy: string | null; changed: boolean }) {
  const { t, locale } = useI18n();
  const [copied, setCopied] = useState<BankField | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const shown: Record<BankField, string> = {
    name: details.accountName,
    sortCode: details.sortCode,
    account: details.accountNumber,
    amount: formatPence(details.amountPence),
    reference: details.reference,
  };

  async function copy(field: BankField, id: string) {
    if (await copyToClipboard(bankCopyText(field, details), navigator.clipboard)) {
      if (timer.current) clearTimeout(timer.current);
      setCopied(field);
      timer.current = setTimeout(() => setCopied(null), 2000);
      return;
    }
    // No clipboard: select the value, ready to copy by hand.
    const value = document.querySelector(`[data-testid="${id}"]`);
    const selection = window.getSelection();
    if (!value || !selection) return;
    const range = document.createRange();
    range.selectNodeContents(value);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  return (
    <section className="card p-5" data-testid="bank-transfer" aria-labelledby="bank-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="bank-title" className="flex items-center gap-2 type-section">
          <Landmark aria-hidden className="size-6 shrink-0" strokeWidth={1.75} />
          {t("bankTitle")}
        </h2>
        {payBy ? (
          <p className="type-hint text-ink-soft" data-testid="bank-pay-by">
            {t("payBy")} {formatTime(payBy, locale)}
          </p>
        ) : null}
      </div>
      {/* Another account than the one this customer may have read (DAN-211, text 46): said above it, and read out as it comes. */}
      {changed ? (
        <Notice tone="warn" className="mt-3" data-testid="bank-changed">
          {t("bankChanged")}
        </Notice>
      ) : null}
      <dl className="mt-2">
        {BANK_ROWS.map(({ field, label, copy: copyLabel, id }) => {
          const reference = field === "reference";
          const done = copied === field;
          return (
            <div key={id} className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 ${reference ? "-mx-3 mt-1 rounded-tile bg-accent-tint px-3 py-3" : "py-2"}`}>
              <dt className="col-start-1 type-hint text-ink-soft">{t(label)}</dt>
              <dd className={`col-start-1 min-w-0 font-display tabular-nums break-words select-all ${reference ? "text-2xl tracking-[0.06em]" : "text-lg"}`} data-testid={id}>
                {shown[field]}
              </dd>
              {reference ? (
                <dd className="col-start-1 mt-1 type-hint text-ink-soft" data-testid="bank-use-reference">
                  {t("bankUseReference")}
                </dd>
              ) : null}
              <dd className={`col-start-2 row-start-1 self-center ${reference ? "row-span-3" : "row-span-2"}`}>
                <IconButton label={t(copyLabel)} onClick={() => void copy(field, id)} className={done ? "bg-ok! text-white!" : ""} data-testid={`${id}-copy`} data-copied={done ? "true" : undefined}>
                  <States value={done ? "done" : "copy"} states={{ copy: <Copy aria-hidden className="size-5" strokeWidth={2.25} />, done: <Check aria-hidden className="size-5" strokeWidth={2.25} /> }} />
                </IconButton>
              </dd>
            </div>
          );
        })}
      </dl>
      <p role="status" className="sr-only" data-testid="bank-copied">
        {copied ? t("bankCopied") : ""}
      </p>
      <Notice className="mt-4" data-testid="bank-not-confirmed">
        {t("bankNotConfirmed")}
      </Notice>
    </section>
  );
}

const COURIER_COPY: Partial<Record<string, CopyKey>> = {
  pending: "courierBooked",
  pickup: "courierToShop",
  pickup_complete: "courierWithFood",
  dropoff: "courierWithFood",
  delivered: "courierDelivered",
};

/** The Uber courier bringing the order: where it has got to, and Uber's live map. */
function Courier({ courier }: { courier: PublicOrder["courier"] }) {
  const { t, locale } = useI18n();
  const say = courier ? COURIER_COPY[courier.status] : undefined;
  if (!courier || !say) return null;
  const moving = courier.status !== "delivered";
  const arrives = moving && courier.dropoffEta ? formatTime(courier.dropoffEta, locale) : null;
  // Each of its sentences, as they take each other's place (DAN-303). Only the time in one changes by itself.
  const said = (key: CopyKey) => (
    <>
      {t(key)}
      {key !== "courierDelivered" && arrives ? (
        <>
          {gap(locale)}
          <Figured words={t("courierArrives")} mark="{time}" figure={arrives} />
        </>
      ) : null}
    </>
  );
  return (
    <section className="card p-5" data-testid="order-courier">
      <h2 className="type-section">{t("courierTitle")}</h2>
      <p className="mt-1" data-testid="courier-status">
        <States
          className="words"
          align="start"
          value={say}
          states={Object.fromEntries(Object.values(COURIER_COPY).map((key) => [key!, said(key!)])) as Record<CopyKey, React.ReactNode>}
        />
      </p>
      {moving && courier.trackingUrl.startsWith("https://") ? (
        <a href={courier.trackingUrl} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex min-h-control items-center font-medium text-ink underline underline-offset-4" data-testid="courier-track">
          {t("courierTrack")}
        </a>
      ) : null}
    </section>
  );
}

