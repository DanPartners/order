import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { keptAt, KEPT, WORKER } from "./notify";

/*
 * The site's service worker (public/sw.js, DAN-187), run here as a browser
 * runs it, in a stand-in for the worker's own scope. It does two things: shows
 * the notification the Dan cloud sent, and opens the order's page when the
 * customer taps it.
 */
const ORIGIN = "https://order.dan.partners";
const TAG = "0123456789abcdef0123456789abcdef";
const PAGE = `${ORIGIN}/golden/order/${"a".repeat(64)}`;

type Shown = { title: string; options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } };
type Waited = { waitUntil: (work: Promise<unknown>) => void };

function worker(kept: Record<string, string> = {}, open: string[] = []) {
  const code = fs.readFileSync(path.join(process.cwd(), "public", WORKER), "utf8");
  const handlers = new Map<string, (event: never) => void>();
  const shown: Shown[] = [];
  const opened: string[] = [];
  const focused: string[] = [];
  const store = new Map(Object.entries(kept));
  const opens: string[] = [];
  const caches = {
    open: async (name: string) => {
      opens.push(name);
      return {
        match: async (key: string) => (store.has(key) ? new Response(store.get(key)) : undefined),
        delete: async (key: string) => store.delete(key),
      };
    },
  };
  const self = {
    location: { origin: ORIGIN },
    registration: {
      scope: `${ORIGIN}/`,
      showNotification: async (title: string, options: Shown["options"]) => void shown.push({ title, options }),
    },
    clients: {
      claim: async () => undefined,
      matchAll: async () => open.map((url) => ({ url, focus: async () => void focused.push(url) })),
      openWindow: async (url: string) => void opened.push(url),
    },
    skipWaiting: async () => undefined,
    addEventListener: (name: string, handler: (event: never) => void) => void handlers.set(name, handler),
  };
  new Function("self", "caches", code)(self, caches);

  /** Sends the worker an event, and waits for what it asked the browser to wait for. */
  async function send(name: string, event: Record<string, unknown>) {
    const waits: Promise<unknown>[] = [];
    const waited: Waited = { waitUntil: (work) => void waits.push(work) };
    handlers.get(name)?.({ ...event, ...waited } as never);
    await Promise.all(waits);
    return waits.length;
  }
  const push = (data: unknown) =>
    send("push", {
      data:
        data === undefined
          ? null
          : {
              json: () => {
                if (typeof data === "string") throw new SyntaxError("not JSON");
                return data;
              },
            },
    });
  const tap = (tag: unknown) => {
    let closed = false;
    return send("notificationclick", { notification: { data: { tag }, close: () => void (closed = true) } }).then(() => closed);
  };
  return { handlers, shown, opened, focused, store, opens, push, tap, send };
}

describe("the service worker (DAN-187)", () => {
  it("shows the cloud's notification, with a buzz", async () => {
    const { shown, push } = worker();
    await push({ title: "Order #0007 is ready to collect", body: "Golden Dragon", tag: TAG });
    expect(shown).toHaveLength(1);
    expect(shown[0].title).toBe("Order #0007 is ready to collect");
    expect(shown[0].options.body).toBe("Golden Dragon");
    expect(shown[0].options.tag).toBe(TAG);
    expect(shown[0].options.vibrate).toEqual([200, 100, 200]);
    expect(shown[0].options.data).toEqual({ tag: TAG });
  });

  it("always shows something, whatever arrived: a browser allows no silent message", async () => {
    for (const data of [undefined, "garbage", {}, { title: 7, body: {}, tag: "../../x" }, { title: "", tag: TAG }]) {
      const { shown, push } = worker();
      expect(await push(data)).toBe(1);
      expect(shown).toHaveLength(1);
      expect(shown[0].title).toBe("Your order is ready");
      expect(typeof (shown[0].options.body ?? "")).toBe("string");
    }
    // A long title is cut, not shown whole.
    const { shown, push } = worker();
    await push({ title: "x".repeat(500), body: "y".repeat(500), tag: TAG });
    expect(shown[0].title.length).toBeLessThanOrEqual(120);
    expect(String(shown[0].options.body).length).toBeLessThanOrEqual(120);
  });

  it("opens the order's page when the notification is tapped, and forgets the address", async () => {
    const { opened, focused, store, opens, tap } = worker({ [keptAt(TAG)]: PAGE });
    expect(await tap(TAG)).toBe(true);
    expect(opens).toEqual([KEPT]);
    expect(opened).toEqual([PAGE]);
    expect(focused).toEqual([]);
    expect(store.size).toBe(0);
  });

  it("comes back to the page when it is still open, without opening another", async () => {
    const { opened, focused, tap } = worker({ [keptAt(TAG)]: PAGE }, [`${ORIGIN}/golden`, PAGE]);
    await tap(TAG);
    expect(focused).toEqual([PAGE]);
    expect(opened).toEqual([]);
  });

  it("opens only this site: an address from elsewhere, or none, leads to the site's own front page", async () => {
    for (const kept of [{ [keptAt(TAG)]: "https://evil.example/order" }, { [keptAt(TAG)]: "javascript:alert(1)" }, { [keptAt(TAG)]: "not an address" }, {}]) {
      const { opened, tap } = worker(kept);
      await tap(TAG);
      expect(opened).toEqual([`${ORIGIN}/`]);
    }
    // A name that is not a notification's own is never looked up.
    const { opened, opens, tap } = worker({ "/__notify/../x": PAGE });
    await tap("../x");
    expect(opens).toEqual([]);
    expect(opened).toEqual([`${ORIGIN}/`]);
  });

  it("answers no request and keeps no copy of the site", () => {
    const { handlers } = worker();
    expect([...handlers.keys()].sort()).toEqual(["activate", "install", "notificationclick", "push"]);
  });
});
