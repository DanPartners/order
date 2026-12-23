// A stand-in for Square's API, for local end-to-end runs only. Never the real Square.
//
//   node e2e/fake-square.mjs [port]      (default 9170; the same stand-in as the dashboard's e2e/stand-ins/fake-square.mjs)
//
// Point the Dan cloud at it (DAN-98, DAN-243), with any made-up values for
// DAN_SQUARE_APPLICATION_ID, DAN_SQUARE_APPLICATION_SECRET and
// DAN_SQUARE_WEBHOOK_SIGNATURE_KEY:
//
//   DAN_SQUARE_API_BASE=http://127.0.0.1:9170
//   DAN_SQUARE_OAUTH_BASE=http://127.0.0.1:9170/oauth2
//   DAN_CLOUD_PUBLIC_URL=http://localhost:2290     where Square sends the owner back
//
// Its page at /oauth2/authorize asks the owner to allow Dan, as Square's does.
// Each browser is one seller, with a High Street and a Harbour location in
// pounds and one in euros; `?seller=<name>` on that page makes it another.
// It is strict where Square is: keys of 45 characters at most, an amount that
// matches its order, no more given back than was paid.
//
//   GET  /__state?merchant=ML_…     what that seller was sent: orders, payments, refunds, and what was revoked
//   POST /__refunds/pending?merchant=ML_…   refunds wait, as while a bank is slow
//   POST /__refunds/ok?merchant=ML_…        refunds are made at once (the default)
//   POST /__refunds/settle?id=…&status=COMPLETED   a waiting refund is made (or FAILED, or REJECTED)
//   POST /__fulfil?merchant=ML_…&order=…&state=PREPARED   the kitchen moves an order on (the test then sends Square's notice)
//
// Card tokens: "cnon:declined" is refused; "cnon:lost" is charged but never
// answered, and that seller's account then does not answer for 20 seconds, as
// when Square is down; any other is charged.
import crypto from "node:crypto";
import http from "node:http";

const port = Number(process.argv[2] ?? process.env.PORT ?? 9170);
const sellers = new Map();
const tokens = new Map();
const keys = new Map();
const refunds = new Map();
const id = (kind) => `${kind}_${crypto.randomBytes(8).toString("hex")}`;
const seller = (merchant) => {
  if (!sellers.has(merchant)) sellers.set(merchant, { merchant, orders: {}, payments: {}, refunds: [], revoked: [], applePay: [], refundsAs: "COMPLETED" });
  return sellers.get(merchant);
};
const LOCATIONS = [
  { name: "High Street", status: "ACTIVE", currency: "GBP" },
  { name: "Harbour", status: "ACTIVE", currency: "GBP" },
  { name: "Dublin", status: "ACTIVE", currency: "EUR" },
];
const variation = (key, name) => ({ id: key, type: "ITEM_VARIATION", item_variation_data: { name } });
const CATALOGUE = [
  { id: "ITEM_DUCK", type: "ITEM", item_data: { name: "Crispy duck", variations: [variation("VAR_DUCK_Q", "Quarter"), variation("VAR_DUCK_H", "Half")] } },
  { id: "ITEM_RICE", type: "ITEM", item_data: { name: "Egg fried rice", variations: [variation("VAR_RICE", "Regular")] } },
];
const pence = (money) => Number(money?.amount ?? 0);
/** What Square makes an order come to. */
const comesTo = (order) => {
  const sum = (list, of) => (list ?? []).reduce((total, entry) => total + of(entry), 0);
  const lines = sum(order.line_items, (line) => Number(line.quantity) * pence(line.base_price_money));
  return Math.max(lines - sum(order.discounts, (off) => pence(off.amount_money)), 0) + sum(order.service_charges, (on) => pence(on.amount_money));
};

