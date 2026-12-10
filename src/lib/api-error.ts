/**
 * A refusal from the shop's API, or a failure to reach it: `code` is the shop's own (`sold_out`, `not_found`, `unreachable`, …).
 * `details`: what the shop sent beside the code for the page to word it with, such as a promo code's first day (DAN-67).
 */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}
