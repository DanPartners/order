"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { count, lines, total } from "@/lib/basket";
import { billNext, numberOnBill } from "@/lib/bill";
import { clearAnswers, holdAnswers, sentAs, setAnswer, useAnswer } from "@/lib/checkout-answers";
import { waysAreAsked, waysShown } from "@/lib/give-up";
import { askUntilPaid, followOrder } from "@/lib/follow";
import { formatPence, orderLabel, primaryName, signedPence } from "@/lib/format";
import { errorKey, useI18n } from "@/lib/i18n";
import { handOver } from "@/lib/placed";
import { sitePath } from "@/lib/site";
import { withSum } from "@/lib/order-button";
import { promoRate } from "@/lib/promo";
import { liftSlip } from "@/lib/slip";
import { deliveryFeeFor, offerFor, type Way } from "@/lib/ordering";
import type { Menu, PayWith, PublicOrder, Shop } from "@/lib/types";
import { backToStep, clearStep, goToStep, isStepName, putDown, replaceStep, useStepName } from "@/lib/use-checkout-step";
import { goingBackItself, onceArrived } from "@/lib/history-back";
import { useGiveUp } from "@/lib/use-give-up";
import { prefersStill } from "@/lib/use-media";
import { rememberSitting } from "@/lib/sitting";
import { dropClosedTableFromAddress, tableWords, useSeat, useTableClosed } from "@/lib/table";
import { guestLabel, sameGuest, useCartProblem } from "@/lib/table-cart";
import { useOrderBasket } from "@/lib/use-order-basket";
import { useOver } from "@/lib/use-over";
import { reloadShop } from "@/lib/use-shop";
import { Collapse } from "@/stageshow/kit/motion/Collapse";
import { Roll } from "@/stageshow/kit/motion/Roll";
import { States } from "@/stageshow/kit/motion/States";
import { BillButton, BillFoot } from "./bill-foot";
import type { CardState } from "./card-payment";
import { Checkout } from "./checkout";
import { NoAnswer } from "./no-answer";
import { FORWARD } from "./page-transition";
import { PayStep } from "./pay";
import { TablePaymentBack } from "./table-payment-back";
import { DownIcon } from "./ui";

/**
 * The paper bill (RK, 2 Dec 2026, DAN-101). The basket is a bill: on a phone
 * it peeks from the bottom of the menu with the count and the total, slides
 * up with a drag or opens with a tap, and the checkout happens on it, one
 * section at a time. On a wide screen it sits beside the menu, always up.
 *
 * When the order is placed the bill takes it: a card order is paid on it,
 * then a PAID stamp lands (SENT, for pay at the shop) and the bill lifts up
 * and away, which means it has gone to the shop, with the order's own page
 * already under it (`liftSlip`, DAN-114). The bill is not a modal dialog, so
 * Stripe's 3-D Secure window can appear above it.
 *
 * What is added is printed on the bill, as on the website's demo (DAN-114):
 * "+ 1 × name" for a moment, and the count rolls. The total is said once: on
 * the peeking bill, and at the foot of the open one. The head says once whose
 * bill it is and how far it has gone (DAN-191).
 */

/** Whether the bill is up: the address names a step of the checkout. */
export function useBillOpen(): boolean {
  return isStepName(useStepName());
}

/**
 * An order placed from the bill. `table`: the phone's table token, when it was the table's shared cart (DAN-145).
 * `here`: it is being paid on the checkout's last step, in the card form there (Stripe's, DAN-242, or Square's, DAN-218), which stays up until it is.
 * It has what the order was sent from, as the basket is empty by then, and the checkout can be drawn again meanwhile: the tablet was turned (DAN-211, text 28).
 */
export type Placed = { token: string; order: PublicOrder; table?: string; here?: SentFrom };
type SentFrom = Pick<ReturnType<typeof useOrderBasket>, "basket" | "table"> & { way: Way; payWays: PayWith[] };

