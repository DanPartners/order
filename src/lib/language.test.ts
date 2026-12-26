import { afterEach, describe, expect, it, vi } from "vitest";
import { deviceLocale, languageBootScript, linkLocale, startChoice, LANGUAGE_KEYS } from "./language";

const shared = "order.dan.partners";

describe("the language of a phone (DAN-231)", () => {
  it("is Traditional Chinese for any kind of Chinese, Cantonese too, in any letter case", () => {
    for (const tag of ["zh", "zh-CN", "zh-Hans", "zh-TW", "zh-HK", "zh-Hant-HK", "yue", "yue-Hant-HK", "ZH-hk", "Yue"]) expect(deviceLocale(tag), tag).toBe("zh-Hant");
  });

  it("is English for every other, and with none", () => {
    // "zha" is Zhuang: its tag only begins with the same letters.
    for (const tag of ["en", "en-GB", "ja", "fr-FR", "zha", "", undefined]) expect(deviceLocale(tag), String(tag)).toBe("en");
  });
});

describe("what decides the language a shop's page starts in (DAN-231)", () => {
  const en = { locale: "en", reading: null };
  const zh = { locale: "zh-Hant", reading: null };

  it("is the choice made at this shop, then the last one at any shop, then the phone's, then English", () => {
    expect(startChoice({ ...en, chosen: true }, zh, "zh-HK")).toEqual(en);
    expect(startChoice({ ...zh, chosen: true }, en, "en-GB")).toEqual(zh);
    expect(startChoice({ ...zh, chosen: false }, en, "zh-HK")).toEqual(en);
    expect(startChoice(null, zh, "en-GB")).toEqual(zh);
    expect(startChoice(null, en, "zh-HK")).toEqual(en);
    expect(startChoice(null, null, "zh-HK")).toEqual(zh);
    expect(startChoice(null, null, "en-GB")).toEqual(en);
    expect(startChoice(null, null, undefined)).toEqual(en);
  });

  it("takes a booking email's link after a choice by hand at this shop, and before all else (DAN-211, text 68)", () => {
    expect(linkLocale("?lang=zh")).toBe("zh-Hant");
    expect(linkLocale("?lang=en")).toBe("en");
    for (const search of ["", "?lang=fr", "?lang=", "?language=zh"]) expect(linkLocale(search), search).toBeNull();
    expect(startChoice({ ...en, chosen: false, linked: "zh-Hant" }, en, "en-GB")).toEqual(zh);
    expect(startChoice({ ...en, chosen: false, linked: "en" }, zh, "zh-HK")).toEqual(en);
    expect(startChoice({ ...en, chosen: true, linked: "zh-Hant" }, zh, "zh-HK")).toEqual(en);
    expect(startChoice({ locale: "zh-Hant", linked: "en" }, null, "en-GB")).toEqual(zh);
    expect(startChoice({ ...en, chosen: false, linked: "fr" }, zh, "en-GB")).toEqual(zh);
  });

  it("carries the further language of the menu's names (DAN-137)", () => {
    expect(startChoice(null, { locale: "en", reading: "ja" }, "zh-HK")).toEqual({ locale: "en", reading: "ja" });
    expect(startChoice(null, { locale: "zh-Hant", reading: "zh_hans" }, "en-GB")).toEqual({ locale: "zh-Hant", reading: "zh_hans" });
    expect(startChoice(null, { locale: "en", reading: "klingon" }, "en-GB")).toEqual(en);
  });

  it("reads a record from before choices were marked: Chinese or a further language was a tap, English may not have been", () => {
    expect(startChoice({ locale: "zh-Hant", basket: [] }, en, "en-GB")).toEqual(zh);
    expect(startChoice({ locale: "en", reading: "ja", basket: [] }, zh, "zh-HK")).toEqual({ locale: "en", reading: "ja" });
    expect(startChoice({ locale: "en", reading: null, basket: [] }, null, "zh-HK")).toEqual(zh);
    expect(startChoice({ locale: "en", basket: [] }, zh, "en-GB")).toEqual(zh);
  });

  it("takes nothing from a record that is not one", () => {
    for (const junk of [undefined, null, 3, "zh-Hant", [], { locale: "fr" }]) {
      expect(startChoice(junk, junk, "en-GB")).toEqual(en);
      expect(startChoice(junk, junk, "zh-HK")).toEqual(zh);
    }
  });
});

