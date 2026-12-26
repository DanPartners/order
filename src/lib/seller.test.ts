import { describe, expect, it } from "vitest";
import { copyFor } from "./i18n";
import { buyingWords, sellerLine, sellerWords } from "./seller";
import type { Seller } from "./types";

const shop = { name: "Golden Dragon", nameZh: "金龍" };
const person: Seller = { legalName: "Mei Chan", companyNumber: null, registeredIn: null, registeredOffice: null, businessAddress: "1 High St, Leeds, LS1 1AA", email: "hello@dragon.example", phone: null, vatNumber: null };
const company: Seller = {
  ...person,
  legalName: "Dragon Foods Ltd",
  companyNumber: "01234567",
  registeredIn: "england_and_wales",
  registeredOffice: "2 Park Row, Leeds",
  phone: "0113 496 0000",
  vatNumber: "GB123456789",
};
const words = (seller: Seller, locale: "en" | "zh-Hant" = "en", of = shop) => sellerWords(seller, of, locale, (key) => copyFor(locale, false)[key]);
const buying = (seller: Seller | null, locale: "en" | "zh-Hant" = "en", of = shop) => buyingWords(seller, of, locale, (key) => copyFor(locale, false)[key]);

describe("who sells, as the law asks (DAN-312)", () => {
  it("is said in the words of the emailed bill, with only the parts that are filled in", () => {
    expect(words(person)).toBe("Sold by Mei Chan, trading as Golden Dragon. Business address: 1 High St, Leeds, LS1 1AA. hello@dragon.example");
    expect(words(company)).toBe(
      "Sold by Dragon Foods Ltd, trading as Golden Dragon. Registered in England and Wales, company no. 01234567. Registered office: 2 Park Row, Leeds. Business address: 1 High St, Leeds, LS1 1AA. VAT number: GB123456789. hello@dragon.example 0113 496 0000",
    );
  });

  it("in Chinese too, where a name in Latin letters stands clear of the sentence", () => {
    expect(words(person, "zh-Hant")).toBe("由 Mei Chan（以金龍名義營業）銷售。營業地址：1 High St, Leeds, LS1 1AA。hello@dragon.example");
    expect(words({ ...company, legalName: "金龍食品有限公司" }, "zh-Hant", { name: "Golden Dragon", nameZh: "" })).toBe(
      "由金龍食品有限公司（以 Golden Dragon 名義營業）銷售。於英格蘭及威爾斯註冊，公司編號 01234567。註冊辦事處：2 Park Row, Leeds。營業地址：1 High St, Leeds, LS1 1AA。增值稅號碼：GB123456789。hello@dragon.example 0113 496 0000",
    );
  });

  it("names the part of the United Kingdom a company is registered in", () => {
    expect(words({ ...company, registeredIn: "scotland" })).toContain(" Registered in Scotland, company no. 01234567. ");
    expect(words({ ...company, registeredIn: "northern_ireland" })).toContain(" Registered in Northern Ireland, company no. 01234567. ");
    expect(words({ ...company, registeredIn: "scotland" }, "zh-Hant")).toContain("。於蘇格蘭註冊，公司編號 01234567。");
    expect(words({ ...company, registeredIn: "northern_ireland" }, "zh-Hant")).toContain("。於北愛爾蘭註冊，公司編號 01234567。");
  });

  it("says one name once, where the shop trades under its legal name", () => {
    expect(words({ ...person, legalName: "Golden dragon" })).toMatch(/^Sold by Golden dragon\. Business address: /);
    expect(words({ ...person, legalName: "金龍" }, "zh-Hant")).toMatch(/^由金龍銷售。營業地址：/);
  });

  it("ends a sentence once, after a name or an address that has a full stop of its own", () => {
    const dotted = { ...person, legalName: "Golden Dragon Ltd.", businessAddress: "1 High St." };
    expect(words(dotted)).toBe("Sold by Golden Dragon Ltd., trading as Golden Dragon. Business address: 1 High St. hello@dragon.example");
    expect(words({ ...dotted, legalName: "Golden Dragon." })).toMatch(/^Sold by Golden Dragon\., trading as Golden Dragon\. /);
    expect(words({ ...dotted, legalName: "Golden Dragon Ltd." }, "en", { name: "Golden Dragon Ltd.", nameZh: "" })).toMatch(/^Sold by Golden Dragon Ltd\. Business address: 1 High St\. hello/);
  });

  it("gives how to reach them apart from the sentences, for a page to make links of", () => {
    const line = sellerLine(company, shop, "en", (key) => copyFor("en", false)[key]);
    expect(line.said).toMatch(/^Sold by Dragon Foods Ltd, .* VAT number: GB123456789\.$/);
    expect([line.email, line.phone]).toEqual(["hello@dragon.example", "0113 496 0000"]);
    expect(sellerLine(person, shop, "en", (key) => copyFor("en", false)[key]).phone).toBeNull();
  });
});

describe("whom the customer is buying from, beside the last button", () => {
  it("is the legal name and the shop's, and the shop's alone until the owner has said", () => {
    expect(buying(person)).toBe("You are buying from Mei Chan, trading as Golden Dragon.");
    expect(buying({ ...person, legalName: "Golden Dragon" })).toBe("You are buying from Golden Dragon.");
    expect(buying(null)).toBe("You are buying from Golden Dragon.");
    expect(buying(person, "zh-Hant")).toBe("你正向 Mei Chan（以金龍名義營業）購買。");
    expect(buying({ ...person, legalName: "金龍" }, "zh-Hant")).toBe("你正向金龍購買。");
    expect(buying(null, "zh-Hant", { name: "Golden Dragon", nameZh: "" })).toBe("你正向 Golden Dragon 購買。");
  });
});
