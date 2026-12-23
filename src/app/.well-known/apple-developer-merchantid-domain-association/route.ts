/**
 * The file Apple looks for before Apple Pay may show on this address, for a
 * shop that takes cards on Square (DAN-243). The Dan cloud registers each
 * address with Square, and Apple then reads this. The file is Square's own,
 * the same for every shop, and Square may change it, so it is passed on from
 * Square and kept for a day. Nothing in it is secret.
 */
const SQUARE_FILE = "https://app.squareup.com/digital-wallets/apple-pay/apple-developer-merchantid-domain-association";

export async function GET() {
  const file = await fetch(SQUARE_FILE, { next: { revalidate: 86400 } }).catch(() => null);
  if (!file?.ok) return new Response("Not available just now.", { status: 502, headers: { "cache-control": "no-store" } });
  return new Response(await file.text(), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
