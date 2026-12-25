/**
 * A Chinese keyboard can type letters, numbers and the space in full width: ＬＥＡＦ１０ reads as LEAF10 (DAN-211,
 * text 27). Those alone are made ordinary ones, for a promo code and a postcode. Normalising the whole text (NFKC)
 * would also make a letter or a number of ① or ﬁ, and pass a code that was not typed.
 */
export const ordinary = (value: string) => value.replace(/[\u3000\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g, (wide) => wide.normalize("NFKC"));
