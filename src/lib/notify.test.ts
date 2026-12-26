import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { allow, forget, isOn, keptAt, keyBytes, KEPT, supported, WORKER, type Browser } from "./notify";

const TOKEN = "a".repeat(64);
const TAG = "0123456789abcdef0123456789abcdef";
/** A key shaped as the cloud gives it: an uncompressed P-256 point, 65 bytes, base64url. */
const KEY = Buffer.from([4, ...Array.from({ length: 64 }, (_, at) => at + 1)]).toString("base64url");

type Sent = { token: string; endpoint: string; p256dh: string; auth: string; locale: string };

/** A browser that allows what it is told to, and remembers what was asked of it. */
function fakeBrowser(answer: NotificationPermission, options: { refuseFirst?: boolean; keys?: Record<string, string> | null } = {}) {
  const seen = { asked: 0, registered: [] as string[], subscribed: [] as PushSubscriptionOptionsInit[], unsubscribed: 0 };
  const kept = new Map<string, string>();
  const stored = new Map<string, string>();
  let live: { endpoint: string } | null = options.refuseFirst ? { endpoint: "https://fcm.googleapis.com/fcm/send/old" } : null;
  const subscription = (endpoint: string) => ({
    endpoint,
    toJSON: () => ({ endpoint, keys: options.keys === undefined ? { p256dh: "phone-key", auth: "phone-secret" } : (options.keys ?? undefined) }),
    unsubscribe: async () => {
      seen.unsubscribed += 1;
      live = null;
      return true;
    },
  });
  const browser: Browser = {
    permission: () => "default",
    ask: async () => {
      seen.asked += 1;
      return answer;
    },
    register: async (url) => {
      seen.registered.push(url);
      return {
        pushManager: {
          subscribe: async (given: PushSubscriptionOptionsInit) => {
            seen.subscribed.push(given);
            // A browser keeps one address per site: it refuses a second for another key.
            if (live) throw new DOMException("A subscription with a different key exists.", "InvalidStateError");
            live = { endpoint: "https://fcm.googleapis.com/fcm/send/new" };
            return subscription(live.endpoint);
          },
          getSubscription: async () => (live ? subscription(live.endpoint) : null),
        },
      };
    },
    keep: async (name, address) => void kept.set(name, address),
    drop: async (name) => void kept.delete(name),
    close: async () => undefined,
    href: () => `https://order.dan.partners/golden/order/${TOKEN}`,
    storage: {
      getItem: (name) => stored.get(name) ?? null,
      setItem: (name, value) => void stored.set(name, value),
      removeItem: (name) => void stored.delete(name),
    },
  };
  return { browser, seen, kept, stored };
}

function cloud(tag: string | ApiError = TAG) {
  const sent: Sent[] = [];
  const send = async (token: string, phone: { endpoint: string; p256dh: string; auth: string }, locale: string) => {
    sent.push({ token, ...phone, locale });
    if (tag instanceof ApiError) throw tag;
    return tag;
  };
  return { send, sent };
}

