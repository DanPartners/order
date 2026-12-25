import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askAfterCollected } from "./after-collected";
import { ApiError } from "./api-error";
import type { PublicOrder } from "./types";

/**
 * After Collected the live line has ended, so for half an hour the shop is
 * asked once a minute whether the order was put back (DAN-211, text 31).
 */

const token = "a".repeat(32);
const order = (status: string) => ({ number: 7, status }) as unknown as PublicOrder;

describe("asking after an order was collected", () => {
  let asked: number[];
  let answer: PublicOrder | ApiError;
  let start: number;
  let visibility: "visible" | "hidden";
  let onVisibility: (() => void) | null;
  const minutes = () => asked.map((at) => (at - start) / 60_000);
  const pass = (count: number) => vi.advanceTimersByTimeAsync(count * 60_000);
  const look = (now: "visible" | "hidden") => {
    visibility = now;
    onVisibility?.();
  };
  const ask = async () => {
    asked.push(Date.now());
    if (answer instanceof ApiError) throw answer;
    return answer;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    start = Date.now();
    asked = [];
    answer = order("completed");
    visibility = "visible";
    onVisibility = null;
    vi.stubGlobal("document", {
      get visibilityState() {
        return visibility;
      },
      addEventListener: (_: string, listener: () => void) => void (onVisibility = listener),
      removeEventListener: () => void (onVisibility = null),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function run(more: { atOnce?: boolean; onReturn?: boolean } = {}) {
    const found = vi.fn();
    const ended = vi.fn();
    const stop = askAfterCollected(token, start + 30 * 60_000, { ask, found, ended, ...more });
    return { found, ended, stop };
  }

  it("asks once a minute for half an hour, and then no more", async () => {
    const { ended } = run();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(asked).toEqual([]);
    await pass(45);
    expect(minutes()).toEqual(Array.from({ length: 29 }, (_, i) => i + 1));
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("asks nothing while the page is out of sight", async () => {
    run();
    look("hidden");
    await pass(10);
    expect(asked).toEqual([]);
    // Back again: a minute is counted from now, as the return itself is the page's own to read.
    look("visible");
    expect(asked).toEqual([]);
    await pass(1);
    expect(minutes()).toEqual([11]);
  });

  it("asks at the start and on each return where nobody else reads the order", async () => {
    run({ atOnce: true, onReturn: true });
    await pass(0);
    expect(minutes()).toEqual([0]);
    look("hidden");
    await pass(10);
    look("visible");
    await pass(0);
    expect(minutes()).toEqual([0, 10]);
  });

  it("asks nothing at the start when the page opens out of sight", async () => {
    visibility = "hidden";
    run({ atOnce: true, onReturn: true });
    await pass(5);
    expect(asked).toEqual([]);
  });

  it("says so, once, when the order is open again, and asks no more", async () => {
    const { found, ended } = run();
    await pass(1);
    expect(found).not.toHaveBeenCalled();
    answer = order("preparing");
    await pass(1);
    expect(found).toHaveBeenCalledExactlyOnceWith(order("preparing"));
    await pass(40);
    expect(minutes()).toEqual([1, 2]);
    expect(ended).not.toHaveBeenCalled();
  });

  it("goes on after a question that got no answer, and ends where there is no such order", async () => {
    const { found, ended } = run();
    answer = new ApiError("unreachable", "No.");
    await pass(2);
    answer = new ApiError("not_found", "No.");
    await pass(5);
    expect(minutes()).toEqual([1, 2, 3]);
    expect(found).not.toHaveBeenCalled();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("ends at once when the half hour is over already", async () => {
    vi.setSystemTime(start + 31 * 60_000);
    const { ended } = run({ atOnce: true });
    expect(ended).toHaveBeenCalledTimes(1);
    await pass(5);
    expect(asked).toEqual([]);
  });

  it("asks nothing once it is stopped", async () => {
    const { stop, ended } = run();
    stop();
    await pass(40);
    look("visible");
    expect(asked).toEqual([]);
    expect(ended).not.toHaveBeenCalled();
    expect(onVisibility).toBeNull();
  });
});