export function BillSheet({ shop, menu, wide, startOpen = false }: { shop: Shop; menu: Menu; wide: boolean; startOpen?: boolean }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  // At a table, the table's shared cart (DAN-136); anywhere else, this phone's own basket.
  const { basket, table } = useOrderBasket();
  const you = table?.cart?.you ?? null;
  // Another guest is paying for the table's cart (DAN-145): the bill says who, even peeking under the menu.
  const payingBy = table?.cart?.paying && table.cart.sending && !sameGuest(table.cart.sending, you) ? table.cart.sending : null;
  // At a table the shop's cart is what is sent: the bill has every dish of it, whatever this phone's menu says (DAN-261).
  const held = table !== null;
  const rows = lines(basket, menu.items, menu.addons, held);
  // One that the menu cannot draw is counted all the same: the bill is up, and says so.
  const items = held ? basket.reduce((sum, entry) => sum + entry.qty, 0) : count(rows);
  // Where the shop has add-ons the bill is the shop's to work out, at the checkout: no figure here that could be wrong.
  // Nor where a dish of the table's cart cannot be drawn.
  const food = menu.addons.length === 0 && !(held && rows.length < basket.length) ? total(rows) : null;
  // A delivery's fee is in the figure (DAN-286): from the first item where the shop only delivers, as nobody can leave it
  // out, and once delivery is chosen where there is a choice. A courier's price is not known before the address is.
  const seat = useSeat();
  const [chosenWay] = useAnswer("way");
  const { ways } = offerFor(shop.ordering, seat?.name ?? null, seat?.status === "paying");
  const delivered = ways.includes("delivery") && (ways.length === 1 || chosenWay === "delivery");
  const fee = delivered && food ? (deliveryFeeFor(shop.ordering, null, food) ?? 0) : 0;
  const sum = food === null ? null : food + fee;
  // The cart has a dish that this page's menu cannot draw, or calls sold out or not served: the menu is older than the
  // cart, and is read again, once for each cart the shop gives (DAN-261).
  const behind = held && (rows.length < basket.length || rows.some((line) => line.item.soldOut || line.item.notServed));
  const version = table?.cart?.version;
  useEffect(() => {
    if (behind) void reloadShop();
  }, [behind, version]);
  const named = useStepName();
  const [placed, setPlaced] = useState<Placed | null>(null);
  const [stamp, setStamp] = useState<"paid" | "sent" | null>(null);
  // The order was ended while the bill waited for it: its page opens with no stamp (DAN-276).
  const [ended, setEnded] = useState(false);
  // The card payment's time ran out (the shop said so): at a table, the cart is back on the bill (DAN-145).
  const [lapsed, setLapsed] = useState(false);
  // The card has been taken, and the shop's word that it has the order is still to come. And whether nobody has given it for ten seconds (DAN-259).
  const [taken, setTaken] = useState(false);
  const [noAnswer, setNoAnswer] = useState(false);
  // Stamped and on its way to the order's page: it stays up until that page has taken its place.
  const [leaving, setLeaving] = useState(false);
  // The order as the shop last gave it: what its own page starts from.
  const latest = useRef<PublicOrder | null>(null);
  // And its number as the shop last gave it, for the bill's head: a card order has one only once it is paid (DAN-211, text 78).
  const [number, setNumber] = useState<number | null>(null);
  // Each checkout is its own: one left with a payment not made (the bill closed, or a table's payment given up) is not carried into the next.
  const [visit, setVisit] = useState(0);
  // The order was refused for what an earlier one of this phone's may hold: that stays to be read, though the only dish
  // went with it (DAN-211, text 05).
  const [saying, setSaying] = useState(false);
  // A payment is going through at Stripe or Square. Kept here: a turned tablet draws the checkout anew meanwhile.
  const [goingThrough, setGoingThrough] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const slip = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // On a phone, what there is to say is up only while the bill is: put down and then emptied, no bar stays for it.
  const has = items > 0 || placed !== null || (saying && (wide || isStepName(named)));
  const onlySaying = saying && items === 0 && placed === null;
  const state = !has ? "away" : wide || leaving || isStepName(named) ? "open" : "peek";
  const opened = useRef(false);

  // `/checkout` opens the bill, at its first step unless the address names another.
  useEffect(() => {
    if (!startOpen || opened.current) return;
    opened.current = true;
    if (!isStepName(named)) replaceStep("order");
  }, [startOpen, named]);

  // Up only to say why: one press of the phone's Back is enough to be done with it, however many steps led there.
  useEffect(() => {
    if (wide || !onlySaying) return;
    const popped = () => {
      if (!goingBackItself()) setSaying(false);
    };
    window.addEventListener("popstate", popped);
    return () => window.removeEventListener("popstate", popped);
  }, [wide, onlySaying]);

  // Come to from an order's page that has just given its order up (DAN-211, text 05): the bill comes up as from the menu,
  // and the checkout takes it on to the ways to pay. Put down before that, it is left where the customer put it.
  const toWays = useRef<"unasked" | "asked" | "up">("unasked");
  useEffect(() => {
    if (!waysAreAsked()) return;
    if (!has || (toWays.current === "up" && !isStepName(named))) waysShown();
    else if (isStepName(named)) toWays.current = "up";
    else if (toWays.current === "unasked") {
      toWays.current = "asked";
      goToStep("order");
    }
  }, [has, named]);

  // Nothing left on the bill and nothing placed: it goes down, and its step leaves the address, beside the menu too
  // (DAN-276). There, at a table, not before the shared cart has been read: until then nobody knows it is empty.
  const unread = wide && table !== null && table.cart === null;
  useEffect(() => {
    if (!has && !unread && isStepName(named)) putDown();
  }, [has, unread, named]);

  const openBill = () => goToStep("order");
  const closeBill = useCallback(() => {
    // A card payment left for later is paid from the order's own page; the menu leads back to it.
    setPlaced(null);
    setTaken(false);
    setSaying(false);
    setGoingThrough(false);
    // Once an order is placed, the next checkout has a card form of its own, and says nothing of what was typed in this one.
    if (placed) {
      setAnswer("cardTyped", false);
      setVisit((n) => n + 1);
    }
    putDown();
  }, [placed, setSaying, setGoingThrough]);

  // Up on a phone: the menu under it stays where it is, and Escape closes it (the wallet's sheet takes its own Escape).
  useEffect(() => {
    if (wide || state !== "open") return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector('[data-testid="wallet-sheet"]')) closeBill();
    };
    window.addEventListener("keydown", key);
    const root = document.documentElement;
    const was = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", key);
      root.style.overflow = was;
    };
  }, [wide, state, closeBill]);

  // It has the page to itself then, and the keyboard: on the bill as a whole, so that its name is read out and the next stop is its first control.
  const over = !wide && state === "open";
  useOver(sheet, over, () => sheet.current?.querySelector<HTMLElement>('[data-testid="basket-bar"]'));
  useEffect(() => {
    if (over) sheet.current?.focus({ preventScroll: true });
  }, [over]);

  const onPlaced = useCallback((next: Placed) => {
    sentAs(next.token);
    setPlaced(next);
    setNumber(next.order.number);
    setLapsed(false);
    setTaken(false);
    setEnded(false);
    // Paid in person, it is with the shop already: stamped SENT. So is a bank transfer: its bank details are on the
    // order's own page, and the shop marks it paid when the money arrives. A card order waits for its payment, on the bill;
    // a demo shop's was paid before it was sent (DAN-110), and is stamped PAID at once.
    // A free order (DAN-67) had nothing to pay: it is sent, not paid.
    // Sent before, and ended by the shop since (a second press finds the order it already has): no stamp (DAN-276).
    const action = billNext(next.order);
    if (action === "page") setEnded(true);
    // Its time to pay ran out: it never reached the shop, so it is not stamped as sent.
    else if (action === "lapse") setLapsed(true);
    else if (next.order.payment.free) setStamp("sent");
    else if (next.order.payment.status === "paid") setStamp("paid");
    else if (next.order.status !== "awaiting_payment" || next.order.payment.method === "bank_transfer") setStamp("sent");
  }, []);

  // What the customer typed stays on the bill while that shows their order, and goes once the order has gone to the shop (DAN-211, text 28).
  // One the shop has turned down or cancelled had gone to it too, and has no stamp: a tick given for it never stands for the next (DAN-276).
  useEffect(() => (placed ? holdAnswers() : undefined), [placed]);
  useEffect(() => {
    if (stamp || ended) clearAnswers();
  }, [stamp, ended]);

  // A card order on the bill: the shop says when it has the payment, on the order's live channel or when it is asked (DAN-259).
  useEffect(() => {
    if (!placed || placed.order.status !== "awaiting_payment") return;
    const stop = followOrder(
      placed.token,
      {
        onData: ({ order }) => {
          latest.current = order;
          setNumber(order.number);
          const next = billNext(order);
          if (next === "lapse") setLapsed(true);
          // Paid and on its way, however far the shop has got with it since.
          else if (next === "stamp") setStamp("paid");
          else if (next === "page") setEnded(true);
        },
        onNoAnswer: setNoAnswer,
      },
      { known: placed.order },
    );
    return () => {
      stop();
      setNoAnswer(false);
    };
  }, [placed]);

  // Stripe or Square has the payment: the shop is asked until it has the order, and the bill is stamped.
  const onTaken = useCallback((token: string) => {
    setTaken(true);
    askUntilPaid(token);
  }, []);
  // Said only once it is paid: until then nothing on the bill waits for the shop.
  const unheard = taken && noAnswer && !stamp;

  // At a table, the guest paying gave the payment up (DAN-145): the table's cart is as it was, on the bill's first page.
  const backToBill = useCallback(() => {
    setPlaced(null);
    setVisit((n) => n + 1);
    setLapsed(false);
    setTaken(false);
    setAnswer("cardTyped", false);
    replaceStep("order");
  }, []);
  // Going back found the payment had gone through: stamped, as if paid here.
  const paidAfterAll = useCallback((order: PublicOrder | null) => {
    if (order) {
      latest.current = order;
      setNumber(order.number);
    }
    if (order && billNext(order) === "page") setEnded(true);
    else setStamp("paid");
  }, []);

  // Given up to pay another way (DAN-211, text 05): back to the ways to pay, on the same checkout, so that nothing typed or
  // ticked is lost. The address goes there first, while the bill still shows the order.
  const backToWays = useCallback(
    (done: () => void) => {
      backToStep("check", false, !wide);
      onceArrived(() => {
        setPlaced(null);
        setLapsed(false);
        setTaken(false);
        done();
      });
    },
    [wide],
  );
  // Giving it up found it with the shop, with nothing to stop: its own page shows it as it is.
  const showPlaced = useCallback((order: PublicOrder) => {
    latest.current = order;
    setNumber(order.number);
    if (billNext(order) === "page") setEnded(true);
    else setStamp(order.payment.status === "paid" ? "paid" : "sent");
  }, []);
  const wayBack = useGiveUp({ placed, lapsed, onBack: backToWays, onShow: showPlaced, onTaken });

  // A table order that has gone to the shop: its dishes can be ordered again during this sitting.
  useEffect(() => {
    if (!stamp || !placed?.table) return;
    rememberSitting(placed.table, placed.order.lines);
  }, [stamp, placed]);

  // The order's page is fetched while the bill still waits for its payment, its files with it (DAN-276): a line that
  // breaks as the bill is stamped then leaves the customer nothing to fetch from this site.
  const sent = placed?.token;
  useEffect(() => {
    if (sent) router.prefetch(sitePath(`/order/${sent}`), { kind: "full" } as Parameters<typeof router.prefetch>[1]);
  }, [sent, router]);

  // Stamped: a moment to see it. Then the order's own page comes in under the bill, with the order as it is now, and the
  // bill lifts off it. Where motion is reduced the page simply follows. An order that was ended has no stamp to see.
  useEffect(() => {
    if ((!stamp && !ended) || !placed) return;
    const still = prefersStill();
    const go = window.setTimeout(
      () =>
        // Not while the browser is still on its way back over the bill's steps: a bill put down as its basket emptied
        // does that, and the arrival would take the order's page away again. With no stamp there is no second of waiting
        // in which it arrives first (DAN-276).
        onceArrived(() => {
          const order = latest.current ?? placed.order;
          handOver(placed.token, order);
          const paper = wide ? slip.current : sheet.current;
          if (!still && paper) liftSlip(paper, wide ? null : dim.current);
          setLeaving(true);
          clearStep();
          router.push(sitePath(`/order/${placed.token}`), { transitionTypes: FORWARD });
        }),
      !stamp ? 0 : still ? 700 : 1000,
    );
    return () => window.clearTimeout(go);
  }, [stamp, ended, placed, router, wide]);

  // What was just added, printed on the bill for a moment. The words stay while they fade. At a table, what another guest
  // added says who (DAN-136).
  const [seen, setSeen] = useState(basket);
  const [ticker, setTicker] = useState<{ text: string; id: number; on: boolean; alert?: boolean } | null>(null);
  // The table closed under the phone, or the guest has since asked for collection (DAN-274). The checkout after it is a
  // new one, which says nothing of the table's; and the phone's own dishes coming back are not said to be added.
  const closed = useTableClosed();
  const [wasClosed, setWasClosed] = useState(closed);
  if (wasClosed !== closed) {
    setWasClosed(closed);
    setSeen(basket);
    if (closed && !placed) setVisit((n) => n + 1);
  }
  // Closed, the bill is put away and the page goes to the top of the menu, where the words are. A card payment that
  // waits on the bill stays: it can still be paid, and "Back to the bill" leaves it.
  const paying = placed !== null;
  useEffect(() => {
    if (!closed || paying) return;
    putDown();
    // Once the browser is back where the bill was opened from: it would be scrolled there as it was.
    onceArrived(() => {
      dropClosedTableFromAddress();
      window.scrollTo({ top: 0, behavior: "instant" });
    });
  }, [closed, paying]);
  if (seen !== basket) {
    const before = new Map(lines(seen, menu.items, menu.addons, held).map((line) => [line.key, line.qty]));
    const grew = rows.find((line) => line.qty > (before.get(line.key) ?? 0));
    setSeen(basket);
    if (grew && wasClosed === closed) {
      const by = grew.entry.by && !sameGuest(grew.entry.by, you) ? ` · ${guestLabel(grew.entry.by, t("guestN"))}` : "";
      setTicker({ text: `+ ${grew.qty - (before.get(grew.key) ?? 0)}\u00a0×\u00a0${primaryName(grew.item.nameEn, grew.item.nameZh, locale)}${by}`, id: (ticker?.id ?? 0) + 1, on: true });
    }
  }
  // A change to the table's cart that did not take: said in the same place, a little longer.
  const problem = useCartProblem();
  const [told, setTold] = useState<number | null>(null);
  if (problem && problem.id !== told) {
    setTold(problem.id);
    setTicker({ text: t(problem.code === "cart_changed" ? "cartChangedRetry" : tableWords(errorKey(problem.code), true)), id: (ticker?.id ?? 0) + 1, on: true, alert: true });
  }
  // What did not take is said whole, on as many lines as it takes, and the bar is as tall as that while it is said (DAN-211, text 29).
  const whole = Boolean(ticker?.on && ticker.alert);
  const tick = ticker?.on ? ticker.id : null;
  useEffect(() => {
    if (tick === null) return;
    const timer = window.setTimeout(() => setTicker((now) => (now && now.id === tick ? { ...now, on: false } : now)), ticker?.alert ? 4500 : 1900);
    return () => window.clearTimeout(timer);
  }, [tick, ticker?.alert]);

  // Beside the menu the bill is as tall as the screen has room for below it, so its foot (the total, the way on) is
  // never under the screen's edge: at the top of the page the bill starts lower than it sits once the page is scrolled.
  useEffect(() => {
    const element = panel.current;
    if (!wide || !element) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      element.style.setProperty("--bill-room", `${Math.max(280, window.innerHeight - Math.max(element.getBoundingClientRect().top, 0) - 24)}px`);
    };
    const ask = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", ask, { passive: true });
    window.addEventListener("resize", ask);
    const page = new ResizeObserver(ask);
    page.observe(document.body);
    return () => {
      window.removeEventListener("scroll", ask);
      window.removeEventListener("resize", ask);
      page.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [wide]);

  // Beside the menu, what the bill holds changes its height: empty, an order, each step of the checkout, a placed one.
  // It eases to the new height, so its foot travels to its place and the menu's column is never jolted.
  const holds = placed ? "placed" : items > 0 ? "order" : "empty";
  const height = useRef(0);
  useLayoutEffect(() => {
    const element = panel.current;
    if (!wide || !element) return;
    const from = height.current;
    const to = element.offsetHeight;
    if (!from || Math.abs(from - to) < 2 || prefersStill()) return;
    height.current = to;
    element.style.overflow = "hidden";
    const moving = element.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 320, easing: "cubic-bezier(0.45, 0, 0.2, 1)" });
    const settle = () => {
      element.style.overflow = "";
    };
    moving.addEventListener("finish", settle);
    moving.addEventListener("cancel", settle);
    return () => moving.cancel();
  }, [holds, named, wide]);
  // The height it has at rest, however it came by it (a line added, the fee's row opening), is where the next change starts from.
  useEffect(() => {
    const element = panel.current;
    if (!wide || !element) return;
    const rest = new ResizeObserver(() => {
      if (element.getAnimations().length === 0) height.current = element.offsetHeight;
    });
    rest.observe(element);
    return () => rest.disconnect();
  }, [wide]);

  // Drag the bill up to open it, down to close it; a tap opens it.
  const drag = useRef<{ startY: number; startT: number; from: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const peekHeight = () => (handle.current?.offsetHeight ?? 72) + 6;
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (wide || state !== "peek") {
      root.style.setProperty("--bill-peek", "0px");
      return () => root.style.removeProperty("--bill-peek");
    }
    const apply = () => root.style.setProperty("--bill-peek", `${peekHeight()}px`);
    apply();
    const watch = handle.current ? new ResizeObserver(apply) : null;
    if (handle.current) watch?.observe(handle.current);
    return () => {
      watch?.disconnect();
      root.style.removeProperty("--bill-peek");
    };
  }, [wide, state, items, ticker?.on]);
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (wide || (state !== "open" && state !== "peek") || stamp) return;
    const height = sheet.current?.offsetHeight ?? 0;
    drag.current = { startY: event.clientY, startT: performance.now(), from: state === "open" ? 0 : height - peekHeight(), moved: false };
    dragged.current = false;
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const now = drag.current;
    const element = sheet.current;
    if (!now || !element) return;
    const dy = event.clientY - now.startY;
    if (!now.moved && Math.abs(dy) < 6) return;
    // Held only once it is a drag: a tap must reach the button under the finger as a click.
    if (!now.moved) event.currentTarget.setPointerCapture(event.pointerId);
    now.moved = true;
    const y = Math.min(Math.max(now.from + dy, 0), element.offsetHeight - peekHeight());
    element.style.transition = "none";
    element.style.transform = `translateY(${y}px)`;
  };
  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const now = drag.current;
    const element = sheet.current;
    drag.current = null;
    if (!now || !element || !now.moved) return;
    dragged.current = true;
    const dy = event.clientY - now.startY;
    const speed = dy / Math.max(1, performance.now() - now.startT);
    const travel = element.offsetHeight - peekHeight();
    const wantOpen = speed < -0.35 ? true : speed > 0.35 ? false : now.from + dy < travel / 2;
    if (wantOpen && state !== "open") openBill();
    if (!wantOpen && state === "open") closeBill();
    // Let go once the bill knows where it is going, so it carries on from under the finger.
    window.requestAnimationFrame(() => {
      element.style.transition = "";
      element.style.transform = "";
    });
  };

  // Once placed, the basket is empty: the bill says what was placed.
  const billItems = placed ? placed.order.lines.reduce((sum, line) => sum + line.qty, 0) : items;
  const billSum = placed ? placed.order.totalPence : sum;
  const counted = `${billItems} ${t(billItems === 1 ? "item" : "items")}`;
  const label = `${t("yourBill")} · ${counted}`;
  const peekHint = !placed && fee > 0 ? t("billWithDelivery").replace("{amount}", formatPence(fee)) : t("billPeekHint");
  // Whose bill it is, and that it is not sent yet, or its number once it is (DAN-211, text 78): awaited only while a payment
  // is. An empty bill is only the shop's. Where the two do not fit, it is the shop's name that is cut.
  const given = placed ? numberOnBill({ ...placed.order, number }, stamp === "paid") : null;
  const stands = placed ? (given === "awaited" ? t("awaitingNumber") : given === null ? "" : `${t("billOrder")} ${orderLabel(given)}`) : items > 0 ? t("billNotSent") : "";
  const about = (
    <span className="flex min-w-0" data-testid="bill-about">
      <span className="truncate">{primaryName(shop.name, shop.nameZh, locale)}</span>
      {stands ? <span className="shrink-0 whitespace-pre"> · {stands}</span> : null}
    </span>
  );
  // The bill's name and how much is on it; under it, what was just added, in place of the hint. With `total`, what it comes to: the peeking bill only.
  const summary = (total: boolean) => (
    <span className="flex w-full items-center justify-between gap-3">
      <span className="min-w-0 flex-1">
        <span className={`block font-display leading-tight ${total ? "text-[1.0625rem]" : "text-lg"}`}>
          {t("yourBill")}
          {/* An empty bill says so once, in its body. */}
          {billItems > 0 ? (
            <>
              {" · "}
              <Roll className="tabular-nums">{counted}</Roll>
            </>
          ) : null}
        </span>
        <span className={`block type-hint text-ink-soft ${total ? (whole ? "min-h-4" : "h-4") : whole ? "mt-0.5 min-h-5" : "mt-0.5 h-5"}`}>
          <States
            className="fill"
            align="start"
            value={ticker?.on ? "added" : "hint"}
            states={{
              hint: payingBy ? (
                <span className="block truncate font-medium text-ink" data-testid="bill-paying-by">
                  {t("cartPayingBy").replace("{name}", guestLabel(payingBy, t("guestN")))}
                </span>
              ) : (
                total ? <span className="block truncate">{peekHint}</span> : about
              ),
              added: (
                <span key={ticker?.id} className={`ticker block font-medium ${whole ? "" : "truncate"} ${ticker?.alert ? "text-bad-ink" : "text-accent-ink"}`} data-whole={whole || undefined} role={ticker?.alert ? "alert" : undefined} data-testid={ticker?.alert ? "cart-problem" : "bill-ticker"}>
                  {ticker?.text}
                </span>
              ),
            }}
          />
        </span>
      </span>
      {total && billSum !== null ? (
        <span className="shrink-0 font-display text-2xl tracking-[-0.02em] tabular-nums" data-testid="basket-total">
          <Roll>{formatPence(billSum)}</Roll>
        </span>
      ) : null}
    </span>
  );
  const body = placed && !placed.here ? (
    <PayingView shop={shop} placed={placed} stamp={stamp} lapsed={lapsed} taken={taken} unheard={unheard} onTaken={onTaken} onBack={backToBill} onPaidAfterAll={paidAfterAll} />
  ) : (
    <Checkout
      key={visit}
      shop={shop}
      menu={menu}
      bill={{ open: state === "open", over: !wide, seen: wide || state === "open", scroller, onPlaced, placed, stamp, lapsed, taken, unheard, onTaken, onBack: backToBill, onPaidAfterAll: paidAfterAll, wayBack, onSaying: setSaying, goingThrough, onGoingThrough: setGoingThrough }}
    />
  );
  const stamped = stamp ? (
    <div className="bill-stamp" data-kind={stamp} data-testid="bill-stamp" role="status">
      {t(stamp === "paid" ? "stampPaid" : "stampSent")}
    </div>
  ) : null;

  if (wide) {
    return (
      // Level with the tabs beside it, before the page scrolls and after.
      <aside className="sticky top-[calc(var(--site-bar,4.5rem)+0.5rem)] mt-2" aria-label={t("yourBill")}>
        <div ref={slip} style={{ filter: "var(--slip-shadow)" }} data-testid="bill" data-bill-state={placed ? "paying" : "open"}>
          <div ref={panel} className="torn-foot relative flex max-h-[var(--bill-room,calc(100dvh-6.5rem))] flex-col bg-slip text-slip-ink">
            <div ref={handle} className="px-5" data-testid={items > 0 && !placed ? "basket-bar" : undefined}>
              {summary(false)}
              <div aria-hidden className="bill-rule mt-3.5" />
            </div>
            {body}
            {stamped}
          </div>
        </div>
      </aside>
    );
  }

  const up = state === "open";
  return (
    <>
      <div ref={dim} className="bill-dim fixed inset-0 z-30 bg-black/40" data-on={state === "open" || undefined} onClick={stamp ? undefined : closeBill} aria-hidden />
      <div
        ref={sheet}
        className="bill-sheet"
        tabIndex={-1}
        data-state={state}
        data-bottom-bar={state === "peek" || undefined}
        inert={state === "away" || undefined}
        role={state === "open" ? "dialog" : undefined}
        aria-modal={state === "open" || undefined}
        aria-label={t("yourBill")}
        data-testid="bill"
        data-bill-state={placed ? "paying" : state}
      >
        <div className="torn-top relative flex h-full flex-col bg-slip text-slip-ink">
          <div ref={handle} className="touch-none px-clear-5 pb-1.5 select-none" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
            <span aria-hidden className="mx-auto mb-1.5 block h-1.5 w-11 rounded-full bg-slip-ink/20" />
            {/* Peeking, it is one button that says what is on it; up, its name and the way down. The two hand over in one place as the bill moves. */}
            <States
              className="fill"
              align="start"
              value={up ? "up" : "peek"}
              states={{
                peek: (
                  <span className="block" inert={up || undefined}>
                    <button
                      type="button"
                      className="relative block w-full cursor-pointer text-left after:transition-colors after:duration-150 active:after:bg-tint-2 active:after:duration-75 after:absolute after:-inset-x-5 after:-top-3 after:-bottom-2"
                      aria-expanded={false}
                      aria-label={[label, payingBy ? t("cartPayingBy").replace("{name}", guestLabel(payingBy, t("guestN"))) : peekHint, billSum === null ? "" : formatPence(billSum)].filter(Boolean).join(", ")}
                      onClick={() => {
                        // A drag that ended here is not a tap.
                        if (dragged.current) {
                          dragged.current = false;
                          return;
                        }
                        openBill();
                      }}
                      data-testid={has && !placed && !up ? "basket-bar" : undefined}
                    >
                      {summary(true)}
                    </button>
                  </span>
                ),
                up: (
                  <span className="flex min-h-control items-center justify-between gap-3" inert={!up || undefined}>
                    <span className="min-w-0">
                      <span className="block font-display text-lg leading-tight">{t("yourBill")}</span>
                      <span className="mt-0.5 block type-hint text-ink-soft">{about}</span>
                    </span>
                    {stamp ? null : (
                      <button type="button" aria-label={t("closeBill")} className="press grid size-control shrink-0 cursor-pointer place-items-center rounded-full bg-ink text-paper hover:bg-ink-deep" onClick={closeBill} data-testid="bill-close">
                        <DownIcon />
                      </button>
                    )}
                  </span>
                ),
              }}
            />
          </div>
          <div className="bill-body flex min-h-0 flex-1 flex-col">
            <div aria-hidden className="bill-rule mx-clear-5 mt-1.5 shrink-0" />
            {body}
          </div>
          {stamped}
        </div>
      </div>
    </>
  );
}

