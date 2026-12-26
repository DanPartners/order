import { fillIn, gap, primaryName } from "./format";
import type { CopyKey } from "./i18n";
import type { Seller, Shop } from "./types";

type Words = (key: CopyKey) => string;
type Named = Pick<Shop, "name" | "nameZh">;

const REGISTERED: Record<NonNullable<Seller["registeredIn"]>, CopyKey> = {
  england_and_wales: "registeredEngland",
  scotland: "registeredScotland",
  northern_ireland: "registeredNorthernIreland",
};

/** The shop's name where it is another than the legal one: a business that trades under its own says it once. */
function tradesAs(seller: Seller, shop: Named, locale: string): string | null {
  const name = primaryName(shop.name, shop.nameZh, locale).trim();
  return name.toLowerCase() === seller.legalName.toLowerCase() ? null : name;
}

/**
 * Who sells (DAN-312), in the words of the bill that Dan emails: `said`, the
 * sentences with only the parts that the owner has filled in, and after them
 * how to reach the business.
 */
export function sellerLine(seller: Seller, shop: Named, locale: string, t: Words): { said: string; email: string; phone: string | null } {
  const name = tradesAs(seller, shop, locale);
  const { companyNumber, registeredIn, registeredOffice, vatNumber } = seller;
  const said = [
    name === null ? fillIn(t("soldBy"), { legal: seller.legalName }) : fillIn(t("soldByTrading"), { legal: seller.legalName, shop: name }),
    ...(companyNumber && registeredIn ? [fillIn(t(REGISTERED[registeredIn]), { number: companyNumber })] : []),
    ...(registeredOffice ? [fillIn(t("registeredOffice"), { address: registeredOffice })] : []),
    fillIn(t("businessAddress"), { address: seller.businessAddress }),
    ...(vatNumber ? [fillIn(t("vatNumber"), { number: vatNumber })] : []),
  ];
  return { said: said.join(gap(locale)), email: seller.email, phone: seller.phone };
}

/** The same as one line of plain words, for the bill and the picture of it. */
export function sellerWords(seller: Seller, shop: Named, locale: string, t: Words): string {
  const { said, email, phone } = sellerLine(seller, shop, locale, t);
  return `${said}${gap(locale)}${phone ? `${email} ${phone}` : email}`;
}

/** Whom the customer is buying from, beside the button that places the order. Until the owner has said who runs the shop, the shop. */
export function buyingWords(seller: Seller | null, shop: Named, locale: string, t: Words): string {
  const name = seller ? tradesAs(seller, shop, locale) : null;
  if (seller && name !== null) return fillIn(t("buyingFromSeller"), { legal: seller.legalName, shop: name });
  return fillIn(t("buyingFrom"), { shop: seller?.legalName ?? primaryName(shop.name, shop.nameZh, locale) });
}
