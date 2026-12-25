// A stand-in for Stripe's API, for local end-to-end runs only. Never the real Stripe.
//
//   node e2e/fake-stripe.mjs [port]      (default 9130; the same stand-in as the dashboard's e2e/stand-ins/fake-stripe.mjs)
//
// Point the Dan cloud at it with DAN_STRIPE_API_BASE=http://127.0.0.1:9130.
// It answers the few calls the cloud makes (accounts, payment intents,
// refunds) and remembers what was asked:
//
//   GET  /__state            what was asked: intents, refunds, and the
//                            payments cancelled (`cancelled`, DAN-145)
//   POST /__refunds/fail     refunds from now on come back "failed"
//   POST /__refunds/pending  refunds from now on come back "pending", as Stripe
//                            does when the shop's balance is short (DAN-131)
//   POST /__refunds/ok       refunds succeed again (the default)
//                            Each takes ?account=acct_… for that account alone,
//                            so specs on other shops are not affected.
//   POST /__refunds/settle?id=re_…&status=succeeded   a pending refund made (or failed)
//   GET  /v1/refunds/re_…    a refund as it is now
//   GET  /v1/refunds?payment_intent=pi_…   the refunds of one payment
//   POST /__way?account=acct_…&as=pay_by_bank   that account's payments are made
//                            this way (Stripe's own names; a card unless said, DAN-244)
//   POST /__payouts/hold?account=acct_…   that account has payouts on hold
//   POST /__payouts/ok?account=acct_…     its payouts are on again (the default)
//   POST /__intent?id=pi_…&as=processing  that payment is with the bank: it
//                            cannot be cancelled, and reads as being worked on
//                            (DAN-211, text 05). `as=succeeded`: it has gone
//                            through. `as=down`: Stripe does not answer about
//                            it. No `as`: as it was, waiting to be paid.
//   POST /__down?account=acct_…   that account's new payments get a 503, as while Stripe is out of reach (DAN-263)
//
// Dan's card fee (DAN-41): the Free plan's price with the fee in its metadata.
// Asked back on a payment that had none, the whole refund is refused, as Stripe
// does (DAN-207).
//
// It takes no card and moves no money. A test that needs a payment to have
// succeeded sends the cloud Stripe's own notice (payment_intent.succeeded),
// signed with the webhook secret the test cloud was given.
import http from "node:http";

