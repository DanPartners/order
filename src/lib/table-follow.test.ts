import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Channel = { query: string; onRefused: (code: string, message?: string) => void; stopped: boolean };
const channels = vi.hoisted(() => [] as Channel[]);
vi.mock("./live", () => ({
  live: (options: { query: string; onRefused: (code: string, message?: string) => void }) => {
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

/** The cloud's words for a field it does not have. */
const unknown = (field: string, type: string) => `Unknown field "${field}" on type "${type}".`;

describe("following a table on a cloud from before the ids or the reason (DAN-261, DAN-211 text 81)", () => {
  const follow = async () => (await import("./table")).followTable("tok", { onData: () => {}, onClosed: () => {} });

  it("subscribes once more without the field the cloud names, each once", async () => {
    const stop = await follow();
    expect(channels[0].query).toContain("lines { id number itemId qty");
    expect(channels[0].query).toContain("nameZh reason }");
    channels[0].onRefused("error", unknown("itemId", "TableCartLine"));
    expect(channels[1].query).toContain("takenOff { number nameEn nameZh reason }");
    expect(channels[1].query).not.toContain("itemId");
    channels[1].onRefused("error", unknown("reason", "TableCartTakenOff"));
    expect(channels[2].query).toContain("takenOff { number nameEn nameZh }");
    channels[2].onRefused("error", unknown("reason", "TableCartTakenOff"));
    expect(channels).toHaveLength(3);
    stop();
    expect(channels[2].stopped).toBe(true);
  });

  it("asks for less each time the channel is refused: without the code and charges, then where the table is, then the reason, and no more (DAN-211, texts 52 and 83)", async () => {
    const stop = await follow();
    expect(channels[0].query).toContain("name status tableId key code");
    expect(channels[0].query).toContain("nameZh reason }");
    expect(channels[0].query).toContain("addonsSet");
    channels[0].onRefused("error");
    expect(channels[1].query).not.toContain("addonsSet");
    expect(channels[1].query).toContain("tableId");
    channels[1].onRefused("error");
    expect(channels[2].query).not.toContain("tableId");
    expect(channels[2].query).toContain("nameZh reason }");
    channels[2].onRefused("error");
    expect(channels[3].query).toContain("takenOff { number itemId nameEn nameZh }");
    channels[3].onRefused("error");
    expect(channels).toHaveLength(4);
    stop();
    expect(channels[3].stopped).toBe(true);
  });

  it("does not ask again for a refusal of another kind", async () => {
    await follow();
    channels[0].onRefused("unauthorized");
    channels[0].onRefused("error", "The shop could not do that.");
    expect(channels).toHaveLength(1);
  });
});
