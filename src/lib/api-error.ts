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

/** Whether a cloud refused a question for a field it does not have: an older one, asked for something newer than itself. */
export const unknownField = (error: unknown) => error instanceof ApiError && error.code === "error" && error.message.startsWith("Unknown field");

/**
 * The field of what was sent that the cloud refused the whole request for, as it does not have it: an older one. Only its
 * own words for that, whole (DAN-211, text 81): nothing else may make this site leave something out of an order.
 */
export function unknownInput(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.code !== "error") return null;
  return /^Invalid value for argument "[^"]*", unknown field "(\w+)" of type "\w+"$/.exec(error.message)?.[1] ?? null;
}
