import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Channel = { query: string; onRefused: (code: string) => void; stopped: boolean };
const channels = vi.hoisted(() => [] as Channel[]);
vi.mock("./live", () => ({
  live: (options: { query: string; onRefused: (code: string) => void }) => {
    const channel = { query: options.query, onRefused: options.onRefused, stopped: false };
    channels.push(channel);
    return () => void (channel.stopped = true);
  },
}));

beforeEach(() => {
  vi.resetModules();
  channels.length = 0;
  vi.stubEnv("NEXT_PUBLIC_DAN_CLOUD_URL", "https://api.shop.example");
  vi.stubEnv("NEXT_PUBLIC_DAN_SHOP", "goldendragon");
});
afterEach(() => void vi.unstubAllEnvs());

describe("following a table on a cloud from before the reason (DAN-261)", () => {
  const follow = async () => (await import("./table")).followTable("tok", { onData: () => {}, onClosed: () => {} });

  it("subscribes once more without the reason when the channel is refused, and not a third time", async () => {
    const stop = await follow();
    expect(channels[0].query).toContain("nameZh reason }");
    channels[0].onRefused("error");
    expect(channels).toHaveLength(2);
    expect(channels[1].query).toContain("takenOff { number nameEn nameZh }");
    channels[1].onRefused("error");
    expect(channels).toHaveLength(2);
    stop();
    expect(channels[1].stopped).toBe(true);
  });

  it("does not ask again for a refusal of another kind", async () => {
    await follow();
    channels[0].onRefused("unauthorized");
    expect(channels).toHaveLength(1);
  });
});
