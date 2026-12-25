import { ApiError } from "./api-error";

/*
 * The notification when an order is ready (RK, 21 Dec 2026, DAN-187): the
 * order's page asks, after the order is sent, and a customer who allows it has
 * their phone told once, even locked or with the page closed.
 *
 * It is Web Push. The browser makes an address for the Dan cloud's key, the
 * page hands it to the cloud with the order's private link, and the site's
 * service worker (public/sw.js) shows what the cloud sends. The cloud keeps
 * the address only until it is sent or the order ends.
 *
 * Nothing about the order goes to a push service but the words shown. The
 * page to open from the notification stays on this phone, under the
 * notification's own name.
 */

/** The site's service worker. */
export const WORKER = "/sw.js";
/** Where on the phone the pages to open are kept: the same name public/sw.js reads. */
export const KEPT = "dan-notify";
/** Where one notification's page is kept, by the notification's own name. */
export const keptAt = (tag: string) => `/__notify/${tag}`;

const NAME = /^[0-9a-f]{32}$/;
/** Which orders this browser is told about: each order's link with its notification's name. */
const ON_KEY = "dan.notify";
/** How many orders are remembered: more than anyone waits for at once. */
const REMEMBERED = 8;

type Pusher = {
  subscribe: (options: PushSubscriptionOptionsInit) => Promise<Pick<PushSubscription, "toJSON">>;
  getSubscription: () => Promise<Pick<PushSubscription, "unsubscribe"> | null>;
};

/** The parts of a browser this uses. A test passes its own. */
export type Browser = {
  /** What the customer has already said about notifications from this site. */
  permission: () => NotificationPermission;
  /** Asks the customer; where they already answered, the browser answers for them. */
  ask: () => Promise<NotificationPermission>;
  /** Starts the service worker and waits until it can take a message. */
  register: (url: string) => Promise<{ pushManager: Pusher }>;
  /** Keeps a page's address on this phone under a name, and forgets it. */
  keep: (name: string, address: string) => Promise<void>;
  drop: (name: string) => Promise<void>;
  /** Takes every notification shown under this name off the phone. */
  close: (tag: string) => Promise<void>;
  href: () => string;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
};

type Scope = { navigator?: { serviceWorker?: unknown }; PushManager?: unknown; Notification?: unknown; caches?: unknown };

/**
 * Whether this browser can be told with the page closed. An iPhone's Safari
 * cannot unless the site is on the Home Screen, so nothing is offered there.
 */
export function supported(scope: Scope = globalThis as Scope): boolean {
  return Boolean(scope.navigator?.serviceWorker && scope.PushManager && scope.Notification && scope.caches);
}

/** This browser, or null where it cannot be told. */
export function thisBrowser(): Browser | null {
  if (typeof window === "undefined" || !supported(window as unknown as Scope)) return null;
  let storage: Browser["storage"] = null;
  try {
    storage = window.localStorage;
  } catch {
    // Without storage the page forgets it was allowed; the notification still comes.
  }
  return {
    permission: () => Notification.permission,
    ask: () => Notification.requestPermission(),
    register: async (url) => {
      await navigator.serviceWorker.register(url, { scope: "/" });
      return navigator.serviceWorker.ready;
    },
    keep: async (name, address) => {
      const kept = await window.caches.open(KEPT);
      await kept.put(name, new Response(address, { headers: { "content-type": "text/plain" } }));
    },
    drop: async (name) => {
      const kept = await window.caches.open(KEPT);
      await kept.delete(name);
    },
    close: async (tag) => {
      const registration = await navigator.serviceWorker.getRegistration();
      // Not every browser with a service worker can list what it has shown.
      for (const shown of (await registration?.getNotifications?.({ tag })) ?? []) shown.close();
    },
    href: () => window.location.href,
    storage,
  };
}

/** The cloud's key as a browser wants it: the 65 bytes of a P-256 point. Null for anything else. */
export function keyBytes(key: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]{87}$/.test(key)) return null;
  let raw: string;
  try {
    raw = atob(key.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return null;
  }
  if (raw.length !== 65 || raw.charCodeAt(0) !== 4) return null;
  const bytes = new Uint8Array(65);
  for (let at = 0; at < 65; at += 1) bytes[at] = raw.charCodeAt(at);
  return bytes;
}