describe("the script that sets the page's language before it is painted (DAN-231)", () => {
  /** Runs it on a stand-in page, and says what `<html lang>` it set, or none. */
  function boot(stored: Record<string, string> | "no storage", languages: string[], where: { host: string; pathname: string; search?: string } = { host: shared, pathname: "/lotus/checkout" }) {
    const documentElement: { lang?: string } = {};
    const localStorage = {
      getItem: (key: string) => {
        if (stored === "no storage") throw new Error("private mode");
        return stored[key] ?? null;
      },
    };
    const run = new Function("location", "localStorage", "navigator", "document", languageBootScript("", shared));
    run(where, localStorage, { languages, language: languages[0] }, { documentElement });
    return documentElement.lang;
  }

  it("says what the page itself will work out, for every mix of records and phones", () => {
    const records = [
      null,
      { locale: "en" },
      { locale: "zh-Hant" },
      { locale: "en", reading: "ja" },
      { locale: "zh-Hant", reading: "zh_hans" },
      { locale: "en", reading: "klingon" },
      { locale: "en", chosen: true },
      { locale: "zh-Hant", chosen: true },
      { locale: "en", chosen: false },
      { locale: "zh-Hant", chosen: false },
      { locale: "en", chosen: false, linked: "zh-Hant" },
      { locale: "en", chosen: false, linked: "en" },
      { locale: "en", chosen: true, linked: "zh-Hant" },
    ];
    for (const shop of records) {
      for (const last of [null, { locale: "en" }, { locale: "zh-Hant" }, { locale: "fr" }]) {
        for (const tag of ["en-GB", "zh-HK", "YUE", "zha", ""]) {
          const stored: Record<string, string> = {};
          if (shop) stored[`${LANGUAGE_KEYS.shop}:lotus`] = JSON.stringify(shop);
          if (last) stored[LANGUAGE_KEYS.last] = JSON.stringify(last);
          const expected = startChoice(shop, last, tag).locale === "zh-Hant" ? "zh-Hant" : undefined;
          expect(boot(stored, tag ? [tag] : []), JSON.stringify({ shop, last, tag })).toBe(expected);
        }
      }
    }
  });

  it("takes the language of an email's link on a booking's page (DAN-211, text 68) and an order's (DAN-313) at once, unless one was chosen at the shop", () => {
    const record = (value: unknown) => ({ [`${LANGUAGE_KEYS.shop}:lotus`]: JSON.stringify(value) });
    for (const pathname of ["/lotus/booking/abc", "/lotus/order/abc"]) {
      const page = (search: string) => ({ host: shared, pathname, search });
      expect(boot({}, ["en-GB"], page("?lang=zh")), pathname).toBe("zh-Hant");
      expect(boot({}, ["zh-HK"], page("?lang=en")), pathname).toBeUndefined();
      expect(boot(record({ locale: "en", chosen: true }), ["en-GB"], page("?lang=zh")), pathname).toBeUndefined();
      expect(boot({}, ["zh-HK"], page("?lang=fr")), pathname).toBe("zh-Hant");
    }
    for (const pathname of ["/lotus", "/lotus/checkout"]) expect(boot({}, ["en-GB"], { host: shared, pathname, search: "?lang=zh" }), pathname).toBeUndefined();
  });

  it("still follows the phone with no storage, or with a record that cannot be read", () => {
    expect(boot("no storage", ["zh-HK"])).toBe("zh-Hant");
    expect(boot("no storage", ["en-GB"])).toBeUndefined();
    expect(boot({ [`${LANGUAGE_KEYS.shop}:lotus`]: "{", [LANGUAGE_KEYS.last]: "{" }, ["zh-HK"])).toBe("zh-Hant");
  });
});