/**
 * The bill once the order is placed: what it is for. A card order is paid on
 * the checkout's own last step instead (DAN-242, DAN-218), and comes here to
 * be paid only when the shop's cards moved between Stripe and Square while
 * the page was open. Its foot is the checkout's, carried on (DAN-114): the
 * total, and the one button, which is "Pay" for a card still to be paid,
 * turns to a spinner while the card is taken, and to "Paid" on green once it
 * has; an order sent to be paid another way says "Sent". Then the bill is
 * stamped and sent up. A demo shop's card order was paid before it was sent
 * (DAN-110), so it has no way to pay here.
 *
 * At a table (DAN-145), the table's cart waits for the payment, and the
 * guest paying can go back to the bill instead: the shop cancels the
 * payment and the cart is as it was on every phone. If it went through
 * after all, it is stamped paid. A payment not made in time (5 minutes)
 * lapses and says so: back to the bill from there.
 */
function PayingView({
  shop,
  placed,
  stamp,
  lapsed,
  taken,
  unheard,
  onTaken,
  onBack,
  onPaidAfterAll,
}: {
  shop: Shop;
  placed: Placed;
  stamp: "paid" | "sent" | null;
  lapsed: boolean;
  /** The payment has been taken: the button keeps turning until the shop's word comes back and the bill is stamped. */
  taken: boolean;
  /** It has been taken, and nobody has said for ten seconds how the order stands (DAN-259). */
  unheard: boolean;
  onTaken: (token: string) => void;
  onBack: () => void;
  onPaidAfterAll: (order: PublicOrder | null) => void;
}) {
  const { t, locale } = useI18n();
  const { order, token, table } = placed;
  const toPay = order.status === "awaiting_payment" && order.payment.method === "card";
  const timeUp = Boolean(table) && lapsed && !stamp;
  const formId = useId();
  const [card, setCard] = useState<CardState>({ ready: false, paying: false });
  // The button arrives as the checkout's left it, turning; its next state hands over from that a frame on.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setSettled(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);
  const state = !settled ? "busy" : stamp ? "done" : toPay && card.ready && !card.paying && !taken ? "idle" : "busy";
  return (
    <>
      <div className="arrive min-h-0 flex-1 overflow-y-auto overscroll-contain px-clear-5 pb-5" data-testid="bill-paying">
        <ul className="pt-1.5">
          {order.lines.map((line, at) => (
            <li key={at} className="flex items-start justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="font-semibold">
                  <span className="font-display tabular-nums">{line.qty} ×</span> {primaryName(line.nameEn, line.nameZh, locale)}
                </span>
                {line.options?.length ? <span className="block type-hint text-ink-soft">{line.options.map((option) => primaryName(option.nameEn, option.nameZh, locale)).join(" · ")}</span> : null}
              </span>
              <span className="shrink-0 font-display tabular-nums">{formatPence(line.totalPence ?? line.unitPricePence * line.qty)}</span>
            </li>
          ))}
          {/* The rest of the bill, as on the order's own page, so the lines add up to the total: the shop's charges and
              discounts, the promo code (DAN-67) and the delivery fee. */}
          {[
            ...(order.addons ?? []).map((addon) => ({ key: `addon-${addon.id}`, label: primaryName(addon.nameEn, addon.nameZh, locale), rate: "", amount: signedPence(addon.amountPence) })),
            ...(order.promo ? [{ key: "promo", label: t("promoLine").replace("{code}", order.promo.code), rate: promoRate(order.promo), amount: signedPence(order.promo.amountPence) }] : []),
            ...(order.deliveryFeePence ? [{ key: "fee", label: t("deliveryFee"), rate: "", amount: formatPence(order.deliveryFeePence) }] : []),
          ].map((row) => (
            <li key={row.key} className="flex items-start justify-between gap-3 py-2" data-testid={`bill-paying-${row.key}`}>
              <span className="min-w-0">
                {row.label}
                {row.rate ? <span className="ml-2 type-hint text-ink-soft">{row.rate}</span> : null}
              </span>
              <span className="shrink-0 font-display tabular-nums">{row.amount}</span>
            </li>
          ))}
        </ul>
        {/* Only a card order still to be paid has a way to pay here: a bank transfer's details are on the order's own page, and an order paid at the shop is paid there. */}
        {toPay ? (
          <>
            <p className="mt-2 mb-4 type-hint text-ink-soft">{t("payToSend")}</p>
            {/* Paid: the way to pay steps back, and the stamp has the bill. */}
            <div className={`transition-opacity duration-300 ${stamp || timeUp ? "pointer-events-none opacity-15" : ""}`} inert={stamp !== null || timeUp || undefined}>
              <PayStep shop={shop} order={order} token={token} formId={formId} onState={setCard} onPaid={() => onTaken(token)} />
            </div>
            {/* At a table: the time ran out, or the guest goes back to the bill, giving the payment up (DAN-145). */}
            {table && !stamp ? <TablePaymentBack token={token} table={table} timeUp={timeUp} taken={taken} onBack={onBack} onPaidAfterAll={onPaidAfterAll} /> : null}
          </>
        ) : null}
      </div>
      <Collapse open={unheard} className="px-clear-5">
        {unheard ? (
          <div className="pb-3.5">
            <NoAnswer shop={shop} />
          </div>
        ) : null}
      </Collapse>
      <BillFoot total={formatPence(order.totalPence)} data-testid="bill-foot">
        <BillButton type="submit" form={toPay ? formId : undefined} state={timeUp ? "idle" : state} disabled={timeUp} done={t(stamp === "sent" ? "stampSent" : "stampPaid")} data-testid="pay-button">
          {withSum(t("payNowSum"), formatPence(order.totalPence))}
        </BillButton>
      </BillFoot>
    </>
  );
}