const port = Number(process.argv[2] ?? process.env.PORT ?? 9130);
const state = { accounts: 0, intents: [], refunds: [], cancelled: [], refundsAs: "succeeded", refundsAsFor: {}, payoutsHeld: [], wayFor: {}, intentAs: {}, down: [] };
const refundBody = (refund) => ({ id: refund.id, status: refund.status, amount: refund.amount, payment_intent: refund.paymentIntent });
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
      if (path === "/__refunds/fail" || path === "/__refunds/ok" || path === "/__refunds/pending") {
        const as = path.endsWith("fail") ? "failed" : path.endsWith("pending") ? "pending" : "succeeded";
        const only = new URL(req.url, "http://x").searchParams.get("account");
        if (only) state.refundsAsFor[only] = as;
        else state.refundsAs = as;
        return send(res, 200, { refundsAs: as, account: only });
      }
      if (path === "/__down") {
        state.down.push(new URL(req.url, "http://x").searchParams.get("account") ?? "");
        return send(res, 200, { down: state.down });
      }
      if (path === "/__way") {
        const asked = new URL(req.url, "http://x").searchParams;
        state.wayFor[asked.get("account") ?? ""] = asked.get("as") ?? "card";
        return send(res, 200, { wayFor: state.wayFor });
      }
      if (path === "/__intent") {
        const asked = new URL(req.url, "http://x").searchParams;
        state.intentAs[asked.get("id") ?? ""] = asked.get("as") ?? "";
        return send(res, 200, { intentAs: state.intentAs });
      }
      if (path === "/__refunds/settle") {
        const asked = new URL(req.url, "http://x").searchParams;
        const refund = state.refunds.find((entry) => entry.id === asked.get("id"));
        if (!refund) return send(res, 404, { error: { code: "resource_missing", message: asked.get("id") } });
        refund.status = asked.get("status") ?? "succeeded";
        return send(res, 200, refundBody(refund));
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
        if (state.down.includes(req.headers["stripe-account"])) return send(res, 503, { error: { type: "api_error", message: "Stripe is out of reach (stood in for)." } });
        // Each run gets its own ids, so a restart never reuses one an order already holds.
        const id = `pi_e2e${Date.now().toString(36)}${state.intents.length + 1}`;
        const pending = form["metadata[pending_id]"] ?? null;
        state.intents.push({ id, account: req.headers["stripe-account"] ?? null, amount: form.amount, fee: form.application_fee_amount ?? null, pending });
        return send(res, 200, { id, client_secret: `${id}_secret_x`, status: "requires_payment_method", amount: Number(form.amount), amount_received: 0, currency: "gbp", metadata: { pending_id: pending } });
      }
      const intent = path.match(/^\/v1\/payment_intents\/([^/]+)(\/cancel)?$/);
      if (intent) {
        const as = state.intentAs[intent[1]];
        // Not an answer at all: the line is dropped.
        if (as === "down") return req.socket.destroy();
        if (as === "processing" || as === "succeeded") {
          // Too late to cancel, as Stripe says it.
          if (intent[2]) return send(res, 400, { error: { type: "invalid_request_error", code: "payment_intent_unexpected_state", message: `This PaymentIntent is ${as}.` } });
          const made = state.intents.find((entry) => entry.id === intent[1]);
          const amount = Number(made?.amount ?? 0);
          const paid = as === "succeeded";
          return send(res, 200, { id: intent[1], client_secret: "x", status: as, amount, amount_received: paid ? amount : 0, currency: "gbp", metadata: { pending_id: made?.pending ?? null }, latest_charge: paid ? { id: `ch_${intent[1].slice(3)}`, application_fee: null, payment_method_details: { type: "card", card: {} } } : null });
        }
        if (intent[2] && req.method === "POST") state.cancelled.push(intent[1]);
        // The charge it made, which says which way it was paid: the cloud asks once a payment succeeds (DAN-244).
        const way = state.wayFor[req.headers["stripe-account"] ?? ""] ?? "card";
        const charge = { id: `ch_${intent[1].slice(3)}`, application_fee: null, payment_method_details: { type: way, [way]: {} } };
        return send(res, 200, { id: intent[1], client_secret: "x", status: intent[2] ? "canceled" : "requires_payment_method", amount: 0, amount_received: 0, currency: "gbp", metadata: {}, latest_charge: intent[2] ? null : charge });
      }
      if (path === "/v1/refunds" && req.method === "POST") {
        // As Stripe does: the same idempotency key is the same refund, never a second one.
        const key = req.headers["idempotency-key"] ?? null;
        const before = key ? state.refunds.find((refund) => refund.key === key) : null;
        if (before) return send(res, 200, refundBody(before));
        const paid = state.intents.find((entry) => entry.id === form.payment_intent);
        if (form.refund_application_fee === "true" && !paid?.fee)
          return send(res, 400, { error: { type: "invalid_request_error", message: `Attempting to refund_application_fee on ${form.payment_intent}, but it has no application fee` } });
        const refund = {
          id: `re_e2e${state.refunds.length + 1}`,
          key,
          paymentIntent: form.payment_intent ?? null,
          account: req.headers["stripe-account"] ?? null,
          feeRefunded: form.refund_application_fee === "true",
          amount: Number(paid?.amount ?? 0),
          status: state.refundsAsFor[req.headers["stripe-account"] ?? ""] ?? state.refundsAs,
        };
        state.refunds.push(refund);
        return send(res, 200, refundBody(refund));
      }
      // The cloud looks for a refund the owner made by hand, once its own failed (DAN-208).
      if (path === "/v1/refunds" && req.method === "GET") {
        const payment = new URL(req.url, "http://x").searchParams.get("payment_intent");
        return send(res, 200, { data: state.refunds.filter((refund) => refund.paymentIntent === payment).map(refundBody) });
      }
      // The cloud looks again at a refund still pending (DAN-131).
      const looked = path.match(/^\/v1\/refunds\/([^/]+)$/);
      if (looked && req.method === "GET") {
        const refund = state.refunds.find((entry) => entry.id === looked[1]);
        return refund ? send(res, 200, refundBody(refund)) : send(res, 404, { error: { code: "resource_missing", message: looked[1] } });
      }
      return send(res, 404, { error: { code: "resource_missing", message: path } });
    });
  })
  .listen(port, "127.0.0.1", () => console.log(`fake Stripe on ${port}`));
