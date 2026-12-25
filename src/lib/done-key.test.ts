import type { KeyboardEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { doneField } from "./done-key";

function press(key: string, { composing = false, keyCode = key === "Enter" ? 13 : 9 } = {}) {
  const event = { key, keyCode, nativeEvent: { isComposing: composing }, preventDefault: vi.fn(), currentTarget: { blur: vi.fn() } };
  doneField.onKeyDown(event as unknown as KeyboardEvent<HTMLInputElement>);
  return { kept: event.preventDefault.mock.calls.length, left: event.currentTarget.blur.mock.calls.length };
}

describe("return in a field of the last step (DAN-263)", () => {
  it("is the keyboard's done key, which puts the keyboard away and sends nothing", () => {
    expect(doneField.enterKeyHint).toBe("done");
    expect(press("Enter")).toEqual({ kept: 1, left: 1 });
  });

  it("is left alone while characters are being composed, and any other key always", () => {
    expect(press("Enter", { composing: true, keyCode: 229 })).toEqual({ kept: 0, left: 0 });
    expect(press("Tab")).toEqual({ kept: 0, left: 0 });
  });

  // Safari gives the return that accepts the characters after it has said that composing is over, with the code 229.
  it("sends nothing and keeps the field for Safari's return after composing", () => {
    expect(press("Enter", { keyCode: 229 })).toEqual({ kept: 1, left: 0 });
  });
});
