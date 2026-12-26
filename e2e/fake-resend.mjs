// A stand-in for Resend, which posts the Dan cloud's emails, for local end-to-end runs only. Never the real Resend.
//
//   node e2e/fake-resend.mjs [port]      (default 9180)
//
// Point the Dan cloud at it (DAN-313), with any made-up value for DAN_RESEND_API_KEY:
//
//   DAN_RESEND_API_BASE=http://127.0.0.1:9180
//
//   GET  /__emails?to=ann@example.com     what was sent to that address, as the cloud wrote it, the oldest first
//
// The same email sent again under the same Idempotency-Key is answered as the first was, and kept once.
import http from "node:http";

const port = Number(process.argv[2] ?? process.env.PORT ?? 9180);
const sent = [];

http
  .createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const answer = (status, body) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (request.method === "GET" && url.pathname === "/__emails") {
      return answer(200, sent.filter(({ email }) => [email.to].flat().includes(url.searchParams.get("to"))).map(({ email }) => email));
    }
    if (request.method !== "POST" || url.pathname !== "/emails") return answer(404, { name: "not_found", message: "Not found" });
    let typed = "";
    for await (const part of request) typed += part;
    const key = request.headers["idempotency-key"] ?? null;
    const known = sent.find((each) => key !== null && each.key === key);
    if (!known) sent.push({ key, id: `email-${sent.length + 1}`, email: JSON.parse(typed) });
    return answer(200, { id: (known ?? sent.at(-1)).id });
  })
  .listen(port, "127.0.0.1", () => console.log(`stand-in Resend on http://127.0.0.1:${port}`));
