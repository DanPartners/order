import type { PayWith } from "./types";

/** The least Stripe and Square take (DAN-263). */
const CARD_MINIMUM_PENCE = 30;

/** Whether this is too little to pay by card. A free order needs no card. */
export const underCardMinimum = (pay: PayWith | null, sumPence: number, free: boolean): boolean => pay === "card" && !free && sumPence < CARD_MINIMUM_PENCE;
