import type { Brand } from "./brand";
/**
 * What a shop's public API on the Dan cloud returns. The contract is
 * `server/public.graphql` in the cloud's repository (the shop's rules, which
 * the cloud runs for every shop); these types ask for exactly those fields.
 */
import type { ThemeChoice } from "./theme";

export const ALLERGENS = [
  "celery",
  "gluten",
  "crustaceans",
  "eggs",
  "fish",
  "lupin",
  "milk",
  "molluscs",
  "mustard",
  "nuts",
  "peanuts",
  "sesame",
  "soya",
  "sulphites",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export type Shop = {
  name: string;
  nameZh: string;
  address: string;
  city: string;
  phone: string;
  theme: ThemeChoice;
  payments: { card: boolean; atShop: boolean };
  /** How the shop takes orders and payment online. */
  ordering: Ordering;
  stripePublishableKey: string | null;
  /** With Stripe Connect, the shop's own Stripe account. */
  stripeAccount?: string | null;
  /** For Square's Web Payments SDK, when the shop takes cards on Square (DAN-98). */
  squareApplicationId?: string | null;
  squareLocationId?: string | null;
  squareEnvironment?: string | null;
  /** A customer can have their bill emailed (DAN-66). Missing from an older cloud: no. */
  emailBills?: boolean;
  /** The shop's colour and logo (DAN-92). Missing from an older cloud: its theme is used. */
  brand?: Brand | null;
  /**
   * A demo shop (DAN-105, DAN-110): anyone can order, a card payment is
   * pretend (paid at once, Stripe never loaded) and orders go after two
   * hours. Missing from an older cloud: no.
   */
  demo?: boolean;
  /** Book a table (DAN-157): offered or not, and its choices. Missing from an older cloud: not offered. */
  bookings?: { offered: boolean; largestParty: number; daysAhead: number };
  /**
   * Who sells, as the owner said it (DAN-312). Null for a demo, which sells
   * nothing, and until the owner has said. Missing from an older cloud, which
   * takes no address for a confirmation either (DAN-313).
   */
  seller?: Seller | null;
};

/** The business a customer buys from (DAN-312). A part the owner has not filled in is null. */
export type Seller = {
  legalName: string;
  companyNumber: string | null;
  registeredIn: "england_and_wales" | "scotland" | "northern_ireland" | null;
  registeredOffice: string | null;
  businessAddress: string;
  /** For customers to write to: never the owner's own sign-in address. */
  email: string;
  phone: string | null;
  vatNumber: string | null;
};

/** What the owner switched on, and could work. */
/** What one way of ordering takes as payment now (DAN-63): only payments that can be used. */
export type WayPayments = { inPerson: boolean; card: boolean; bankTransfer: boolean };

export type Ordering = {
  acceptingOrders: boolean;
  /** False: the owner closed the shop for now (DAN-88); the menu can still be read. Left out by a cloud from before. */
  open?: boolean;
  table: boolean;
  collection: boolean;
  delivery: boolean;
  deliveryFeePence: number | null;
  deliveryMinimumPence: number | null;
  /**
   * How far the shop delivers, in the owner's own words (DAN-211, text 33): sent where it delivers and the owner wrote
   * it, in one language or both. Missing from an older cloud.
   */
  deliveryAreaEn?: string | null;
  deliveryAreaZh?: string | null;
  payInPerson: boolean;
  cashOnDelivery: boolean;
  card: boolean;
  bankTransfer: boolean;
  /** Delivery by an Uber courier, priced per address (ask for a quote). */
  deliveryQuoted?: boolean;
  /** Free delivery for food at or over this, when quoted. */
  deliveryFreeOverPence?: number | null;
  /** The shop has a promo code customers could use today (DAN-67): checkout shows the code field. Left out by a cloud from before. */
  promoCodes?: boolean;
  /**
   * When a table that pays at the counter pays (DAN-239): true, before the
   * guests leave; false, before the shop starts. Left out by a cloud from
   * before: before the shop starts.
   */
  tablePaysAtEnd?: boolean;
  /**
   * The payments of each way of ordering (DAN-63): a table may pay
   * afterwards while collection pays first. A cloud from before sends none:
   * every way takes what the four switches above say.
   */
  payments?: { table: WayPayments; collection: WayPayments; delivery: WayPayments } | null;
};

export type Category = { id: string; nameEn: string; nameZh: string; sort: number };

/** One choice in a group of a dish's options. */
export type OptionChoice = {
  /** Its own within the dish. An order names choices by it. */
  id: string;
  nameEn: string;
  nameZh: string;
  /** What it adds to the dish's price, in pence. A minus takes off; 0 changes nothing. */
  pricePence: number;
  /** Allergens this choice brings that the dish itself may not have. */
  allergens: Allergen[];
  /** The shop has checked it: none of the 14 (DAN-211, text 55). False with no allergens: not filled in. Missing from a cloud from before. */
  noAllergens?: boolean;
  /** Everything it brings from the shop's groups of constraints (DAN-69), as `group/entry`. Missing from a cloud from before them. */
  constraints?: string[];
};

/** A group of a dish's options: "Size", "Extras". `one`: exactly one is taken; `any`: any number. */
export type OptionGroup = { id: string; nameEn: string; nameZh: string; kind: "one" | "any"; choices: OptionChoice[] };

/**
 * One of the shop's add-ons for online orders: a named amount, plus or minus.
 * One on dishes is an "extra" (extra cheese, a box); one on the whole bill is
 * a charge or a discount (a service charge, a bag, an offer).
 */
export type Addon = {
  id: string;
  nameEn: string;
  nameZh: string;
  /** `bill`, or `item` for anything on dishes. What a cloud older than `level` answers with. */
  scope: "bill" | "item";
  /** What it is on (DAN-86): the whole bill, every dish in the categories named, or the dishes named. */
  level: "bill" | "category" | "item";
  /** The ids of the categories (level `category`; none means every category) or the dishes (level `item`). */
  targets: string[];
  kind: "fixed" | "percent";
  /** Pence for a fixed amount; hundredths of a percent for a percentage (1000 is 10%). A minus takes off. */
  value: number;
  /** Ticked to begin with. */
  auto: boolean;
  /** Always applied: it cannot be taken off. */
  required: boolean;
  /**
   * The allergens it brings to its item, whether the shop has checked it and it has none of the 14, and everything it
   * brings from the shop's groups (DAN-310), as a choice of an item's options has them. Missing from a cloud from before.
   */
  allergens?: Allergen[];
  noAllergens?: boolean;
  constraints?: string[];
};

/** An add-on as the shop applied it, with what it came to. */
export type AppliedAddon = { id: string; nameEn: string; nameZh: string; kind: "fixed" | "percent"; value: number; amountPence: number };

/** One line of an order as the shop priced it. */
export type PricedLine = {
  number: number;
  nameEn: string;
  nameZh: string;
  qty: number;
  /** One of the dish, with the options chosen. */
  unitPricePence: number;
  options?: { choiceId?: string; nameEn: string; nameZh: string; pricePence: number }[];
  addons?: AppliedAddon[];
  /** What the line comes to: the dishes and its add-ons. */
  totalPence?: number;
  /** Its allergens as the menu had them when it was ordered (DAN-308). Null: the shop sells no food, or the order is from before. */
  allergens?: KeptAllergens | null;
};

/**
 * The allergens the shop keeps with a line of an order (DAN-308): every one listed for something on it, in the law's
 * words, and what has nothing filled in, by name. Both empty: the shop has checked all of it, and it has none of the 14.
 */
export type KeptAllergens = { listed: { id: string; nameEn: string; nameZh: string }[]; notGivenFor: { nameEn: string; nameZh: string }[] };

/** What a basket comes to, worked out by the shop: before any delivery fee. */
/** A promo code as an order has it (DAN-67): what it was then, and what it took off (a minus, in pence). `value`: pence, or hundredths of a percent. */
export type AppliedPromo = { code: string; kind: "fixed" | "percent"; value: number; amountPence: number };

/**
 * What the shop worked a basket out to. With a promo code (DAN-67): the code
 * and what it takes off, the bill before it (the minimums and free delivery
 * are checked on that), and whether it counts uses by phone number, so the
 * customer's details cannot be skipped.
 */
export type Quote = {
  lines: PricedLine[];
  addons: AppliedAddon[];
  totalPence: number;
  promo?: AppliedPromo | null;
  beforePromoPence?: number;
  promoNeedsPhone?: boolean;
};

/** How the customer receives an order, as the shop names it. */
export type Fulfilment = "collection" | "eat_in" | "delivery";

/**
 * A basket to price. With a promo code (DAN-67): how it is had and the phone
 * number once known, so the code is checked for them.
 */
export type QuoteInput = { lines: OrderLineInput[]; addons?: string[]; promoCode?: string; fulfilment?: Fulfilment; phone?: string };

/** A dish as an order asks for it: how many, and how it is taken. */
/** `itemId`: the dish's own id, so the shop refuses the line where its number is another dish's now (DAN-211, text 81). */
export type OrderLineInput = { number: number; itemId?: string; qty: number; options?: string[]; addons?: string[] };

export type MenuItem = {
  id: string;
  number: number;
  categoryId: string;
  nameEn: string;
  nameZh: string;
  descriptionEn: string;
  pricePence: number;
  allergens: Allergen[];
  /** As a choice's: none of the 14 as the shop says it, or not filled in (DAN-211, text 55). */
  noAllergens?: boolean;
  /** Everything it carries from the shop's groups of constraints (DAN-69), as `group/entry`: its allergens too. Missing from a cloud from before them. */
  constraints?: string[];
  soldOut: boolean;
  /**
   * Sold ready packed, such as a can or a bottle, and the words on its label
   * as the shop typed them, line breaks and all (DAN-311). Empty while the
   * shop has not typed them. Missing from an older cloud.
   */
  readyPacked?: boolean;
  labelText?: string;
  kind: "item" | "set";
  includes: { number: number; qty: number }[];
  /** The dish's photo, `images/<hash>`, served at the shop's address. None without one. */
  photo?: string | null;
  /** The dish's options, in the order they are asked. Missing or empty for most dishes. */
  options?: OptionGroup[];
  /**
   * Not served at this time of day (DAN-166): its category is not on the
   * menu now. The cloud still sends it when a set meal that is served has
   * it, so the set can show what is in it; it cannot be ordered by itself.
   */
  notServed?: boolean;
  /**
   * A set meal that cannot be made now (DAN-261): a dish in it, `number`, is
   * sold out or off the menu. It is shown as sold out, and stays on an order
   * that has it until the guest takes it off. `soldOut` is the owner's own.
   */
  short?: { number: number; reason: "sold_out" | "off_menu" };
};

/** A menu by time of day that is being served now (DAN-166). */
export type ServingMenu = {
  id: string;
  nameEn: string;
  nameZh: string;
  /** When it stops, "HH:MM" in UK time ("24:00" for the end of the day). Null for one served round the clock. */
  until: string | null;
};

/** When ordering starts again, while nothing is being served (DAN-166). */
export type ServingNext = {
  /** The moment (RFC 3339). */
  at: string;
  /** "HH:MM" in UK time. */
  time: string;
  /** 0 for today in UK time, 1 for tomorrow. */
  daysAhead: number;
  nameEn: string;
  nameZh: string;
};

/**
 * What a shop with menus by time of day is serving now (DAN-166): the menus
 * on, when what is served next changes (the menu is read again then), and,
 * when the hours leave nothing to order, when ordering starts again.
 */
export type Serving = { menus: ServingMenu[]; changesAt: string | null; nothing: boolean; next: ServingNext | null };

export type Menu = {
  categories: Category[];
  items: MenuItem[];
  /** The shop's add-ons for online orders. Empty for most shops. */
  addons: Addon[];
  /** Menus by time of day (DAN-166). Null for a shop without them, or a cloud from before them. */
  serving?: Serving | null;
};

export type PayWith = "card" | "at_shop" | "bank_transfer";

/** A card (Apple Pay and Google Pay too), the customer's bank app, Stripe's Link, or another way (DAN-244). */
export type OnlineWay = "card" | "pay_by_bank" | "link" | "other";

export type OrderStatus = "awaiting_payment" | "new" | "preparing" | "ready" | "completed" | "expired" | "rejected" | "cancelled";

/** The shop of an order whose shop Dan has stopped: whom to ask about it, as the menu's page cannot say it any more (DAN-211, text 64). */
export type StoppedShop = { name: string; nameZh: string; phone: string; address: string; city: string };

export type PublicOrder = {
  /** Set while Dan has stopped the shop (DAN-211, text 64): the order can be read, and nothing more. Missing from an older cloud. */
  shopStopped?: StoppedShop | null;
  /** A confirmation goes, or went, to the email address given with the order (DAN-313): for one that waits for its payment, once it is paid. Missing from an older cloud. */
  confirmationEmail?: boolean;
  number: number | null;
  status: OrderStatus;
  createdAt: string;
  customerName: string;
  /** The customer's phone: the order's own private link only shows it to whoever has the link. */
  phone: string;
  /**
   * Whether the customer can still add or change their name and phone here
   * (DAN-165): an order that could go without them, until it is finished.
   */
  detailsOpen: boolean;
  notes: string;
  fulfilment: "collection" | "eat_in" | "delivery";
  table: string | null;
  address?: string;
  deliveryFeePence?: number | null;
  deliveryBy?: "shop" | "uber_direct" | null;
  /**
   * The reference of a bank-transfer order, in every state (DAN-272). Null for
   * other orders and for one from before it was kept.
   */
  bankReference?: string | null;
  /** How to pay an unpaid bank-transfer order. */
  bankTransfer?: {
    accountName: string;
    sortCode: string;
    accountNumber: string;
    reference: string;
    amountPence: number;
    /** When the account's name, sort code or number last changed (DAN-211, text 46). Null if never; missing from an older cloud. */
    changedAt?: string | null;
  } | null;
  lines: PricedLine[];
  /** The add-ons on the bill, with what each came to. Already in the total. */
  addons?: AppliedAddon[];
  totalPence: number;
  /** The promo code used (DAN-67), with what it took off. Already in the total. Missing from an older cloud. */
  promo?: AppliedPromo | null;
  /**
   * `free`: a promo code took the bill to £0 (DAN-67), so there was nothing to pay.
   * `onlineWay`: which way it was paid online (DAN-244), where the method is `card` for all of
   * them. Missing or null for an order from before it was kept, which was by card.
   */
  payment: { method: PayWith; status: "due" | "paid"; free?: boolean; onlineWay?: OnlineWay | null };
  /**
   * What was paid, for an order marked paid whatever the way (DAN-66, DAN-273), with what the shop has settled since
   * counted in. Null for one not paid. Missing from an older cloud.
   */
  paidPence?: number | null;
  /**
   * For a cancelled order that was paid (DAN-273): what goes back the way it was paid, and what goes back by hand at
   * the shop. Null when nothing does, and for a demo's pretend card. Missing from an older cloud.
   */
  giveBack?: { paymentPence: number; counterPence: number } | null;
  /** What the shop changed since the order was paid, oldest first (DAN-273). Missing from an older cloud. */
  changes?: {
    at: string;
    /** `field`: customerName, phone, address, notes, table or addons. */
    changes: { field: string; before: string; after: string }[];
    lines: { number: number; nameEn: string; nameZh: string; detail: string; beforeQty: number; afterQty: number }[];
  }[];
  clientSecret: string | null;
  /** True while a Square card payment is waiting (DAN-98). Missing from an older cloud. */
  squarePayment?: boolean;
  /**
   * For a card order that waits (DAN-262): whether the bank has the payment. False only where Stripe was asked for that
   * very answer. Null when not known now, and for every other order. Missing from an older cloud.
   */
  paymentAtBank?: boolean | null;
  payBy: string | null;
  /** The Uber courier bringing it, once booked. */
  courier?: { status: string; trackingUrl: string; dropoffEta: string } | null;
  /**
   * A cancelled card order: "refunded"; "pending" while Stripe still has to
   * make it (DAN-131); or "failed" (the shop refunds it).
   */
  refund?: string | null;
  /** Turned down by the shop while it was new (DAN-131): the shop could not take it. */
  rejected?: boolean | null;
  /**
   * About when it will be ready, while it is being made: when the shop's
   * owner shows the wait (DAN-58).
   * Null when the shop does not show one, and once it is ready.
   */
  wait?: OrderWait | null;
};

/**
 * An estimated wait (DAN-58): when the order should be ready (null while the
 * shop has too few finished orders to tell, so only the queue is shown; it
 * can be past when the shop runs late), and how many orders are before it
 * (null: not said).
 */
export type OrderWait = { readyBy: string | null; ahead: number | null };

/** What an Uber courier to one address costs, held for a while. */
export type DeliveryQuote = { token: string; feePence: number; expiresAt: string };

export type PlaceOrderInput = {
  customerName: string;
  phone: string;
  notes: string;
  lines: OrderLineInput[];
  /**
   * The bill add-ons ticked. Left out: the ones ticked to begin with. Required ones apply either way. With `tableCart`,
   * and `promoCode` left out too: the ones ticked on the table's bill (DAN-211, text 83).
   */
  addons?: string[];
  /**
   * The total on the screen: the shop refuses the order (`total_changed`) rather than place it at another (DAN-277; at a
   * table's bill DAN-211, text 83). Left out by card away from a table, where it is asked before anything is charged.
   */
  expectedTotalPence?: number;
  payWith: PayWith;
  allergensConfirmed: boolean;
  /** The groups of constraints the customer ticked, by id (DAN-69). Left out for a cloud from before them. */
  confirmed?: string[];
  /** What was on the screen when they were ticked, as `group/entry` (DAN-211, text 81): beside `confirmed`, never instead of it. */
  confirmedEntries?: string[];
  /** Always null from this site: a table is named by its token (DAN-130). No shop takes a typed one, a demo shop included. */
  table: string | null;
  /** The phone's token from joining a table (DAN-130): the order is brought to that table. */
  tableToken?: string;
  /**
   * Sends the table's shared cart as the order (DAN-136), with `tableToken`
   * and no `lines`: the cart's version as this phone saw it, and the send's
   * key (`send-key.ts`), so a second tap makes no second order.
   */
  tableCart?: { version: number; sendKey: string };
  /** The same for this phone's own order (DAN-257). Left out for a cloud from before. */
  sendKey?: string;
  /** Without a table: collection (the default) or delivery, with the address. */
  fulfilment?: "collection" | "delivery";
  address?: string;
  postcode?: string;
  /** For a delivery priced per address: the quote's token. */
  deliveryQuote?: string;
  /** A promo code (DAN-67), checked again as the order is sent. A bill it takes to £0 is a free order, whichever way to pay was chosen. */
  promoCode?: string;
  /**
   * Where to email a confirmation of the order (DAN-313), and in which language. For that one email: it is not kept with
   * the order. Left out where none was typed. Refused with `email`.
   */
  email?: string;
  locale?: string;
};

/** A phone at a table (DAN-136): Guest 1 for the first to join, and so on, with the first name it gave, or none. */
export type TableGuest = { number: number; name: string };
