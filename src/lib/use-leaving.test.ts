import { describe, expect, it } from "vitest";
import { withLeaving, type Kept } from "./use-leaving";

const keyOf = (row: string) => row;
const keys = (rows: Kept<string>[]) => rows.map((row) => (row.leaving ? `(${row.key})` : row.key));

describe("withLeaving", () => {
  it("keeps a row that has gone where it stood, marked leaving", () => {
    const first = withLeaving([], ["a", "b", "c"], keyOf);
    expect(keys(first)).toEqual(["a", "b", "c"]);
    expect(keys(withLeaving(first, ["a", "c"], keyOf))).toEqual(["a", "(b)", "c"]);
    expect(keys(withLeaving(first, ["b", "c"], keyOf))).toEqual(["(a)", "b", "c"]);
    expect(keys(withLeaving(first, ["a", "b"], keyOf))).toEqual(["a", "b", "(c)"]);
  });

  it("keeps rows that go one after another in their order", () => {
    const first = withLeaving([], ["a", "b", "c", "d"], keyOf);
    const second = withLeaving(first, ["a", "c", "d"], keyOf);
    expect(keys(withLeaving(second, ["a", "d"], keyOf))).toEqual(["a", "(b)", "(c)", "d"]);
  });

  it("puts new rows where the list has them, and brings back a row that returns", () => {
    const first = withLeaving([], ["a", "b"], keyOf);
    const second = withLeaving(first, ["a"], keyOf);
    expect(keys(withLeaving(second, ["a", "x"], keyOf))).toEqual(["a", "(b)", "x"]);
    expect(keys(withLeaving(second, ["a", "b"], keyOf))).toEqual(["a", "b"]);
  });

  it("carries the row as it is now while it stays, and as it last was once gone", () => {
    const byId = (row: { id: string; qty: number }) => row.id;
    const first = withLeaving([], [{ id: "a", qty: 1 }], byId);
    const second = withLeaving(first, [{ id: "a", qty: 2 }], byId);
    expect(second[0].item.qty).toBe(2);
    const third = withLeaving(second, [], byId);
    expect(third).toEqual([{ key: "a", item: { id: "a", qty: 2 }, leaving: true }]);
  });
});
