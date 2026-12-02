/** A refusal from the shop's API, or a failure to reach it: `code` is the shop's own (`sold_out`, `not_found`, `unreachable`, …). */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
