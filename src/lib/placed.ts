/**
 * Where the checkout leaves word, for this tab only, of the order it has just
 * placed: the order's own code. The order page reads it to show the moment
 * the order goes through, once, and not on every later visit to the link.
 */
export const PLACED_KEY = "dan.placed";

/** Called by the checkout as it sends the customer to their order. */
export function notePlaced(token: string) {
  try {
    window.sessionStorage.setItem(PLACED_KEY, token);
  } catch {
    // Without tab storage the order page opens as on any other visit.
  }
}
