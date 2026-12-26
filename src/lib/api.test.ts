import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiBase, call, deliveryQuote, graphqlUrl, isToken, loadOrder, loadShop, notifyMe, orderFields, placeOrder, paySquareOrder, pushKey, quote, sentOrder, setMyDetails, shopName, knowsConstraints, knowsSendKeys, giveUpPayment } from "./api";

function fake(body: unknown, status = 200) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ url: String(input), init: init ?? {} });
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  };
  return { fetchImpl, seen };
}

describe("public API client", () => {
  it("calls the Dan cloud it was built with, and nothing else", () => {
    expect(apiBase("https://cloud.dan.partners/")).toBe("https://cloud.dan.partners");
    expect(apiBase("http://localhost:2290")).toBe("http://localhost:2290");
    expect(apiBase("")).toBeNull();
    expect(apiBase(undefined)).toBeNull();
    expect(apiBase("javascript:alert(1)")).toBeNull();
  });

  it("names its shop by the address it is visited at, unless told", () => {
    expect(shopName(undefined, "GoldenDragon.dan.partners")).toBe("goldendragon.dan.partners");
    expect(shopName(undefined, "order.goldendragon.co.uk")).toBe("order.goldendragon.co.uk");
    expect(shopName("goldendragon", "localhost")).toBe("goldendragon");
    expect(shopName("", "lotus.dan.partners")).toBe("lotus.dan.partners");
    for (const bad of ["", "a b", "x/../y", "evil.example?x=1", "-x", "a..b", "javascript:alert(1)"]) expect(shopName(bad, undefined)).toBeNull();
    expect(shopName(undefined, undefined)).toBeNull();
    expect(graphqlUrl("https://cloud.dan.partners", "order.goldendragon.co.uk")).toBe("https://cloud.dan.partners/graphql?shop=order.goldendragon.co.uk");
  });

  it("asks for the estimated wait (DAN-58), and asks again without it when the cloud is from before", async () => {
    const queries: string[] = [];
    const wait = { readyBy: "2026-12-02T18:30:00.000Z", ahead: 2 };
    const current = (_input: RequestInfo | URL, init?: RequestInit) => {
      queries.push(String(JSON.parse(String(init?.body)).query));
      return Promise.resolve(new Response(JSON.stringify({ data: { order: { number: 3, wait } } }), { status: 200 }));
    };
    const where = { base: "https://api.shop.example", shop: "goldendragon.dan.partners" };
    expect((await loadOrder("a".repeat(32), { fetchImpl: current, ...where })).wait).toEqual(wait);
    expect(queries[0]).toContain("wait { readyBy ahead }");
    // An older cloud refuses the field, with no code: asked again without it, and not asked for again.
    const before: string[] = [];
    const older = (_input: RequestInfo | URL, init?: RequestInit) => {
      const query = String(JSON.parse(String(init?.body)).query);
      before.push(query);
      const body = query.includes("wait {") ? { errors: [{ message: 'Unknown field "wait" on type "PublicOrder"' }] } : { data: { order: { number: 3 } } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    };
    expect((await loadOrder("a".repeat(32), { fetchImpl: older, ...where })).number).toBe(3);
    expect(before).toHaveLength(2);
    expect(before[1]).not.toContain("wait {");
    expect(orderFields()).not.toContain("wait {");
    // Placing an order never asks for it: the order's own page does.
    expect(orderFields(false)).not.toContain("wait {");
  });

  it("asks for the allergens the shop kept with each line (DAN-308), and asks again without them when the cloud is from before", async () => {
    vi.resetModules();
    const fresh = await import("./api");
    const where = { base: "https://api.shop.example", shop: "goldendragon.dan.partners" };
    const kept = { listed: [{ id: "eggs", nameEn: "Eggs", nameZh: "蛋" }], notGivenFor: [{ nameEn: "Chilli", nameZh: "辣椒" }] };
    const current = fake({ data: { order: { number: 3, lines: [{ number: 81, allergens: kept }] } } });
    expect((await fresh.loadOrder("a".repeat(32), { fetchImpl: current.fetchImpl, ...where })).lines[0].allergens).toEqual(kept);
    const asked = "lines { allergens { listed { id nameEn nameZh } notGivenFor { nameEn nameZh } } }";
    expect(String(current.seen[0].init.body)).toContain(asked);
    // Not of an order as it is placed: its own page reads it again.
    expect(fresh.orderFields(false)).not.toContain("allergens");
    const before: string[] = [];
    const older = (_input: RequestInfo | URL, init?: RequestInit) => {
      const query = String(JSON.parse(String(init?.body)).query);
      before.push(query);
      const body = query.includes("allergens") ? { errors: [{ message: 'Unknown field "allergens" on type "PublicLine".' }] } : { data: { order: { number: 3, lines: [{ number: 81 }] } } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    };
    expect((await fresh.loadOrder("a".repeat(32), { fetchImpl: older, ...where })).lines[0].allergens).toBeUndefined();
    expect(before).toHaveLength(2);
  });

  it("asks whether the bank has the payment (DAN-262), and asks again without it when the cloud is from before", async () => {
    // A copy of the module of its own: what an older cloud refuses is not asked for again, here or by any later test.
    vi.resetModules();
    const fresh = await import("./api");
    const where = { base: "https://api.shop.example", shop: "goldendragon.dan.partners" };
    const current = fake({ data: { order: { number: null, paymentAtBank: false } } });
    expect((await fresh.loadOrder("a".repeat(32), { fetchImpl: current.fetchImpl, ...where })).paymentAtBank).toBe(false);
    expect(String(current.seen[0].init.body)).toContain("paymentAtBank");
    // Never asked of an order as it is placed: that answer is always null.
    expect(fresh.orderFields(false)).not.toContain("paymentAtBank");
    const before: string[] = [];
    const older = (_input: RequestInfo | URL, init?: RequestInit) => {
      const query = String(JSON.parse(String(init?.body)).query);
      before.push(query);
      const body = query.includes("paymentAtBank") ? { errors: [{ message: 'Unknown field "paymentAtBank" on type "PublicOrder"' }] } : { data: { order: { number: 3 } } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    };
    expect((await fresh.loadOrder("a".repeat(32), { fetchImpl: older, ...where })).number).toBe(3);
    expect(before).toHaveLength(2);
    expect(before[1]).not.toContain("paymentAtBank");
    expect(fresh.orderFields()).not.toContain("paymentAtBank");
  });

  it("asks for the customer's own phone and whether their details can still be added (DAN-165)", async () => {
    const { fetchImpl, seen } = fake({ data: { order: { number: 3, phone: "", detailsOpen: true } } });
    const order = await loadOrder("a".repeat(32), { fetchImpl, base: "https://api.shop.example", shop: "goldendragon.dan.partners" });
    expect(String(JSON.parse(String(seen[0].init.body)).query)).toContain("phone detailsOpen");
    expect(order.detailsOpen).toBe(true);
  });

  it("sends the name and phone added after the order went, by its private link (DAN-165)", async () => {
    const { fetchImpl, seen } = fake({ data: { setMyDetails: { number: 3, customerName: "Sam", phone: "07700 900123", detailsOpen: true } } });
    const order = await setMyDetails("a".repeat(32), "Sam", "07700 900123", { fetchImpl, base: "https://api.shop.example", shop: "goldendragon.dan.partners" });
    const body = JSON.parse(String(seen[0].init.body)) as { query: string; variables: Record<string, unknown> };
    expect(body.query).toContain("setMyDetails(token: $token, customerName: $customerName, phone: $phone)");
    expect(body.variables).toEqual({ token: "a".repeat(32), customerName: "Sam", phone: "07700 900123" });
    expect(order.customerName).toBe("Sam");
    // Refused by the shop: the code comes back to say why.
    const refused = fake({ errors: [{ message: "No.", extensions: { code: "order_finished" } }] });
    await expect(setMyDetails("a".repeat(32), "Sam", "07700 900123", { fetchImpl: refused.fetchImpl, base: "https://api.shop.example", shop: "goldendragon.dan.partners" })).rejects.toMatchObject({ code: "order_finished" });
  });

  it("gives up an order that waits for its payment, by its private link (DAN-211, text 05)", async () => {
    const where = { base: "https://api.shop.example", shop: "goldendragon.dan.partners" };
    const { fetchImpl, seen } = fake({ data: { giveUpPayment: { status: "expired" } } });
    expect(await giveUpPayment("a".repeat(32), { fetchImpl, ...where })).toEqual({ status: "expired" });
    const body = JSON.parse(String(seen[0].init.body)) as { query: string; variables: Record<string, unknown> };
    expect(body.query).toBe("mutation GiveUp($token: String!) { giveUpPayment(token: $token) { status } }");
    expect(body.variables).toEqual({ token: "a".repeat(32) });
    // Each code of the cloud's table comes back to say what to do.
    for (const code of ["already_paid", "payment_processing", "payment_unavailable", "bank_transfer", "not_paying", "not_found", "rate_limited"]) {
      const refused = fake({ errors: [{ message: "No.", extensions: { code } }] });
      await expect(giveUpPayment("a".repeat(32), { fetchImpl: refused.fetchImpl, ...where })).rejects.toMatchObject({ code });
    }
  });

  it("posts to the cloud's /graphql, naming the shop, without cookies or a referrer", async () => {
    const { fetchImpl, seen } = fake({ data: { order: { number: 1 } } });
    await loadOrder("a".repeat(32), { fetchImpl, base: "https://api.shop.example", shop: "goldendragon.dan.partners" });
    expect(seen[0].url).toBe("https://api.shop.example/graphql?shop=goldendragon.dan.partners");
    expect(seen[0].init.credentials).toBe("omit");
    expect(seen[0].init.referrerPolicy).toBe("no-referrer");
  });

  it("sends dish numbers and quantities only; the server sets the prices", async () => {
    const { fetchImpl, seen } = fake({ data: { placeOrder: { token: "t", order: {} } } });
    await placeOrder(
      { customerName: "Alex", phone: "07700 900123", notes: "", lines: [{ number: 81, qty: 2 }], payWith: "at_shop", allergensConfirmed: true, table: "3" },
      { fetchImpl, base: "https://api.shop.example", shop: "goldendragon.dan.partners" },
    );
    const body = JSON.parse(String(seen[0].init.body)) as { variables: { input: Record<string, unknown> } };
    expect(body.variables.input.lines).toEqual([{ number: 81, qty: 2 }]);
    expect(body.variables.input.table).toBe("3");
    expect(JSON.stringify(body.variables)).not.toContain("Pence");
  });

  it("says how each dish is taken, and which add-ons are ticked; still no prices", async () => {
    const { fetchImpl, seen } = fake({ data: { placeOrder: { token: "t", order: {} } } });
    await placeOrder(
      { customerName: "Alex", phone: "07700 900123", notes: "", lines: [{ number: 81, qty: 2, options: ["large"], addons: ["sauce"] }], addons: ["bag"], payWith: "card", allergensConfirmed: true, table: null },
      { fetchImpl, base: "https://api.shop.example", shop: "goldendragon.dan.partners" },
    );
    const body = JSON.parse(String(seen[0].init.body)) as { variables: { input: Record<string, unknown> } };
    expect(body.variables.input.lines).toEqual([{ number: 81, qty: 2, options: ["large"], addons: ["sauce"] }]);
    expect(body.variables.input.addons).toEqual(["bag"]);
    expect(JSON.stringify(body.variables)).not.toContain("Pence");
  });

  it("sends a postcode typed in full-width letters in ordinary ones, and an address and the rest as typed (DAN-211, text 27)", async () => {
    const where = { base: "https://api.shop.example", shop: "goldendragon.dan.partners" };
    const typed = { address: "２７ Long Road", postcode: "ＲＧ１\u3000８ｅａ", phone: "０7700 900123" };
    const placed = fake({ data: { placeOrder: { token: "t", order: {} } } });
    await placeOrder(
      { ...typed, customerName: "Ｓａｍ", notes: "１ fork", lines: [{ number: 81, qty: 1 }], payWith: "at_shop", allergensConfirmed: true, table: null },
      { fetchImpl: placed.fetchImpl, ...where },
    );
    const quoted = fake({ data: { deliveryQuote: { token: "q", feePence: 250, expiresAt: "" } } });
    await deliveryQuote({ ...typed, lines: [{ number: 81, qty: 1 }] }, { fetchImpl: quoted.fetchImpl, ...where });
    const input = (seen: typeof placed.seen) => (JSON.parse(String(seen[0].init.body)) as { variables: { input: Record<string, unknown> } }).variables.input;
    expect(input(placed.seen)).toMatchObject({ address: typed.address, postcode: "RG1 8ea", phone: typed.phone, customerName: "Ｓａｍ", notes: "１ fork" });
    expect(input(quoted.seen)).toMatchObject({ address: typed.address, postcode: "RG1 8ea", phone: typed.phone });
    // An order with no postcode is sent with none.
    const collected = fake({ data: { placeOrder: { token: "t", order: {} } } });
    await placeOrder({ customerName: "Sam", phone: "", notes: "", lines: [], payWith: "at_shop", allergensConfirmed: true, table: null }, { fetchImpl: collected.fetchImpl, ...where });
    expect(input(collected.seen)).not.toHaveProperty("postcode");
  });

  it("asks the shop what a basket comes to", async () => {
    const answer = { totalPence: 1407, addons: [{ id: "service", nameEn: "Service charge", nameZh: "服務費", kind: "percent", value: 1000, amountPence: 134 }], lines: [] };
    const { fetchImpl, seen } = fake({ data: { quote: answer } });
    expect(await quote({ lines: [{ number: 81, qty: 2, options: ["large"], addons: [] }], addons: [] }, { fetchImpl, base: "https://api.shop.example", shop: "goldendragon.dan.partners" })).toEqual(answer);
    const body = JSON.parse(String(seen[0].init.body)) as { query: string; variables: { input: unknown } };
    expect(body.query).toContain("quote(input: $input)");
    expect(body.variables.input).toEqual({ lines: [{ number: 81, qty: 2, options: ["large"], addons: [] }], addons: [] });
  });

  it("marks the set meals the cloud says are short of a dish (DAN-261), and a cloud from before marks none", async () => {
    const set = (number: number) => ({ id: `item-${number}`, number, categoryId: "sets", soldOut: false, kind: "set", includes: [] });
    const catalog = { categories: [{ id: "sets" }], items: [set(100), set(101), set(102)] };
    const shop = { name: "Golden Dragon", theme: null };
    const shortSets = [{ number: 100, short: 25, reason: "SOLD_OUT" }, { number: 101, short: 26, reason: "OFF_MENU" }, { number: 999, short: 1, reason: "SOLD_OUT" }];
    const modern = fake({ data: { shop, catalog: { ...catalog, shortSets }, addons: [] } });
    const where = { base: "https://api.shop.example", shop: "goldendragon" };
    const now = await loadShop({ fetchImpl: modern.fetchImpl, ...where });
    expect(String(modern.seen[0].init.body)).toContain("catalog {\\n        shortSets { number short reason }");
    // Its own `soldOut` stays as the owner set it: an order that has it keeps it, for the guest to take off.
    expect(now.menu.items.map((item) => [item.number, item.soldOut, item.short])).toEqual([
      [100, false, { number: 25, reason: "sold_out" }],
      [101, false, { number: 26, reason: "off_menu" }],
      [102, false, undefined],
    ]);
    const seen: string[] = [];
    const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      seen.push(query);
      const body = query.includes(" shortSets {") ? { data: null, errors: [{ message: 'Unknown field "shortSets" on type "Catalog".' }] } : { data: { shop, catalog, addons: [] } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    };
    const before = await loadShop({ fetchImpl, ...where });
    expect(seen).toHaveLength(2);
    expect(before.menu.items.every((item) => item.short === undefined)).toBe(true);
    // It still knows all the rest: a key still goes with an order.
    expect(seen[1]).toContain(" tablePaysAtEnd");
    expect(knowsSendKeys()).toBe(true);
  });

  it("loads the menu with options and the shop's add-ons, and asks an older cloud again without each newer field", async () => {
    const shop = { name: "Golden Dragon", theme: null };
    const modern = fake({ data: { shop, catalog: { categories: [], items: [{ id: "item-81", options: [] }] }, addons: [{ id: "bag" }] } });
    const loaded = await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "goldendragon.dan.partners" });
    // An add-on that says no level is one from before them: on the bill, or on every dish.
    expect(loaded.menu.addons).toEqual([{ id: "bag", level: "bill", targets: [] }]);
    expect(String(modern.seen[0].init.body)).toContain("scope level targets");
    expect(String(modern.seen[0].init.body)).toContain("options { id");
    expect(String(modern.seen[0].init.body)).toContain("catalog {");
    // Every shop has the same words, written into the copy: none are asked for.
    expect(String(modern.seen[0].init.body)).not.toContain("words");
    expect(orderFields()).toContain("addons {");
    expect(orderFields()).toContain("paidPence");

    // An older cloud refuses the fields it does not know: asked again without them, one at a time.
    const seen: string[] = [];
    const newer = [" shortSets {", " tablePaysAtEnd", " serving {", " bookings {", " promoCodes", " demo }", "brand {", "acceptingOrders open", "level targets", "constraintGroups {", "payments { table {"];
    const older = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      seen.push(query);
      const body = newer.some((field) => query.includes(field)) ? { data: null, errors: [{ message: "Unknown field." }] } : { data: { shop, catalog: { categories: [], items: [{ id: "item-81" }] }, addons: [] } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    };
    const plain = await loadShop({ fetchImpl: older, base: "https://api.shop.example", shop: "goldendragon.dan.partners" });
    // Without when a table pays, then without what is served now, then without bookings, then without promo codes, then without whether it is a demo, then without the shop's colour and logo, then without open and closed, then without add-on levels, then without groups of constraints, then without each way's payments.
    expect(seen).toHaveLength(12);
    // Without which sets are short of a dish (DAN-261), before all of that.
    expect(seen[0]).toContain(" shortSets {");
    seen.shift();
    expect(seen[0]).not.toContain(" shortSets {");
    expect(seen[0]).toContain(" tablePaysAtEnd");
    seen.shift();
    expect(seen[0]).not.toContain(" tablePaysAtEnd");
    expect(seen[0]).toContain(" serving {");
    seen.shift();
    expect(seen[0]).not.toContain(" serving {");
    expect(seen[0]).toContain(" bookings {");
    seen.shift();
    expect(seen[0]).not.toContain(" bookings {");
    expect(seen[0]).toContain(" promoCodes");
    expect(seen[1]).not.toContain(" promoCodes");
    expect(seen[1]).toContain(" demo }");
    expect(seen[2]).not.toContain(" demo }");
    expect(seen[2]).toContain("brand { colour logo }");
    expect(seen[3]).not.toContain("brand {");
    expect(seen[3]).toContain("acceptingOrders open");
    expect(seen[4]).not.toContain("acceptingOrders open");
    expect(seen[4]).toContain("level targets");
    expect(seen[5]).not.toContain("level targets");
    expect(seen[5]).toContain("constraintGroups {");
    expect(seen[6]).not.toContain("constraintGroups {");
    expect(seen[6]).toContain("payments { table {");
    expect(seen[7]).not.toContain("payments { table {");
    // Options and add-ons are always asked for: every cloud knows them.
    for (const query of seen) {
      expect(query).toContain("options { id");
      expect(query).toContain("addons { id");
      expect(query).not.toContain("words");
    }
    expect(plain.menu.addons).toEqual([]);
    expect(plain.menu.items[0].id).toBe("item-81");
    // Orders are then asked for as that cloud knows them: with their add-ons, without what was paid online.
    expect(orderFields()).toContain("addons {");
    expect(orderFields()).not.toContain("paidPence");
    await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "goldendragon.dan.partners" });
    expect(orderFields()).toContain("paidPence");
  });

  it("takes only the cloud's word for a field it does not know as an older cloud (DAN-211, text 71)", async () => {
    const where = { base: "https://api.shop.example", shop: "goldendragon" };
    const data = { shop: { name: "Golden Dragon", theme: {} }, catalog: { categories: [], items: [] }, addons: [] };
    await loadShop({ fetchImpl: fake({ data }).fetchImpl, ...where });
    // An error with no code and any other words, or an answer with no data: thrown, with nothing asked again.
    for (const [body, status] of [
      [{ data: null, errors: [{ message: "Internal server error." }] }, 200],
      [{ data: null, errors: [{ message: 'Unknown argument "nope" on field "name" of type "PublicShop".' }] }, 200],
      [{ data: null }, 500],
    ] as const) {
      const faulty = fake(body, status);
      await expect(loadShop({ fetchImpl: faulty.fetchImpl, ...where })).rejects.toMatchObject({ code: "error" });
      expect(faulty.seen).toHaveLength(1);
      expect(knowsSendKeys()).toBe(true);
    }
    // The cloud's own words, as it says them.
    const said = 'Unknown field "tablePaysAtEnd" on type "PublicOrdering". Did you mean "tablePaysAtEndX"?';
    const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      const body = query.includes(" tablePaysAtEnd") ? { data: null, errors: [{ message: said }] } : { data };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    };
    await loadShop({ fetchImpl, ...where });
    expect(knowsSendKeys()).toBe(false);
    await loadShop({ fetchImpl: fake({ data }).fetchImpl, ...where });
    expect(knowsSendKeys()).toBe(true);
  });

  it("asks for the shop's colour and logo (DAN-92): the colour paints the pages, and a cloud from before keeps its theme", async () => {
    const hash = "b".repeat(64);
    const shop = { name: "Golden Dragon", theme: { preset: "seal" }, ordering: { acceptingOrders: true, open: true }, brand: { colour: "#1f6f4a", logo: `images/${hash}` } };
    const modern = fake({ data: { shop, catalog: { categories: [], items: [] }, addons: [] } });
    const now = await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(modern.seen).toHaveLength(1);
    expect(String(modern.seen[0].init.body)).toContain("brand { colour logo }");
    expect(now.shop.brand?.logo).toBe(`images/${hash}`);
    // In the site's own look (DAN-100): its warm paper, led by the shop's colour.
    expect(now.shop.theme).toMatchObject({ preset: "custom", typeface: "plex", custom: { accent: "#1f6f4a", paper: "#f4efe4" } });
    const seen: string[] = [];
    const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      seen.push(query);
      const body = query.includes("brand {")
        ? { data: null, errors: [{ message: 'Unknown field "brand" on type "PublicShop".' }] }
        : { data: { shop: { name: "Golden Dragon", theme: { preset: "seal" }, ordering: { acceptingOrders: true, open: true } }, catalog: { categories: [], items: [] }, addons: [] } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    };
    const before = await loadShop({ fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    // Without when a table pays, what is served now, bookings, promo codes and whether it is a demo first, then without the colour and logo.
    expect(seen).toHaveLength(8);
    expect(before.shop.brand).toBeUndefined();
    expect(before.shop.theme.preset).toBe("seal");
  });

  it("asks whether the shop is a demo (DAN-110), and reads a cloud from before as a real shop", async () => {
    const shop = { name: "Takoyaki Party", theme: null, ordering: { acceptingOrders: true, open: true }, brand: { colour: "#e8590c", logo: null }, demo: true };
    const modern = fake({ data: { shop, catalog: { categories: [], items: [] }, addons: [] } });
    // No address name is special: `demo` is asked of the cloud like any shop, and its answer says it is a demo.
    const now = await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "demo" });
    expect(modern.seen).toHaveLength(1);
    expect(modern.seen[0].url).toBe("https://api.shop.example/graphql?shop=demo");
    expect(String(modern.seen[0].init.body)).toContain(" demo ");
    expect(now.shop.demo).toBe(true);
    // A real shop's answer says false; one without the field is a real shop.
    const real = fake({ data: { shop: { ...shop, demo: false }, catalog: { categories: [], items: [] }, addons: [] } });
    expect((await loadShop({ fetchImpl: real.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" })).shop.demo).toBe(false);
    const seen: string[] = [];
    const before = { name: shop.name, theme: null, ordering: shop.ordering, brand: shop.brand };
    const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      seen.push(query);
      const body = query.includes(" demo") ? { data: null, errors: [{ message: 'Unknown field "demo" on type "PublicShop".' }] } : { data: { shop: before, catalog: { categories: [], items: [] }, addons: [] } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    };
    const older = await loadShop({ fetchImpl, base: "https://api.shop.example", shop: "demo" });
    // Without when a table pays, what is served now, bookings and promo codes first, then without whether it is a demo.
    expect(seen).toHaveLength(7);
    expect(older.shop.demo).toBe(false);
  });

  it("never asks for the column preset: one board for every shop (DAN-118)", async () => {
    const shop = { name: "Golden Dragon", theme: null, ordering: { acceptingOrders: true, open: true } };
    const modern = fake({ data: { shop, catalog: { categories: [], items: [] }, addons: [] } });
    await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(modern.seen).toHaveLength(1);
    expect(String(modern.seen[0].init.body)).not.toContain("boardPreset");
  });

  it("asks whether the shop is open (DAN-88), and reads a cloud from before as open whenever it takes orders", async () => {
    const shop = { name: "Golden Dragon", theme: null, ordering: { acceptingOrders: false, open: false } };
    const modern = fake({ data: { shop, catalog: { categories: [], items: [] }, addons: [] } });
    const now = await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(String(modern.seen[0].init.body)).toContain("ordering { acceptingOrders open");
    expect(now.shop.ordering?.open).toBe(false);
    const seen: string[] = [];
    const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      seen.push(query);
      const body = query.includes("acceptingOrders open")
        ? { data: null, errors: [{ message: 'Unknown field "open" on type "PublicOrdering".' }] }
        : { data: { shop: { name: "Golden Dragon", theme: null, ordering: { acceptingOrders: true } }, catalog: { categories: [], items: [] }, addons: [] } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    };
    const before = await loadShop({ fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    // Asked with when a table pays, what is served now, bookings, promo codes, whether it is a demo, the shop's colour and open and closed, then without each in turn.
    expect(seen).toHaveLength(9);
    expect(before.shop.ordering?.open).toBeUndefined();
  });

  it("reads a cloud from before add-on levels: an add-on on dishes is on every one of them (DAN-86)", async () => {
    const shop = { name: "Golden Dragon", theme: null };
    const seen: string[] = [];
    const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      seen.push(query);
      const body = query.includes("level targets")
        ? { data: null, errors: [{ message: 'Unknown field "level" on type "Addon".' }] }
        : { data: { shop, catalog: { categories: [], items: [] }, addons: [{ id: "sauce", scope: "item" }, { id: "bag", scope: "bill" }], constraintGroups: [] } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    };
    const loaded = await loadShop({ fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    // Asked with when a table pays, what is served now, bookings, promo codes, whether it is a demo, the colour, open and closed and levels, then without each in turn.
    expect(seen).toHaveLength(10);
    expect(seen[8]).toContain("constraintGroups {");
    expect(loaded.menu.addons).toEqual([
      { id: "sauce", scope: "item", level: "category", targets: [] },
      { id: "bag", scope: "bill", level: "bill", targets: [] },
    ]);
    // A cloud that knows them is taken at its word.
    const modern = fake({ data: { shop, catalog: { categories: [], items: [] }, addons: [{ id: "egg", scope: "item", level: "item", targets: ["item-81"] }] } });
    const now = await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(now.menu.addons).toEqual([{ id: "egg", scope: "item", level: "item", targets: ["item-81"] }]);
  });

  it("asks a cloud from before payment per way of ordering without it, and loads the rest as before", async () => {
    const shop = { name: "Golden Dragon", theme: null, ordering: { card: true, payInPerson: true } };
    const seen: string[] = [];
    const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      seen.push(query);
      const body = query.includes("payments { table {")
        ? { data: null, errors: [{ message: 'Unknown field "payments" on type "PublicOrdering".' }] }
        : { data: { shop, catalog: { categories: [], items: [] }, addons: [{ id: "bag" }] } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    };
    const loaded = await loadShop({ fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(seen).toHaveLength(12);
    expect(seen[11]).not.toContain("payments { table {");
    expect(seen[11]).toContain("options { id");
    expect(loaded.shop.ordering?.payments).toBeUndefined();
    expect(loaded.menu.addons).toEqual([{ id: "bag", level: "bill", targets: [] }]);
  });

  it("loads the shop's groups of constraints with it, and gives a cloud from before them the allergens alone", async () => {
    const shop = { name: "Golden Dragon", theme: null };
    const legal = { id: "g-legal", nameEn: "Legal", nameZh: "Legal", entries: [{ id: "e-18", nameEn: "18+", nameZh: "18+" }], confirmEn: "I am 18 or over.", confirmZh: "I am 18 or over.", ask: "when_tagged", on: true };
    const allergens = { id: "allergens", nameEn: "Allergens", nameZh: "致敏原", entries: [], confirmEn: "Checked.", confirmZh: "Checked.", ask: "every_order", on: false };
    const modern = fake({ data: { constraintGroups: [allergens, legal], shop, catalog: { categories: [], items: [{ id: "item-81", allergens: [], constraints: ["g-legal/e-18"] }] }, addons: [] } });
    const loaded = await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(modern.seen).toHaveLength(1);
    expect(String(modern.seen[0].init.body)).toContain("allergens constraints");
    expect(loaded.groups.map((group) => [group.id, group.on, group.ask])).toEqual([
      ["allergens", false, "every_order"],
      ["g-legal", true, "when_tagged"],
    ]);
    expect(knowsConstraints()).toBe(true);

    // A cloud from before groups: asked again without them. It has the allergens alone, switched on.
    const older = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      const body = query.includes("constraint") ? { data: null, errors: [{ message: 'Unknown field "constraintGroups" on type "Query".' }] } : { data: { shop, catalog: { categories: [], items: [] }, addons: [] } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    };
    const before = await loadShop({ fetchImpl: older, base: "https://api.shop.example", shop: "goldendragon" });
    expect(before.groups.map((group) => [group.id, group.on])).toEqual([["allergens", true]]);
    // The order is then sent without the groups confirmed: that cloud does not know the field.
    expect(knowsConstraints()).toBe(false);
    await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(knowsConstraints()).toBe(true);
  });

  it("asks whether the shop takes promo codes (DAN-67), and a cloud from before has no code field", async () => {
    const shop = { name: "Golden Dragon", theme: null, ordering: { acceptingOrders: true, open: true, promoCodes: true } };
    const modern = fake({ data: { shop, catalog: { categories: [], items: [] }, addons: [] } });
    const now = await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(modern.seen).toHaveLength(1);
    expect(String(modern.seen[0].init.body)).toContain("ordering { acceptingOrders open promoCodes");
    expect(now.shop.ordering.promoCodes).toBe(true);
    const seen: string[] = [];
    const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      seen.push(query);
      const body = query.includes(" promoCodes")
        ? { data: null, errors: [{ message: 'Unknown field "promoCodes" on type "PublicOrdering".' }] }
        : { data: { shop: { ...shop, ordering: { acceptingOrders: true, open: true } }, catalog: { categories: [], items: [] }, addons: [] } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    };
    const before = await loadShop({ fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    // Without when a table pays, what is served now and bookings first, then without promo codes.
    expect(seen).toHaveLength(6);
    expect(seen[5]).toContain("ordering { acceptingOrders open");
    expect(seen[5]).not.toContain(" promoCodes");
    expect(before.shop.ordering.promoCodes).toBeUndefined();
  });

  it("asks when a table pays (DAN-239), and sends a cloud from before no key with an order (DAN-257)", async () => {
    const shop = { name: "Golden Dragon", theme: null, ordering: { acceptingOrders: true, open: true, promoCodes: false, tablePaysAtEnd: true } };
    const modern = fake({ data: { shop, catalog: { categories: [], items: [] }, addons: [] } });
    const now = await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(modern.seen).toHaveLength(1);
    expect(String(modern.seen[0].init.body)).toContain("ordering { acceptingOrders open promoCodes tablePaysAtEnd");
    expect(now.shop.ordering.tablePaysAtEnd).toBe(true);
    expect(knowsSendKeys()).toBe(true);
    const seen: string[] = [];
    const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      seen.push(query);
      const body = query.includes(" tablePaysAtEnd")
        ? { data: null, errors: [{ message: 'Unknown field "tablePaysAtEnd" on type "PublicOrdering".' }] }
        : { data: { shop: { name: "Golden Dragon", theme: null, ordering: { acceptingOrders: true, open: true } }, catalog: { categories: [], items: [] }, addons: [] } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    };
    const before = await loadShop({ fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(seen).toHaveLength(3);
    expect(seen[2]).toContain(" serving {");
    expect(before.shop.ordering.tablePaysAtEnd).toBeUndefined();
    expect(knowsSendKeys()).toBe(false);
    await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(knowsSendKeys()).toBe(true);
  });

  it("asks whether the shop takes bookings (DAN-157), and a cloud from before offers none", async () => {
    const shop = { name: "Golden Dragon", theme: null, ordering: { acceptingOrders: true, open: true }, bookings: { offered: true, largestParty: 8, daysAhead: 30 } };
    const modern = fake({ data: { shop, catalog: { categories: [], items: [] }, addons: [] } });
    const now = await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(modern.seen).toHaveLength(1);
    expect(String(modern.seen[0].init.body)).toContain("bookings { offered largestParty daysAhead }");
    expect(now.shop.bookings).toEqual({ offered: true, largestParty: 8, daysAhead: 30 });
    const seen: string[] = [];
    const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      seen.push(query);
      const body = query.includes(" bookings {")
        ? { data: null, errors: [{ message: 'Unknown field "bookings" on type "PublicShop".' }] }
        : { data: { shop: { name: "Golden Dragon", theme: null, ordering: { acceptingOrders: true, open: true } }, catalog: { categories: [], items: [] }, addons: [] } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    };
    const before = await loadShop({ fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    // Asked with when a table pays, what is served now and bookings first, then without each and with everything else.
    expect(seen).toHaveLength(5);
    expect(seen[4]).not.toContain(" bookings {");
    expect(seen[4]).toContain(" promoCodes");
    expect(before.shop.bookings).toBeUndefined();
  });

  it("asks what the shop is serving now (DAN-166), and a cloud from before serves everything on its menu", async () => {
    const shop = { name: "Golden Dragon", theme: null, ordering: { acceptingOrders: true, open: true } };
    // Breakfast is on; the lunch set is served all day, and its dish of a category that is not served comes with it.
    const catalog = {
      categories: [{ id: "breakfast", nameEn: "Breakfast", nameZh: "早餐", sort: 0 }, { id: "sets", nameEn: "Sets", nameZh: "套餐", sort: 1 }],
      items: [{ id: "item-12", number: 12, categoryId: "breakfast" }, { id: "item-40", number: 40, categoryId: "sets" }, { id: "item-81", number: 81, categoryId: "rice" }],
    };
    const serving = { nothing: false, changesAt: "2026-12-17T11:30:00Z", menus: [{ id: "m1", nameEn: "Breakfast", nameZh: "早餐", until: "11:30" }], next: null };
    const modern = fake({ data: { shop, catalog, addons: [], serving } });
    const now = await loadShop({ fetchImpl: modern.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(modern.seen).toHaveLength(1);
    expect(String(modern.seen[0].init.body)).toContain("serving { nothing changesAt menus { id nameEn nameZh until } next { at time daysAhead nameEn nameZh } }");
    expect(now.menu.serving).toEqual({ menus: [{ id: "m1", nameEn: "Breakfast", nameZh: "早餐", until: "11:30" }], changesAt: "2026-12-17T11:30:00Z", nothing: false, next: null });
    // The set's dish is kept to show what is in the set, and cannot be ordered alone.
    expect(now.menu.items.map((item) => [item.number, item.notServed ?? false])).toEqual([
      [12, false],
      [40, false],
      [81, true],
    ]);
    // A shop without menus by time of day says nothing is served by the clock: everything on its menu is.
    const plain = fake({ data: { shop, catalog, addons: [], serving: { nothing: false, changesAt: null, menus: [], next: null } } });
    expect((await loadShop({ fetchImpl: plain.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" })).menu.serving).toBeNull();

    const seen: string[] = [];
    const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      seen.push(query);
      const body = query.includes(" serving {") ? { data: null, errors: [{ message: 'Unknown field "serving" on type "PublicQuery".' }] } : { data: { shop, catalog: { categories: catalog.categories, items: catalog.items.slice(0, 2) }, addons: [] } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    };
    const before = await loadShop({ fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    // Asked with when a table pays and what is served now first, then without each and with everything else.
    expect(seen).toHaveLength(4);
    expect(seen[3]).not.toContain(" serving {");
    expect(seen[3]).toContain(" bookings {");
    expect(before.menu.serving).toBeNull();
    expect(before.menu.items.every((item) => !item.notServed)).toBe(true);
  });

  it("prices a basket with a promo code, for the way of ordering and the phone number, and asks for what it takes off", async () => {
    const { fetchImpl, seen } = fake({ data: { quote: { totalPence: 702, addons: [], lines: [], promo: { code: "LUNCH10", kind: "percent", value: 1000, amountPence: -78 }, beforePromoPence: 780, promoNeedsPhone: true } } });
    const got = await quote({ lines: [{ number: 81, qty: 2 }], addons: [], promoCode: "LUNCH10", fulfilment: "collection", phone: "07700 900123" }, { fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    const body = JSON.parse(String(seen[0].init.body)) as { query: string; variables: { input: Record<string, unknown> } };
    expect(body.query).toContain("promo { code kind value amountPence } beforePromoPence promoNeedsPhone");
    expect(body.variables.input).toEqual({ lines: [{ number: 81, qty: 2 }], addons: [], promoCode: "LUNCH10", fulfilment: "collection", phone: "07700 900123" });
    expect(got.promo?.amountPence).toBe(-78);
    expect(got.promoNeedsPhone).toBe(true);
    // Without a code, nothing about codes is asked: a cloud from before prices it as ever.
    const plain = fake({ data: { quote: { totalPence: 780, addons: [], lines: [] } } });
    await quote({ lines: [{ number: 81, qty: 2 }] }, { fetchImpl: plain.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(String(plain.seen[0].init.body)).not.toContain("promo");
  });

  it("passes what the shop sent beside a refusal: a code's first day or its minimum (DAN-67)", async () => {
    const { fetchImpl } = fake({ data: null, errors: [{ message: "This code starts on 2026-12-12.", extensions: { code: "promo_not_started", startsOn: "2026-12-12" } }] });
    const refused = await quote({ lines: [{ number: 81, qty: 1 }], promoCode: "SOON" }, { fetchImpl, base: "https://api.shop.example", shop: "goldendragon" }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).code).toBe("promo_not_started");
    expect((refused as ApiError).details).toEqual({ startsOn: "2026-12-12" });
  });

  it("asks a placed order with a code for what it took off and whether it was free, and every order for both with the newer fields", async () => {
    const { fetchImpl, seen } = fake({ data: { placeOrder: { token: "a".repeat(32), order: { payment: { method: "card", status: "paid", free: true } } } } });
    await placeOrder(
      { customerName: "", phone: "", notes: "", lines: [{ number: 81, qty: 1 }], payWith: "card", allergensConfirmed: true, table: null, promoCode: "FREE" },
      { fetchImpl, base: "https://api.shop.example", shop: "goldendragon" },
    );
    expect(String(seen[0].init.body)).toContain("promo { code kind value amountPence } payment { free }");
    const plain = fake({ data: { placeOrder: { token: "a".repeat(32), order: {} } } });
    await placeOrder({ customerName: "A", phone: "07700 900123", notes: "", lines: [{ number: 81, qty: 1 }], payWith: "at_shop", allergensConfirmed: true, table: null }, { fetchImpl: plain.fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(String(plain.seen[0].init.body)).not.toContain("promo {");
    expect(orderFields(true)).toContain("promo { code kind value amountPence } payment { free }");
    expect(orderFields(false)).not.toContain("promo {");
    // Which way it was paid online, with the same newer fields (DAN-244).
    expect(orderFields(true)).toContain("payment { onlineWay }");
    expect(orderFields(false)).not.toContain("onlineWay");
  });

  it("passes the server's error code through", async () => {
    const { fetchImpl } = fake({ data: null, errors: [{ message: "Busy", extensions: { code: "busy" } }] });
    await expect(call("{ shop { name } }", {}, { fetchImpl, base: "https://api.shop.example", shop: "goldendragon.dan.partners" })).rejects.toEqual(new ApiError("busy", "Busy"));
    const refused = fake({ errors: [{ message: "No", extensions: { code: "forbidden_origin" } }] }, 403);
    await expect(call("{ x }", {}, { fetchImpl: refused.fetchImpl, base: "https://x.example", shop: "goldendragon" })).rejects.toMatchObject({ code: "forbidden_origin" });
  });

  it("says so when no shop is set up, and when the shop cannot be reached", async () => {
    await expect(call("{ x }", {}, { base: null })).rejects.toMatchObject({ code: "not_configured" });
    await expect(call("{ x }", {}, { base: "https://x.example", shop: null })).rejects.toMatchObject({ code: "not_configured" });
    const down = () => Promise.reject(new TypeError("failed to fetch"));
    await expect(call("{ x }", {}, { fetchImpl: down, base: "https://x.example", shop: "goldendragon" })).rejects.toMatchObject({ code: "unreachable" });
  });

  it("takes a gateway's page, or an answer cut short, for a shop that cannot be reached, and never for an older one (DAN-259)", async () => {
    const where = { base: "https://api.shop.example", shop: "goldendragon.dan.partners" };
    let asked = 0;
    const page = (body: string, status: number) => () => {
      asked += 1;
      return Promise.resolve(new Response(body, { status }));
    };
    for (const [body, status] of [["<html>Bad gateway</html>", 502], ['{"data":{"order":{"num', 200], ["", 504]] as const) {
      asked = 0;
      await expect(loadOrder("a".repeat(32), { fetchImpl: page(body, status), ...where })).rejects.toMatchObject({ code: "unreachable" });
      expect(asked).toBe(1);
    }
    // The shop's own word that it could not is one, however it is sent.
    await expect(call("{ __typename }", {}, { fetchImpl: page('{"data":null}', 500), ...where })).rejects.toMatchObject({ code: "error" });
  });

  it("gives a question up when it is told to (DAN-259)", async () => {
    const given = new AbortController();
    const never = (_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("given up"))));
    const asking = loadOrder("a".repeat(32), { fetchImpl: never, base: "https://api.shop.example", shop: "goldendragon.dan.partners", signal: given.signal });
    given.abort();
    await expect(asking).rejects.toMatchObject({ code: "unreachable" });
  });

  it("only looks up well-formed private links", () => {
    expect(isToken("0123456789abcdef0123456789abcdef")).toBe(true);
    for (const bad of ["", "abc", "0123456789ABCDEF0123456789ABCDEF", "../../graphql", "g".repeat(32)]) expect(isToken(bad)).toBe(false);
  });
  it("asks the cloud for its notification key, and offers nothing where there is none (DAN-187)", async () => {
    const base = "https://cloud.dan.partners";
    const yes = fake({ data: { pushKey: "BKey" } });
    expect(await pushKey({ base, shop: "golden", fetchImpl: yes.fetchImpl })).toBe("BKey");
    expect(JSON.parse(String(yes.seen[0].init.body)).query).toContain("pushKey");
    // A cloud with no key, an older cloud that does not know the question, and no answer at all.
    expect(await pushKey({ base, shop: "golden", fetchImpl: fake({ data: { pushKey: null } }).fetchImpl })).toBeNull();
    expect(await pushKey({ base, shop: "golden", fetchImpl: fake({ errors: [{ message: 'Unknown field "pushKey"' }] }).fetchImpl })).toBeNull();
    expect(await pushKey({ base, shop: "golden", fetchImpl: () => Promise.reject(new Error("offline")) })).toBeNull();
  });

  it("gives the cloud a phone's notification address for one order, by its private link (DAN-187)", async () => {
    const base = "https://cloud.dan.partners";
    const token = "a".repeat(64);
    const phone = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: "phone-key", auth: "phone-secret" };
    const ok = fake({ data: { notifyMe: "0123456789abcdef0123456789abcdef" } });
    expect(await notifyMe(token, phone, "zh", { base, shop: "golden", fetchImpl: ok.fetchImpl })).toBe("0123456789abcdef0123456789abcdef");
    const sent = JSON.parse(String(ok.seen[0].init.body));
    expect(sent.variables).toEqual({ token, ...phone, locale: "zh" });
    expect(sent.query).toMatch(/notifyMe\(token: \$token, endpoint: \$endpoint, p256dh: \$p256dh, auth: \$auth, locale: \$locale\)/);
    const refused = fake({ errors: [{ message: "The order is ready.", extensions: { code: "already_ready" } }] });
    await expect(notifyMe(token, phone, "en", { base, shop: "golden", fetchImpl: refused.fetchImpl })).rejects.toMatchObject({ code: "already_ready" });
  });
});

/**
 * A line that answers nothing (DAN-211, text 70). The stand-in gives up as the browser's fetch does when its signal
 * says so: before the first byte by refusing, after it by breaking the answer off.
 */
describe("a request that gets no answer", () => {
  const where = { base: "https://api.shop.example", shop: "goldendragon.dan.partners" };
  const READ = "query { menuLanguages }";
  const CHANGE = "mutation Place { placeOrder }";

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const gaveUp = () => new DOMException("The operation was aborted.", "AbortError");
  /** `after`: when the answer comes, if it does. `started`: its first bytes come at once, and the rest then or never. */
  function line({ after, started = false, body = { data: { done: true } } as unknown }: { after?: number; started?: boolean; body?: unknown } = {}) {
    const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) return reject(gaveUp());
        const whole = JSON.stringify(body);
        if (started) {
          const bytes = new TextEncoder();
          const stream = new ReadableStream<Uint8Array>({
            start(answer) {
              answer.enqueue(bytes.encode(whole.slice(0, 4)));
              const rest = after === undefined ? undefined : setTimeout(() => (answer.enqueue(bytes.encode(whole.slice(4))), answer.close()), after);
              signal?.addEventListener("abort", () => (clearTimeout(rest), answer.error(gaveUp())));
            },
          });
          return resolve(new Response(stream, { status: 200 }));
        }
        const answered = after === undefined ? undefined : setTimeout(() => resolve(new Response(whole, { status: 200 })), after);
        signal?.addEventListener("abort", () => (clearTimeout(answered), reject(gaveUp())));
      });
    return { fetchImpl: fetchImpl as typeof fetch, ...where };
  }

  /** How the request stands: still out, answered, or refused with a code. */
  function watch(request: Promise<unknown>) {
    const seen: { answer?: unknown; code?: string } = {};
    void request.then(
      (answer) => void (seen.answer = answer),
      (error: unknown) => void (seen.code = error instanceof ApiError ? error.code : String(error)),
    );
    return seen;
  }

  async function unreachableAt(seen: ReturnType<typeof watch>, ms: number) {
    await vi.advanceTimersByTimeAsync(ms - 1);
    expect(seen).toEqual({});
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual({ code: "unreachable" });
    expect(vi.getTimerCount()).toBe(0);
  }

  it("counts what is only read as not reached after 15 seconds, and not before", async () => {
    await unreachableAt(watch(call(READ, {}, line())), 15_000);
    await unreachableAt(watch(call("{ pushKey }", {}, line())), 15_000);
  });

  it("gives what changes something 30 seconds, and not less", async () => {
    await unreachableAt(watch(call(CHANGE, {}, line())), 30_000);
    await unreachableAt(watch(call(`\n  ${CHANGE}`, {}, line())), 30_000);
  });

  it("counts the time until the answer has been read whole", async () => {
    await unreachableAt(watch(call(READ, {}, line({ started: true }))), 15_000);
    await unreachableAt(watch(call(CHANGE, {}, line({ started: true }))), 30_000);
  });

  it("delivers a slow answer, and leaves no timer behind", async () => {
    for (const started of [false, true]) {
      const seen = watch(call(READ, {}, line({ after: 12_000, started })));
      await vi.advanceTimersByTimeAsync(12_000);
      expect(seen).toEqual({ answer: { done: true } });
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it("leaves no timer behind a refusal or a line that drops", async () => {
    const refused = watch(call(CHANGE, {}, line({ after: 1000, body: { errors: [{ message: "No.", extensions: { code: "sold_out" } }] } })));
    await vi.advanceTimersByTimeAsync(1000);
    expect(refused).toEqual({ code: "sold_out" });
    const dropped = watch(call(READ, {}, { fetchImpl: () => Promise.reject(new TypeError("Failed to fetch")), ...where }));
    await vi.advanceTimersByTimeAsync(0);
    expect(dropped).toEqual({ code: "unreachable" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not cut off a Square card payment", async () => {
    const seen = watch(paySquareOrder("a".repeat(32), "cnon:card", line({ after: 90_000, body: { data: { paySquareOrder: { number: 3 } } } })));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen).toEqual({});
    await vi.advanceTimersByTimeAsync(30_000);
    expect(seen).toEqual({ answer: { number: 3 } });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("can be given another limit, or none", async () => {
    await unreachableAt(watch(call(READ, {}, { ...line(), limitMs: 2000 })), 2000);
    const seen = watch(call(READ, {}, { ...line({ after: 90_000 }), limitMs: null }));
    await vi.advanceTimersByTimeAsync(90_000);
    expect(seen).toEqual({ answer: { done: true } });
  });

  it("is still given up by its caller's own signal, at once", async () => {
    for (const started of [false, true]) {
      const caller = new AbortController();
      const seen = watch(call(CHANGE, {}, { ...line({ started }), signal: caller.signal }));
      await vi.advanceTimersByTimeAsync(1000);
      caller.abort();
      await vi.advanceTimersByTimeAsync(0);
      expect(seen).toEqual({ code: "unreachable" });
      expect(vi.getTimerCount()).toBe(0);
    }

    // Nothing is left listening on the caller's signal, answered or given up: a caller may ask many times with one.
    for (const after of [1000, undefined]) {
      const caller = new AbortController();
      const added = vi.spyOn(caller.signal, "addEventListener");
      const removed = vi.spyOn(caller.signal, "removeEventListener");
      const seen = watch(call(READ, {}, { ...line({ after }), signal: caller.signal }));
      await vi.advanceTimersByTimeAsync(15_000);
      expect(seen).toEqual(after ? { answer: { done: true } } : { code: "unreachable" });
      expect(added).toHaveBeenCalledOnce();
      expect(removed).toHaveBeenCalledWith("abort", added.mock.calls[0][1]);
    }
    // Given up before it was asked.
    const gone = new AbortController();
    gone.abort();
    const seen = watch(call(READ, {}, { ...line(), signal: gone.signal }));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual({ code: "unreachable" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a cloud from before the ids of an order's dishes (DAN-211, text 81)", () => {
  const where = { base: "https://api.shop.example", shop: "goldendragon.dan.partners" };
  // Word for word what the older cloud answers.
  const refusal = (field: string, at = "input.lines.0", type = "CreateOrderLine") => ({ data: null, errors: [{ message: `Invalid value for argument "${at}", unknown field "${field}" of type "${type}"`, locations: [{ line: 1, column: 55 }] }] });
  const rice = { number: 81, itemId: "rice", qty: 1 };
  const order = { customerName: "Sam", phone: "", notes: "", lines: [rice], payWith: "at_shop" as const, allergensConfirmed: true, table: null, sendKey: "one-key-of-this-order" };

  /** A page newly opened, which has not heard what the cloud knows. */
  const fresh = async () => {
    vi.resetModules();
    return import("./api");
  };
  /** A cloud that answers as the older one does for an order's own field: refused while the order has the list. */
  function listRefused() {
    const seen: { variables: { input: Record<string, unknown> & { lines: object[] } } }[] = [];
    const fetchImpl = (_: RequestInfo | URL, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body)) as (typeof seen)[number];
      seen.push(sent);
      const answer = "confirmedEntries" in sent.variables.input ? refusal("confirmedEntries", "input", "PlaceOrderInput") : { data: { placeOrder: { token: "t", order: {} }, quote: {} } };
      return Promise.resolve(new Response(JSON.stringify(answer)));
    };
    return { fetchImpl, seen };
  }

  it("sends a table's order once more without the list it was refused for, and the ids go with it", async () => {
    const api = await fresh();
    const cloud = listRefused();
    // A table's order: no lines of its own.
    await api.placeOrder({ ...order, lines: [], confirmed: ["allergens"], confirmedEntries: ["allergens/eggs"] }, { fetchImpl: cloud.fetchImpl, ...where });
    expect(cloud.seen.map((sent) => "confirmedEntries" in sent.variables.input)).toEqual([true, false]);
    expect(cloud.seen[1].variables.input).toMatchObject({ confirmed: ["allergens"], allergensConfirmed: true, sendKey: order.sendKey });
    // They came with one round of the cloud, which has neither.
    await api.quote({ lines: [rice] }, { fetchImpl: cloud.fetchImpl, ...where });
    expect(cloud.seen[2].variables.input.lines).toEqual([{ number: 81, qty: 1 }]);
    expect(cloud.seen).toHaveLength(3);
  });

  /** A cloud that answers as the older one does: refused while a line has an id. */
  function olderCloud(data: unknown) {
    const seen: { variables: { input?: { lines: object[]; sendKey?: string }; line?: object } }[] = [];
    const fetchImpl = (_: RequestInfo | URL, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body)) as (typeof seen)[number];
      seen.push(sent);
      return Promise.resolve(new Response(JSON.stringify(JSON.stringify(sent.variables).includes("itemId") ? refusal("itemId") : { data })));
    };
    return { fetchImpl, seen };
  }

  it("sends the same order once more without them, with the same key, and leaves them out from then on", async () => {
    const api = await fresh();
    const cloud = olderCloud({ placeOrder: { token: "t", order: {} }, quote: {}, deliveryQuote: {} });
    await expect(api.placeOrder(order, { fetchImpl: cloud.fetchImpl, ...where })).resolves.toMatchObject({ token: "t" });
    expect(cloud.seen.map((sent) => sent.variables.input)).toMatchObject([{ lines: [rice], sendKey: order.sendKey }, { lines: [{ number: 81, qty: 1 }], sendKey: order.sendKey }]);
    expect(cloud.seen[1].variables.input?.lines).toEqual([{ number: 81, qty: 1 }]);
    await api.quote({ lines: [rice] }, { fetchImpl: cloud.fetchImpl, ...where });
    await api.deliveryQuote({ address: "1 High Street", postcode: "RG1 8EA", phone: "07700900000", lines: [rice] }, { fetchImpl: cloud.fetchImpl, ...where });
    await api.call("mutation Add($line: CreateOrderLine!) { x }", { line: rice }, { fetchImpl: cloud.fetchImpl, ...where });
    // Not asked twice in vain.
    expect(cloud.seen).toHaveLength(5);
    expect(cloud.seen.slice(2).some((sent) => JSON.stringify(sent.variables).includes("itemId"))).toBe(false);
    // What the caller handed over is as it was.
    expect(order.lines).toEqual([rice]);
  });

  it("asks two requests that are out together again, each once", async () => {
    const api = await fresh();
    const cloud = olderCloud({ quote: {} });
    await Promise.all([api.quote({ lines: [rice] }, { fetchImpl: cloud.fetchImpl, ...where }), api.quote({ lines: [rice] }, { fetchImpl: cloud.fetchImpl, ...where })]);
    expect(cloud.seen).toHaveLength(4);
  });

  it("asks once where the cloud refuses a field that was not sent, or one this site did not add", async () => {
    const api = await fresh();
    for (const [answer, variables] of [
      [refusal("itemId"), { input: { lines: [{ number: 81, qty: 1 }] } }],
      [refusal("notes", "input", "PlaceOrderInput"), { input: { notes: "", lines: [rice] } }],
    ] as const) {
      const { fetchImpl, seen } = fake(answer);
      await expect(api.call("mutation M { x }", variables, { fetchImpl, ...where })).rejects.toMatchObject({ code: "error" });
      expect(seen).toHaveLength(1);
    }
  });

  it("never leaves them out for a gateway's page, an answer cut short or any other error", async () => {
    const api = await fresh();
    const answers = [
      () => new Response("<html>Bad gateway</html>", { status: 502 }),
      () => new Response('{"data":null,"errors":[{"message":"Invalid value for argument \\"input.lines.0\\", unknown field \\"itemId', { status: 200 }),
      () => new Response(JSON.stringify({ data: null }), { status: 500 }),
      () => new Response(JSON.stringify({ errors: [{ message: 'unknown field "itemId"' }] })),
      () => new Response(JSON.stringify({ errors: [{ message: refusal("itemId").errors[0].message, extensions: { code: "busy" } }] })),
    ];
    for (const answer of answers) {
      const seen: string[] = [];
      const fetchImpl = (_: RequestInfo | URL, init?: RequestInit) => (seen.push(String(init?.body)), Promise.resolve(answer()));
      await expect(api.quote({ lines: [rice] }, { fetchImpl, ...where })).rejects.toBeInstanceOf(Error);
      expect(seen).toHaveLength(1);
      expect(seen[0]).toContain('"itemId":"rice"');
    }
    const { fetchImpl, seen } = fake({ data: { quote: {} } });
    await api.quote({ lines: [rice] }, { fetchImpl, ...where });
    expect(String(seen[0].init.body)).toContain('"itemId":"rice"');
  });
});

describe("the total the customer saw, on a cloud from before it (DAN-277)", () => {
  it("sends the order once more without it, with the same key, and leaves it out from then", async () => {
    vi.resetModules();
    const api = await import("./api");
    const seen: { variables: { input: Record<string, unknown> } }[] = [];
    const fetchImpl = (_: RequestInfo | URL, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body)) as (typeof seen)[number];
      seen.push(sent);
      const refused = "expectedTotalPence" in sent.variables.input;
      const answer = refused
        ? { data: null, errors: [{ message: 'Invalid value for argument "input", unknown field "expectedTotalPence" of type "PlaceOrderInput"' }] }
        : { data: { placeOrder: { token: "t", order: {} } } };
      return Promise.resolve(new Response(JSON.stringify(answer)));
    };
    const order = { customerName: "Sam", phone: "", notes: "", lines: [], payWith: "at_shop" as const, allergensConfirmed: true, table: null, sendKey: "one-key-of-this-order", expectedTotalPence: 390 };
    await api.placeOrder(order, { fetchImpl, base: "https://cloud.example", shop: "golden" });
    await api.placeOrder(order, { fetchImpl, base: "https://cloud.example", shop: "golden" });
    expect(seen.map((sent) => sent.variables.input.expectedTotalPence)).toEqual([390, undefined, undefined]);
    expect(seen[1].variables.input.sendKey).toBe(order.sendKey);
  });
});

describe("whether a dish has none of the 14, on a cloud from before it (DAN-211, text 55)", () => {
  it("asks once more without it, and loads the rest as it is", async () => {
    const seen: string[] = [];
    const fetchImpl = (_: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      seen.push(query);
      const body = query.includes("noAllergens")
        ? { data: null, errors: [{ message: 'Unknown field "noAllergens" on type "Item".' }] }
        : { data: { shop: { name: "Golden Dragon", theme: null }, catalog: { categories: [], items: [{ id: "item-81" }] }, addons: [] } };
      return Promise.resolve(new Response(JSON.stringify(body)));
    };
    const loaded = await loadShop({ fetchImpl, base: "https://api.shop.example", shop: "goldendragon" });
    expect(seen.map((query) => query.includes(" noAllergens"))).toEqual([true, false]);
    expect(seen[0]).toContain("pricePence allergens constraints noAllergens } }");
    expect(seen[1]).toContain(" shortSets {");
    expect(loaded.menu.items[0].id).toBe("item-81");
  });

  it("asks what each extra brings (DAN-310), and once more without that alone when the cloud is from before it", async () => {
    const extra = { id: "cheese", scope: "item", level: "item", targets: ["item-81"], allergens: ["milk"], noAllergens: false, constraints: ["allergens/milk"] };
    const data = (addon: object) => ({ data: { shop: { name: "Golden Dragon", theme: null }, catalog: { categories: [], items: [{ id: "item-81", noAllergens: true }] }, addons: [addon] } });
    const where = { base: "https://api.shop.example", shop: "goldendragon" };
    const modern = fake(data(extra));
    expect((await loadShop({ fetchImpl: modern.fetchImpl, ...where })).menu.addons).toEqual([extra]);
    const asked = "addons { id nameEn nameZh scope level targets kind value auto required allergens noAllergens constraints }";
    expect(String(modern.seen[0].init.body)).toContain(asked);
    const seen: string[] = [];
    const fetchImpl = (_: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      seen.push(query);
      const { id, scope, level, targets } = extra;
      const body = query.includes("required allergens") ? { data: null, errors: [{ message: 'Unknown field "allergens" on type "Addon".' }, { message: 'Unknown field "noAllergens" on type "Addon".' }] } : data({ id, scope, level, targets });
      return Promise.resolve(new Response(JSON.stringify(body)));
    };
    const loaded = await loadShop({ fetchImpl, ...where });
    expect(seen).toHaveLength(2);
    // Everything else is asked for as before, what an item says of the 14 among it.
    expect(seen[1]).toBe(seen[0].replace(asked, "addons { id nameEn nameZh scope level targets kind value auto required }"));
    expect(loaded.menu.items[0].noAllergens).toBe(true);
    expect(loaded.menu.addons[0].noAllergens).toBeUndefined();
  });
});

/** DAN-211, text 76: whether the shop has the order this key sent. */
describe("the question about an order that had no answer", () => {
  const where = { base: "https://api.shop.example", shop: "goldendragon.dan.partners" };
  const key = `${"a".repeat(32)}-${"b".repeat(14)}`;

  it("sends the key in the body alone, and answers with the order or with nothing", async () => {
    const there = fake({ data: { sentOrder: { token: "t", order: { number: 3 } } } });
    expect(await sentOrder(key, { fetchImpl: there.fetchImpl, ...where })).toEqual({ token: "t", order: { number: 3 } });
    expect(there.seen[0].url).not.toContain(key);
    const body = JSON.parse(String(there.seen[0].init.body)) as { query: string; variables: unknown };
    expect(body.query).toContain("sentOrder(sendKey: $sendKey)");
    expect(body.variables).toEqual({ sendKey: key });
    expect(await sentOrder(key, { fetchImpl: fake({ data: { sentOrder: null } }).fetchImpl, ...where })).toBeNull();
  });

  it("is nothing on a cloud from before the question, and fails where there is no answer", async () => {
    const older = fake({ errors: [{ message: 'Unknown field "sentOrder" on type "PublicQuery".' }] });
    expect(await sentOrder(key, { fetchImpl: older.fetchImpl, ...where })).toBeNull();
    const down = () => Promise.reject(new TypeError("offline"));
    await expect(sentOrder(key, { fetchImpl: down, ...where })).rejects.toMatchObject({ code: "unreachable" });
    const busy = fake({ errors: [{ message: "Too many.", extensions: { code: "rate_limited" } }] });
    await expect(sentOrder(key, { fetchImpl: busy.fetchImpl, ...where })).rejects.toMatchObject({ code: "rate_limited" });
  });
});

describe("a shop Dan has stopped (DAN-211, text 64)", () => {
  const where = { base: "https://api.shop.example", shop: "goldendragon.dan.partners" };

  it("is asked of an order that is read, never of one being placed, and left out for a cloud from before", async () => {
    vi.resetModules();
    const fresh = await import("./api");
    const shopStopped = { name: "Golden Dragon", nameZh: "金龍", phone: "020 7946 0018", address: "1 High Street", city: "Watford" };
    const current = fake({ data: { order: { number: 3, shopStopped } } });
    expect((await fresh.loadOrder("a".repeat(32), { fetchImpl: current.fetchImpl, ...where })).shopStopped).toEqual(shopStopped);
    expect(String(current.seen[0].init.body)).toContain("shopStopped { name nameZh phone address city }");
    expect(fresh.orderFields(false)).not.toContain("shopStopped");

    const asked: string[] = [];
    const older = (_input: RequestInfo | URL, init?: RequestInit) => {
      const query = String(JSON.parse(String(init?.body)).query);
      asked.push(query);
      const body = query.includes("shopStopped") ? { errors: [{ message: 'Unknown field "shopStopped" on type "PublicOrder"' }] } : { data: { order: { number: 3 } } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    };
    expect((await fresh.loadOrder("a".repeat(32), { fetchImpl: older, ...where })).number).toBe(3);
    // Only the new field is given up: the wait and the rest are still asked for.
    expect(asked).toHaveLength(2);
    expect(asked[1]).not.toContain("shopStopped");
    expect(asked[1]).toContain("wait { readyBy ahead }");
    expect(fresh.knowsRecent()).toBe(0);
  });
});

/** A cloud that refuses a query with any of these fields, by the first of them, and answers any other. */
function without(fields: [name: string, type: string][], data: unknown) {
  const asked: string[] = [];
  const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) => {
    const query = String(JSON.parse(String(init?.body)).query);
    asked.push(query);
    const unknown = fields.find(([name]) => new RegExp(`\\b${name}\\b`).test(query));
    return Promise.resolve(new Response(JSON.stringify(unknown ? { errors: [{ message: `Unknown field "${unknown[0]}" on type "${unknown[1]}"` }] } : { data })));
  };
  return { fetchImpl, asked };
}

describe("who runs the shop, and the words on a label (DAN-312, DAN-311)", () => {
  const where = { base: "https://api.shop.example", shop: "goldendragon.dan.partners" };
  const SELLER = "seller { legalName companyNumber registeredIn registeredOffice businessAddress email phone vatNumber }";
  const data = (shop: object = {}) => ({ shop: { name: "Golden Dragon", ordering: {}, theme: null, ...shop }, catalog: { categories: [], items: [] } });

  it("are asked of the shop, and the seller is given as the cloud says it", async () => {
    const seller = { legalName: "Mei Chan", companyNumber: null, registeredIn: null, registeredOffice: null, businessAddress: "1 High St, Leeds", email: "hello@dragon.example", phone: null, vatNumber: null };
    const said = without([], data({ seller }));
    expect((await loadShop({ fetchImpl: said.fetchImpl, ...where })).shop.seller).toEqual(seller);
    expect(said.asked).toHaveLength(1);
    expect(said.asked[0]).toContain(SELLER);
    expect(said.asked[0]).toMatch(/items \{[^{}]*\{[^{}]*\}[^{}]* readyPacked labelText /);
  });

  it("are left out together for a cloud from before, with everything else still asked, and who sells is then not known", async () => {
    const older = without([["seller", "PublicShop"], ["readyPacked", "Item"], ["labelText", "Item"]], data());
    expect((await loadShop({ fetchImpl: older.fetchImpl, ...where })).shop.seller).toBeUndefined();
    expect(older.asked).toHaveLength(2);
    expect(older.asked[1]).not.toMatch(/seller|readyPacked|labelText/);
    expect(older.asked[1]).toContain("deliveryAreaEn");
    expect(older.asked[1]).toContain("shortSets");
  });
});

describe("the confirmation of an order by email (DAN-313)", () => {
  const where = { base: "https://api.shop.example", shop: "goldendragon.dan.partners" };
  const order = { customerName: "Sam", phone: "07700900123", notes: "", lines: [{ number: 81, qty: 1 }], payWith: "card" as const, allergensConfirmed: true, table: null, sendKey: "one-key-of-this-order", email: "sam@example.com", locale: "zh-Hant" };

  it("is asked for with the order, in the page's language", async () => {
    const { fetchImpl, seen } = fake({ data: { placeOrder: { token: "t", order: {} } } });
    await placeOrder(order, { fetchImpl, ...where });
    expect(seen).toHaveLength(1);
    expect(JSON.parse(String(seen[0].init.body)).variables.input).toMatchObject({ email: "sam@example.com", locale: "zh-Hant", sendKey: order.sendKey });
  });

  it("is given up by a cloud from before it: the same order goes once more without the address, with the same key", async () => {
    const seen: Record<string, unknown>[] = [];
    const older = (_input: RequestInfo | URL, init?: RequestInit) => {
      const { input } = JSON.parse(String(init?.body)).variables as { input: Record<string, unknown> };
      seen.push(input);
      const refused = "email" in input ? "email" : "locale" in input ? "locale" : null;
      const answer = refused ? { data: null, errors: [{ message: `Invalid value for argument "input", unknown field "${refused}" of type "PlaceOrderInput"` }] } : { data: { placeOrder: { token: "t", order: {} } } };
      return Promise.resolve(new Response(JSON.stringify(answer)));
    };
    await expect(placeOrder(order, { fetchImpl: older, ...where })).resolves.toMatchObject({ token: "t" });
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual({ customerName: "Sam", phone: "07700900123", notes: "", lines: [{ number: 81, qty: 1 }], payWith: "card", allergensConfirmed: true, table: null, sendKey: "one-key-of-this-order" });
    // What the caller handed over is as it was.
    expect(order.email).toBe("sam@example.com");
  });

  it("an address the shop refuses is for the customer to put right: the order does not go without it", async () => {
    const { fetchImpl, seen } = fake({ errors: [{ message: "Type one email address, such as name@example.com.", extensions: { code: "email" } }] });
    await expect(placeOrder(order, { fetchImpl, ...where })).rejects.toMatchObject({ code: "email" });
    expect(seen).toHaveLength(1);
  });

  it("whether one goes is asked of an order that is read, never of one being placed, and given up alone for a cloud from before", async () => {
    vi.resetModules();
    const fresh = await import("./api");
    expect(fresh.orderFields(false)).not.toContain("confirmationEmail");
    const older = without([["confirmationEmail", "PublicOrder"]], { order: { number: 3 } });
    expect((await fresh.loadOrder("a".repeat(32), { fetchImpl: older.fetchImpl, ...where })).number).toBe(3);
    expect(older.asked).toHaveLength(2);
    expect(older.asked[0]).toContain("confirmationEmail");
    // The rest of what is new is still asked for: whether Dan has stopped the shop, and when its bank details changed.
    expect(older.asked[1]).toContain("shopStopped");
    expect(older.asked[1]).toContain("changedAt }");
    expect(fresh.knowsRecent()).toBe(1);
    // And a cloud from before those two as well.
    const oldest = without([["shopStopped", "PublicOrder"], ["changedAt", "BankTransferDetails"]], { order: { number: 4 } });
    expect((await fresh.loadOrder("a".repeat(32), { fetchImpl: oldest.fetchImpl, ...where })).number).toBe(4);
    expect(oldest.asked).toHaveLength(2);
    expect(oldest.asked[1]).toContain("wait { readyBy ahead }");
    expect(fresh.knowsRecent()).toBe(0);
  });
});

describe("how far a shop delivers (DAN-211, text 33)", () => {
  it("is asked of the shop, and left out for a cloud from before, with everything else still asked", async () => {
    const asked: string[] = [];
    const older = (_input: RequestInfo | URL, init?: RequestInit) => {
      const query = String(JSON.parse(String(init?.body)).query);
      asked.push(query);
      const body = query.includes("deliveryAreaEn")
        ? { errors: [{ message: 'Unknown field "deliveryAreaEn" on type "PublicOrdering"' }] }
        : { data: { shop: { name: "Golden Dragon", ordering: {}, theme: null }, catalog: { categories: [], items: [] } } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    };
    await loadShop({ fetchImpl: older, base: "https://api.shop.example", shop: "goldendragon.dan.partners" });
    expect(asked).toHaveLength(2);
    expect(asked[0]).toContain("deliveryMinimumPence deliveryAreaEn deliveryAreaZh");
    expect(asked[1]).not.toContain("deliveryArea");
    expect(asked[1]).toContain("shortSets");
  });
});

describe("when a shop's bank details changed (DAN-211, text 46)", () => {
  it("is asked of an order that is read, and left out for a cloud from before", async () => {
    vi.resetModules();
    const fresh = await import("./api");
    const where = { base: "https://api.shop.example", shop: "goldendragon.dan.partners" };
    const asked: string[] = [];
    const older = (_input: RequestInfo | URL, init?: RequestInit) => {
      const query = String(JSON.parse(String(init?.body)).query);
      asked.push(query);
      const body = query.includes("changedAt ") || query.includes("changedAt }") ? { errors: [{ message: 'Unknown field "changedAt" on type "BankTransferDetails"' }] } : { data: { order: { number: 3 } } };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    };
    expect(fresh.orderFields(false)).not.toContain("changedAt }");
    expect((await fresh.loadOrder("a".repeat(32), { fetchImpl: older, ...where })).number).toBe(3);
    expect(asked[0]).toContain("amountPence changedAt }");
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain("reference amountPence }");
    expect(asked[1]).not.toContain("shopStopped");
  });
});
