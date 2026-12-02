// A stand-in for Stripe's API, for local end-to-end runs only. Never the real Stripe.
//
//   node e2e/fake-stripe.mjs [port]      (default 9130; the same stand-in as the dashboard's e2e/stand-ins/fake-stripe.mjs)
//
// Point the Dan cloud at it with DAN_STRIPE_API_BASE=http://127.0.0.1:9130.
// It answers the few calls the cloud makes (accounts, payment intents,
// refunds) and remembers what was asked:
//
//   GET  /__state            what was asked: intents, refunds
//   POST /__refunds/fail     refunds from now on come back "failed"
//   POST /__refunds/ok       refunds succeed again (the default)
//   POST /__payouts/hold?account=acct_…   that account has payouts on hold
//   POST /__payouts/ok?account=acct_…     its payouts are on again (the default)
//
// Dan's card fee (DAN-41): the Free plan's price with the fee in its metadata.
//
// It takes no card and moves no money. A test that needs a payment to have
// succeeded sends the cloud Stripe's own notice (payment_intent.succeeded),
// signed with the webhook secret the test cloud was given.
import http from "node:http";

const port = Number(process.argv[2] ?? process.env.PORT ?? 9130);
const state = { accounts: 0, intents: [], refunds: [], refundsFail: false, payoutsHeld: [] };
const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

http
  .createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const form = Object.fromEntries(new URLSearchParams(raw));
      const path = new URL(req.url, "http://x").pathname;
      if (path === "/__state") return send(res, 200, state);
      // Stripe holding the shop's payouts (it needs something from the owner), or paying out again.
      // One account at a time, so specs on other shops are not affected.
      if (path === "/__payouts/hold" || path === "/__payouts/ok") {
        const held = new URL(req.url, "http://x").searchParams.get("account") ?? "";
        state.payoutsHeld = state.payoutsHeld.filter((id) => id !== held);
        if (path.endsWith("hold") && held) state.payoutsHeld.push(held);
        return send(res, 200, { payoutsHeld: state.payoutsHeld });
      }
      if (path === "/__refunds/fail" || path === "/__refunds/ok") {
        state.refundsFail = path.endsWith("fail");
        return send(res, 200, { refundsFail: state.refundsFail });
      }
      // Dan's prices on its own account, as configured in the real one.
      if (path === "/v1/prices" && req.method === "GET") {
        return send(res, 200, { data: [
          // Dan's card fee and launch offer, as in the real Free plan's metadata (DAN-41).
          { id: "price_e2e_free", lookup_key: "dan_free_monthly", unit_amount: 0, currency: "gbp", recurring: { interval: "month" }, product: { metadata: {} },
            metadata: { dan_fee_percent: "0.5", dan_fee_fixed_pence: "10", dan_fee_cap_pence: "100", promo_name: "launch", promo_free_online_orders_per_month: "100", promo_duration_months: "6" } },
        ] });
      }
      // Each shop gets an account of its own, as on Stripe: the cloud finds a shop by its account (a payment's notice names it).
      if (path === "/v1/accounts" && req.method === "POST") {
        state.accounts += 1;
        return send(res, 200, { id: `acct_e2e${Date.now().toString(36)}${state.accounts}`, charges_enabled: false, details_submitted: false });
      }
      const account = path.match(/^\/v1\/accounts\/([^/]+)$/);
      if (account) return send(res, 200, { id: account[1], charges_enabled: true, details_submitted: true, payouts_enabled: !state.payoutsHeld.includes(account[1]) });
      // The onboarding page names the account, so a test can tell which one its shop has.
      if (path === "/v1/account_links") return send(res, 200, { url: `https://connect.stripe.test/onboarding?account=${form.account ?? ""}` });
      if (path === "/v1/payment_intents" && req.method === "POST") {
        // Each run gets its own ids, so a restart never reuses one an order already holds.
        const id = `pi_e2e${Date.now().toString(36)}${state.intents.length + 1}`;
        const pending = form["metadata[pending_id]"] ?? null;
        state.intents.push({ id, account: req.headers["stripe-account"] ?? null, amount: form.amount, fee: form.application_fee_amount ?? null, pending });
        return send(res, 200, { id, client_secret: `${id}_secret_x`, status: "requires_payment_method", amount: Number(form.amount), amount_received: 0, currency: "gbp", metadata: { pending_id: pending } });
      }
      const intent = path.match(/^\/v1\/payment_intents\/([^/]+)(\/cancel)?$/);
      if (intent) return send(res, 200, { id: intent[1], client_secret: "x", status: intent[2] ? "canceled" : "requires_payment_method", amount: 0, amount_received: 0, currency: "gbp", metadata: {} });
      if (path === "/v1/refunds" && req.method === "POST") {
        // As Stripe does: the same idempotency key is the same refund, never a second one.
        const key = req.headers["idempotency-key"] ?? null;
        const before = key ? state.refunds.find((refund) => refund.key === key) : null;
        if (before) return send(res, 200, { id: before.id, status: before.status, amount: before.amount });
        const paid = state.intents.find((entry) => entry.id === form.payment_intent);
        const refund = {
          id: `re_e2e${state.refunds.length + 1}`,
          key,
          paymentIntent: form.payment_intent ?? null,
          account: req.headers["stripe-account"] ?? null,
          feeRefunded: form.refund_application_fee === "true",
          amount: Number(paid?.amount ?? 0),
          status: state.refundsFail ? "failed" : "succeeded",
        };
        state.refunds.push(refund);
        return send(res, 200, { id: refund.id, status: refund.status, amount: refund.amount });
      }
      return send(res, 404, { error: { code: "resource_missing", message: path } });
    });
  })
  .listen(port, "127.0.0.1", () => console.log(`fake Stripe on ${port}`));