/** Square's own page, as an owner meets it: who asks, and yes or no. */
const page = (back, state, cancelled) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Square (stand-in)</title><style>body{font:16px/1.5 system-ui;margin:0;background:#f4f4f5;color:#111}main{max-width:26rem;margin:12vh auto;padding:2rem;background:#fff;border-radius:12px}
a{display:block;margin-top:.75rem;padding:.8rem;border-radius:8px;text-align:center;text-decoration:none;background:#111;color:#fff}a+a{background:#eee;color:#111}small{color:#666}</style>
<main><small>Stand-in for Square, for tests</small><h1>Let Dan use your Square account?</h1><p>Dan will send orders and take card payments on this account.</p>
<a id="allow" href="${back}">Allow</a><a id="deny" href="${cancelled}">Deny</a></main></html>`;

http
  .createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const url = new URL(req.url, "http://x");
      const path = url.pathname;
      const send = (status, body) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const refuse = (status, category, code) => send(status, { errors: [{ category, code, detail: `${code}.` }] });
      const body = raw ? JSON.parse(raw) : {};

      // ---- what the tests ask and set
      if (path === "/__state") return send(200, sellers.get(url.searchParams.get("merchant")) ?? {});
      if (path === "/__refunds/pending" || path === "/__refunds/ok") {
        seller(url.searchParams.get("merchant")).refundsAs = path.endsWith("pending") ? "PENDING" : "COMPLETED";
        return send(200, {});
      }
      if (path === "/__refunds/settle") {
        const refund = refunds.get(url.searchParams.get("id"));
        if (!refund) return send(404, {});
        refund.status = url.searchParams.get("status") ?? "COMPLETED";
        return send(200, refund);
      }

      if (path === "/__fulfil") {
        const order = seller(url.searchParams.get("merchant")).orders[url.searchParams.get("order")];
        if (!order) return send(404, {});
        for (const part of order.fulfillments ?? []) part.state = url.searchParams.get("state");
        order.version += 1;
        return send(200, order);
      }

      // ---- connecting
      if (path === "/oauth2/authorize") {
        const kept = /square_seller=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1];
        const merchant = url.searchParams.get("seller") ?? kept ?? `ML_${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
        const back = (answer) => `${url.searchParams.get("redirect_uri")}?${new URLSearchParams({ ...answer, state: url.searchParams.get("state") ?? "" })}`.replaceAll("&", "&amp;");
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": `square_seller=${merchant}; Path=/` });
        return res.end(page(back({ code: `code-${merchant}`, response_type: "code" }), "", back({ error: "access_denied", error_description: "user_denied" })));
      }
      if (path === "/oauth2/token") {
        const merchant = /^(?:code|refresh)-([\w-]+)$/.exec(body.code ?? body.refresh_token ?? "")?.[1];
        if (!merchant) return refuse(401, "AUTHENTICATION_ERROR", "UNAUTHORIZED");
        const token = `access-${crypto.randomBytes(12).toString("hex")}`;
        tokens.set(token, merchant);
        seller(merchant);
        const expires = new Date(Date.now() + 30 * 86_400_000).toISOString();
        return send(200, { access_token: token, refresh_token: `refresh-${merchant}`, expires_at: expires, merchant_id: merchant, token_type: "bearer" });
      }
      if (path === "/oauth2/revoke") {
        const merchant = body.merchant_id ?? tokens.get(body.access_token);
        for (const [token, whose] of tokens) if (token === body.access_token || (whose === merchant && !body.revoke_only_access_token)) tokens.delete(token);
        if (merchant) seller(merchant).revoked.push({ onlyThisToken: Boolean(body.revoke_only_access_token) });
        return send(200, { success: true });
      }

      // ---- the seller's account
      const merchant = tokens.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
      if (!merchant) return refuse(401, "AUTHENTICATION_ERROR", "ACCESS_TOKEN_REVOKED");
      const shop = seller(merchant);
      if (Date.now() < (shop.downUntil ?? 0)) return send(503, {});
      if (path === "/v2/locations") return send(200, { locations: LOCATIONS.map((place, n) => ({ id: `L${n + 1}_${merchant}`, ...place })) });
      if (path === "/v2/catalog/list") return send(200, { objects: CATALOGUE });
      if (path === "/v2/apple-pay/domains") {
        shop.applePay.push(body.domain_name);
        return send(200, { status: "VERIFIED" });
      }
      const [, , kind, one] = path.split("/");
      if (req.method === "GET" && one) {
        const found = kind === "refunds" ? refunds.get(one) : shop[kind]?.[one];
        return found ? send(200, { [kind.slice(0, -1)]: found }) : refuse(404, "INVALID_REQUEST_ERROR", "NOT_FOUND");
      }
      if (req.method !== "POST" || !["orders", "payments", "refunds"].includes(kind)) return refuse(404, "INVALID_REQUEST_ERROR", "NOT_FOUND");

      const key = body.idempotency_key ?? "";
      if (!key || key.length > 45) return refuse(400, "INVALID_REQUEST_ERROR", "VALUE_TOO_LONG");
      const before = keys.get(`${merchant} ${key}`);
      if (before && before.asked !== raw) return refuse(400, "INVALID_REQUEST_ERROR", "IDEMPOTENCY_KEY_REUSED");
      if (before) return send(200, before.answer);
      const done = (answer) => {
        keys.set(`${merchant} ${key}`, { asked: raw, answer });
        if (body.source_id !== "cnon:lost") return send(200, answer);
        shop.downUntil = Date.now() + 20_000;
        return send(504, {});
      };

      if (kind === "orders") {
        const order = { ...body.order, id: id("ord"), version: 1, state: "OPEN", total_money: { amount: comesTo(body.order), currency: "GBP" } };
        shop.orders[order.id] = order;
        return done({ order });
      }
      if (kind === "payments") {
        if (body.source_id === "cnon:declined") return refuse(400, "PAYMENT_METHOD_ERROR", "CARD_DECLINED");
        const order = shop.orders[body.order_id];
        if (!order) return refuse(404, "INVALID_REQUEST_ERROR", "NOT_FOUND");
        if (order.tenders) return refuse(400, "INVALID_REQUEST_ERROR", "ORDER_ALREADY_PAID");
        if (pence(order.total_money) !== pence(body.amount_money)) return refuse(400, "INVALID_REQUEST_ERROR", "PAYMENT_AMOUNT_MISMATCH");
        const payment = { id: id("pay"), status: "COMPLETED", amount_money: body.amount_money, app_fee_money: body.app_fee_money, order_id: order.id, location_id: body.location_id };
        shop.payments[payment.id] = payment;
        order.tenders = [{ id: payment.id, payment_id: payment.id }];
        return done({ payment });
      }
      const payment = shop.payments[body.payment_id];
      if (!payment || pence(payment.refunded_money) + pence(body.amount_money) > pence(payment.amount_money)) return refuse(400, "REFUND_ERROR", "REFUND_AMOUNT_INVALID");
      const refund = { id: id("ref"), status: shop.refundsAs, amount_money: body.amount_money, payment_id: payment.id };
      payment.refunded_money = { amount: pence(payment.refunded_money) + pence(body.amount_money), currency: "GBP" };
      payment.refund_ids = [...(payment.refund_ids ?? []), refund.id];
      refunds.set(refund.id, refund);
      shop.refunds.push(refund);
      return done({ refund });
    });
  })
  .listen(port, "127.0.0.1", () => console.log(`stand-in Square on http://127.0.0.1:${port}`));