function remembered(browser: Browser): Record<string, string> {
  try {
    const kept: unknown = JSON.parse(browser.storage?.getItem(ON_KEY) ?? "{}");
    if (!kept || typeof kept !== "object" || Array.isArray(kept)) return {};
    return Object.fromEntries(Object.entries(kept).filter((entry): entry is [string, string] => typeof entry[1] === "string" && NAME.test(entry[1])));
  } catch {
    return {};
  }
}

function remember(orders: Record<string, string>, browser: Browser) {
  try {
    if (Object.keys(orders).length) browser.storage?.setItem(ON_KEY, JSON.stringify(orders));
    else browser.storage?.removeItem(ON_KEY);
  } catch {
    // Without storage the page forgets it was allowed; the notification still comes.
  }
}

/** Whether this browser asked to be told about this order. */
export function isOn(token: string, browser: Browser | null = thisBrowser()): boolean {
  return Boolean(browser && remembered(browser)[token]);
}

/**
 * Asks the customer, and with a yes has the cloud tell this phone when the
 * order is ready. `on` when it is set up; `blocked` when the customer, or
 * their browser's settings, said no; `dismissed` when they closed the
 * question. Throws the cloud's refusal, `push_off` for a key that is not one,
 * and `unsupported` where the browser gives no address.
 */
export async function allow(
  token: string,
  key: string,
  locale: string,
  { browser, send }: { browser: Browser; send: (token: string, phone: { endpoint: string; p256dh: string; auth: string }, locale: string) => Promise<string> },
): Promise<"on" | "blocked" | "dismissed"> {
  const bytes = keyBytes(key);
  if (!bytes) throw new ApiError("push_off", "Notifications are not available.");
  const answer = await browser.ask();
  if (answer !== "granted") return answer === "denied" ? "blocked" : "dismissed";

  const { pushManager } = await browser.register(WORKER);
  const wanted: PushSubscriptionOptionsInit = { userVisibleOnly: true, applicationServerKey: bytes };
  let address: Pick<PushSubscription, "toJSON">;
  try {
    // The same address again when the browser already has one for this key: an earlier order still waiting keeps its own.
    address = await pushManager.subscribe(wanted);
  } catch (error) {
    // An address made for another key (the cloud's key changed): it is no use now, so a new one is made.
    const old = await pushManager.getSubscription();
    if (!old) throw error;
    await old.unsubscribe();
    address = await pushManager.subscribe(wanted);
  }
  const { endpoint, keys } = address.toJSON();
  if (!endpoint || !keys?.p256dh || !keys?.auth) throw new ApiError("unsupported", "This browser gave no notification address.");

  const tag = await send(token, { endpoint, p256dh: keys.p256dh, auth: keys.auth }, locale);
  if (NAME.test(tag)) {
    try {
      await browser.keep(keptAt(tag), browser.href());
    } catch {
      // Without it the notification still comes; tapping it opens the site's front page.
    }
    const orders = { ...remembered(browser), [token]: tag };
    const names = Object.keys(orders);
    for (const old of names.slice(0, Math.max(0, names.length - REMEMBERED))) {
      void browser.drop(keptAt(orders[old])).catch(() => undefined);
      delete orders[old];
    }
    remember(orders, browser);
  }
  return "on";
}

/**
 * The order is over: its page's address, and that this browser asked, are
 * forgotten. Its notification leaves the phone with them (DAN-276): tapped
 * with no address kept, it would open the site's front page.
 */
export async function forget(token: string, browser: Browser | null = thisBrowser()): Promise<void> {
  if (!browser) return;
  const orders = remembered(browser);
  const tag = orders[token];
  if (!tag) return;
  delete orders[token];
  remember(orders, browser);
  try {
    await browser.drop(keptAt(tag));
  } catch {
    // Nothing kept.
  }
  try {
    await browser.close(tag);
  } catch {
    // It stays until the customer swipes it away.
  }
}