describe("the notification when an order is ready (DAN-187)", () => {
  it("reads the cloud's key as the 65 bytes a browser wants, and nothing else", () => {
    const bytes = keyBytes(KEY);
    expect(bytes?.length).toBe(65);
    expect(bytes?.[0]).toBe(4);
    for (const bad of ["", "abc", "!!!!", KEY.slice(0, 40), `${KEY}AAAA`, "A".repeat(87)]) expect(keyBytes(bad)).toBeNull();
  });

  it("is offered only where the browser can take a notification with the page closed", () => {
    const all = { navigator: { serviceWorker: {} }, PushManager: function () {}, Notification: function () {}, caches: {} };
    expect(supported(all)).toBe(true);
    // An iPhone's Safari, off the Home Screen: no push at all.
    expect(supported({ ...all, PushManager: undefined })).toBe(false);
    expect(supported({ ...all, Notification: undefined })).toBe(false);
    expect(supported({ ...all, navigator: {} })).toBe(false);
    expect(supported({ ...all, caches: undefined })).toBe(false);
    expect(supported({})).toBe(false);
  });

  it("asks, and with a yes gives the cloud this phone's address for this order", async () => {
    const { browser, seen, kept } = fakeBrowser("granted");
    const { send, sent } = cloud();
    expect(isOn(TOKEN, browser)).toBe(false);

    expect(await allow(TOKEN, KEY, "zh", { browser, send })).toBe("on");

    expect(seen.asked).toBe(1);
    expect(seen.registered).toEqual([WORKER]);
    expect(seen.subscribed).toHaveLength(1);
    // Every message must show a notification: the browser's rule, and the only kind sent.
    expect(seen.subscribed[0].userVisibleOnly).toBe(true);
    expect(Array.from(new Uint8Array(seen.subscribed[0].applicationServerKey as ArrayBuffer))).toEqual(Array.from(keyBytes(KEY)!));
    expect(sent).toEqual([{ token: TOKEN, endpoint: "https://fcm.googleapis.com/fcm/send/new", p256dh: "phone-key", auth: "phone-secret", locale: "zh" }]);
    // The page to open from the notification is kept on the phone, under the notification's own name.
    expect(kept.get(keptAt(TAG))).toBe(`https://order.dan.partners/golden/order/${TOKEN}`);
    expect(KEPT).toBe("dan-notify");
    expect(isOn(TOKEN, browser)).toBe(true);
    expect(isOn("b".repeat(64), browser)).toBe(false);
  });

  it("sends nothing when the customer says no, or closes the question", async () => {
    for (const [answer, outcome] of [
      ["denied", "blocked"],
      ["default", "dismissed"],
    ] as const) {
      const { browser, seen, kept } = fakeBrowser(answer);
      const { send, sent } = cloud();
      expect(await allow(TOKEN, KEY, "en", { browser, send })).toBe(outcome);
      expect(seen.registered).toEqual([]);
      expect(sent).toEqual([]);
      expect(kept.size).toBe(0);
      expect(isOn(TOKEN, browser)).toBe(false);
    }
  });

  it("makes a new address when the browser's old one was for another key", async () => {
    const { browser, seen } = fakeBrowser("granted", { refuseFirst: true });
    const { send, sent } = cloud();
    expect(await allow(TOKEN, KEY, "en", { browser, send })).toBe("on");
    expect(seen.unsubscribed).toBe(1);
    expect(seen.subscribed).toHaveLength(2);
    expect(sent.map((entry) => entry.endpoint)).toEqual(["https://fcm.googleapis.com/fcm/send/new"]);
  });

  it("is not on when the cloud refuses, and says why", async () => {
    const { browser, kept } = fakeBrowser("granted");
    const { send } = cloud(new ApiError("already_ready", "The order is ready."));
    await expect(allow(TOKEN, KEY, "en", { browser, send })).rejects.toMatchObject({ code: "already_ready" });
    expect(kept.size).toBe(0);
    expect(isOn(TOKEN, browser)).toBe(false);
  });

  it("refuses a key that is not one, and an address without its keys, before asking the cloud", async () => {
    const first = fakeBrowser("granted");
    const none = cloud();
    await expect(allow(TOKEN, "not-a-key", "en", { browser: first.browser, send: none.send })).rejects.toMatchObject({ code: "push_off" });
    expect(first.seen.asked).toBe(0);

    const second = fakeBrowser("granted", { keys: null });
    await expect(allow(TOKEN, KEY, "en", { browser: second.browser, send: none.send })).rejects.toMatchObject({ code: "unsupported" });
    expect(none.sent).toEqual([]);
  });

  it("forgets the page's address once the order is over, and leaves another order's alone", async () => {
    const { browser, kept } = fakeBrowser("granted");
    const { send } = cloud();
    await allow(TOKEN, KEY, "en", { browser, send });

    await forget("b".repeat(64), browser);
    expect(isOn(TOKEN, browser)).toBe(true);
    expect(kept.size).toBe(1);

    await forget(TOKEN, browser);
    expect(isOn(TOKEN, browser)).toBe(false);
    expect(kept.size).toBe(0);
  });

  it("works without storage: the notification is still set up", async () => {
    const { browser } = fakeBrowser("granted");
    const { send, sent } = cloud();
    const bare: Browser = { ...browser, storage: null };
    expect(await allow(TOKEN, KEY, "en", { browser: bare, send })).toBe("on");
    expect(sent).toHaveLength(1);
    expect(isOn(TOKEN, bare)).toBe(false);
  });
});

/**
 * The phone as `thisBrowser` finds it, with the service worker's registration stood in for: `shown` are the
 * notifications on the screen, by their tag, and closing one takes it off.
 */
function phoneShowing(tags: string[], registration: "there" | "none" | "cannot list" = "there") {
  const shown = tags.map((tag, at) => ({ tag, at }));
  const stored = new Map<string, string>([["dan.notify", JSON.stringify({ [TOKEN]: TAG })]]);
  const kept = new Map<string, string>([[keptAt(TAG), "https://order.dan.partners/golden/order/x"]]);
  const getNotifications = async ({ tag }: { tag?: string } = {}) =>
    shown.filter((note) => !tag || note.tag === tag).map((note) => ({ ...note, close: () => void shown.splice(shown.indexOf(note), 1) }));
  const serviceWorker = { getRegistration: async () => (registration === "none" ? undefined : registration === "there" ? { getNotifications } : {}) };
  const caches = { open: async () => ({ delete: async (name: string) => kept.delete(name), put: async () => undefined }) };
  const localStorage = {
    getItem: (name: string) => stored.get(name) ?? null,
    setItem: (name: string, value: string) => void stored.set(name, value),
    removeItem: (name: string) => void stored.delete(name),
  };
  vi.stubGlobal("navigator", { serviceWorker });
  vi.stubGlobal("window", { navigator: { serviceWorker }, PushManager: function () {}, Notification: function () {}, caches, localStorage });
  return { shown: () => shown.map((note) => note.tag), kept, stored };
}

describe("an order that is over takes its notification off the phone (DAN-276)", () => {
  const OTHER = "f".repeat(32);
  afterEach(() => vi.unstubAllGlobals());

  it("closes every notification shown under the order's name, and leaves the others", async () => {
    const phone = phoneShowing([TAG, OTHER, TAG, "dan-order"]);
    await forget(TOKEN);
    expect(phone.shown()).toEqual([OTHER, "dan-order"]);
    expect(phone.kept.size).toBe(0);
    expect(phone.stored.has("dan.notify")).toBe(false);
  });

  for (const registration of ["none", "cannot list"] as const) {
    it(`breaks nothing where the service worker is ${registration === "none" ? "not there" : "one that cannot list its notifications"}`, async () => {
      const phone = phoneShowing([TAG], registration);
      await expect(forget(TOKEN)).resolves.toBeUndefined();
      expect(phone.kept.size).toBe(0);
      expect(phone.stored.has("dan.notify")).toBe(false);
    });
  }

  it("closes nothing for an order this phone did not ask about", async () => {
    const phone = phoneShowing([TAG]);
    await forget("b".repeat(64));
    expect(phone.shown()).toEqual([TAG]);
    expect(phone.kept.size).toBe(1);
  });
});