describe("what the browser keeps of the language (DAN-231)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  /** One visit to a shop, in a browser that keeps `local`. */
  async function visit(shop: string, local: Map<string, string>, device: string) {
    vi.stubGlobal("window", {
      location: { host: shared, pathname: `/${shop}` },
      navigator: { languages: [device], language: device },
      localStorage: { getItem: (key: string) => local.get(key) ?? null, setItem: (key: string, value: string) => void local.set(key, value) },
    });
    vi.resetModules();
    return import("./storage");
  }

  const kept = (local: Map<string, string>, key: string) => JSON.parse(local.get(key) ?? "null");
  const line = { number: 7, qty: 1, options: [], addons: [] };

  it("never saves the phone's language as a choice, so a shop with none follows the phone after it changes", async () => {
    const local = new Map<string, string>();
    const first = await visit("lotus", local, "zh-HK");
    expect(first.readLocal().locale).toBe("zh-Hant");
    first.writeLocal({ basket: [line] });
    // Written as English with no choice: a page left open from before this takes zh-Hant in a record for a tap.
    expect(kept(local, "dan.customer.v1:lotus")).toMatchObject({ locale: "en", reading: null, chosen: false });
    expect(local.has("dan.customer.language.v1")).toBe(false);
    expect(first.readLocal().locale).toBe("zh-Hant");

    const later = await visit("lotus", local, "en-GB");
    expect(later.readLocal()).toMatchObject({ locale: "en", basket: [{ number: 7 }] });
  });

  it("starts the next shop in the language tapped at the last one, and keeps each shop's own choice", async () => {
    const local = new Map<string, string>();
    (await visit("lotus", local, "en-GB")).chooseLocal("zh-Hant", null);
    expect(kept(local, "dan.customer.v1:lotus")).toMatchObject({ locale: "zh-Hant", chosen: true });

    const next = await visit("goldendragon", local, "en-GB");
    expect(next.readLocal().locale).toBe("zh-Hant");
    next.writeLocal({ basket: [line] });
    // Carried here, not chosen here.
    expect(kept(local, "dan.customer.v1:goldendragon")).toMatchObject({ chosen: false });
    next.chooseLocal("en", null);

    expect((await visit("lotus", local, "en-GB")).readLocal().locale).toBe("zh-Hant");
    expect((await visit("third", local, "zh-HK")).readLocal().locale).toBe("en");
  });

  it("keeps a link's language for the shop's other pages, but not as a choice, and never over one (DAN-211, text 68)", async () => {
    const local = new Map<string, string>();
    const open = await visit("lotus", local, "en-GB");
    open.readLocal();
    (await visit("lotus", local, "en-GB")).followLink("zh-Hant");
    expect(kept(local, "dan.customer.v1:lotus")).toMatchObject({ chosen: false, linked: "zh-Hant" });
    expect(local.has("dan.customer.language.v1")).toBe(false);
    // A tab that was open before writes its bill: the link's language stays.
    open.writeLocal({ basket: [line] });
    expect((await visit("lotus", local, "en-GB")).readLocal()).toMatchObject({ locale: "zh-Hant", basket: [{ number: 7 }] });
    expect((await visit("third", local, "en-GB")).readLocal().locale).toBe("en");

    const chosen = await visit("lotus", local, "en-GB");
    chosen.chooseLocal("en", null);
    chosen.followLink("zh-Hant");
    expect((await visit("lotus", local, "en-GB")).readLocal().locale).toBe("en");
  });

  it("keeps English tapped on a Chinese phone", async () => {
    const local = new Map<string, string>();
    (await visit("lotus", local, "zh-HK")).chooseLocal("en", null);
    expect((await visit("lotus", local, "zh-HK")).readLocal().locale).toBe("en");
  });

  it("still follows the phone where nothing can be kept", async () => {
    const local = new Map<string, string>();
    local.get = () => {
      throw new Error("private mode");
    };
    expect((await visit("lotus", local, "zh-HK")).readLocal().locale).toBe("zh-Hant");
  });
});
