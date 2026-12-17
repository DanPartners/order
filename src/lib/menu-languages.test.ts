import { describe, expect, it } from "vitest";
import { loadMenuLanguages, loadMenuNames, MENU_LANGUAGES, OWN_NAME, pageLocale, readingOf, refs, secondaryZh, shownName } from "./menu-languages";

function fake(body: unknown, status = 200) {
  const seen: { url: string; body: { query: string; variables: Record<string, unknown> } }[] = [];
  const fetchImpl = (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  };
  return { fetchImpl, seen };
}

const where = { base: "https://cloud.test", shop: "goldendragon" };

describe("the menu's names in more languages (DAN-137)", () => {
  it("knows Dan's ten, each in its own words", () => {
    expect(MENU_LANGUAGES).toHaveLength(10);
    expect(OWN_NAME.ja).toBe("日本語");
    expect(OWN_NAME.zh_hans).toBe("简体中文");
    expect(readingOf("ja")).toBe("ja");
    expect(readingOf("en")).toBeNull();
    expect(readingOf("zh-Hant")).toBeNull();
    expect(readingOf(42)).toBeNull();
  });

  it("keeps the page's words in English, or Traditional Chinese for Simplified", () => {
    expect(pageLocale("zh_hans")).toBe("zh-Hant");
    expect(pageLocale("ja")).toBe("en");
    expect(pageLocale("ro")).toBe("en");
  });

  it("names each place as the cloud does", () => {
    expect(refs.category("c1")).toBe("category/c1");
    expect(refs.item("i1")).toBe("item/i1");
    expect(refs.option("i1", "g1")).toBe("option/i1/g1");
    expect(refs.choice("i1", "g1", "x")).toBe("choice/i1/g1/x");
    expect(refs.addon("a1")).toBe("addon/a1");
  });

  it("shows a translation with the English name under it, and the page's names without one", () => {
    const names = new Map([["item/i1", "卵チャーハン"]]);
    const translated = shownName("Egg fried rice", "蛋炒飯", "en", "ja", names, "item/i1");
    expect(translated).toEqual({ primary: "卵チャーハン", secondary: "Egg fried rice", lang: "ja" });
    // The line under a translation is English: not set in the Chinese font.
    expect(secondaryZh(translated)).toBe("");
    // No translation: as the page shows it anyway.
    const untranslated = shownName("Prawn crackers", "蝦片", "en", "ja", names, "item/i2");
    expect(untranslated).toEqual({ primary: "Prawn crackers", secondary: "蝦片" });
    expect(secondaryZh(untranslated)).toBe("font-zh");
    // Reading Simplified Chinese, an untranslated name is as on the Traditional Chinese page.
    expect(shownName("Prawn crackers", "蝦片", "zh-Hant", "zh_hans", names, "item/i2")).toEqual({ primary: "蝦片", secondary: "Prawn crackers" });
    // No reading language: translations are not used.
    expect(shownName("Egg fried rice", "蛋炒飯", "en", null, names, "item/i1")).toEqual({ primary: "Egg fried rice", secondary: "蛋炒飯" });
    // A translation the same as the English name says it once.
    expect(shownName("Tofu", "", "en", "fr", new Map([["item/i3", "Tofu"]]), "item/i3")).toEqual({ primary: "Tofu", secondary: "", lang: "fr" });
  });

  it("asks the shop which languages it offers, in Dan's order, and none if the cloud cannot say", async () => {
    const offered = fake({ data: { menuLanguages: ["fr", "ja", "xx"] } });
    expect(await loadMenuLanguages({ fetchImpl: offered.fetchImpl, ...where })).toEqual(["ja", "fr"]);
    expect(offered.seen[0].url).toBe("https://cloud.test/graphql?shop=goldendragon");
    const older = fake({ errors: [{ message: "Unknown field", extensions: { code: "error" } }] });
    expect(await loadMenuLanguages({ fetchImpl: older.fetchImpl, ...where })).toEqual([]);
  });

  it("asks for one language's published names, by what they name", async () => {
    const answer = fake({ data: { menuNames: [{ ref: "item/i1", name: "卵チャーハン" }, { ref: "category/c1", name: "ご飯" }] } });
    const names = await loadMenuNames("ja", { fetchImpl: answer.fetchImpl, ...where });
    expect(answer.seen[0].body.variables).toEqual({ l: "ja" });
    expect(names.get("item/i1")).toBe("卵チャーハン");
    expect(names.get("category/c1")).toBe("ご飯");
    const failed = fake({}, 500);
    expect((await loadMenuNames("ja", { fetchImpl: failed.fetchImpl, ...where })).size).toBe(0);
  });
});
