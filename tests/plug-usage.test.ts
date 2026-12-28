import { describe, expect, it } from "vitest";
import { parseUsage, usageRange } from "../src/plug-usage.js";

describe("Wyze plug usage", () => {
  it("keeps hour positions, zero values and day order", () => {
    const day = Date.UTC(2026, 11, 10);
    const output = parseUsage({ usage_record_list: [
      { date_ts: day + 86_400_000, data: [32, 0] },
      { date_ts: String(day), data: '["0","7.5",10]' },
    ] });
    expect(output[0]).toEqual({
      start: "2026-12-10T00:00:00.000Z",
      hourly: [
        { start: "2026-12-10T00:00:00.000Z", value: 0 },
        { start: "2026-12-10T01:00:00.000Z", value: 7.5 },
        { start: "2026-12-10T02:00:00.000Z", value: 10 },
      ],
      total: 17.5,
    });
  });

  it("rejects malformed hourly values and duplicate days", () => {
    expect(() => parseUsage({ usage_record_list: [{ date_ts: 1700006400000, data: '["wrong"]' }] })).toThrow("unexpected usage report");
    const item = { date_ts: 1700006400000, data: [0] };
    expect(() => parseUsage({ usage_record_list: [item, item] })).toThrow("same day");
  });

  it("uses UTC, accepts offset timestamps and checks range order", () => {
    expect(usageRange("2026-12-10", "2026-12-10T03:00:00-05:00")).toEqual({
      start: Date.UTC(2026, 11, 10), end: Date.UTC(2026, 11, 10, 8),
    });
    expect(() => usageRange("2026-12-10", "2026-12-09")).toThrow("earlier");
    expect(parseUsage({ usage_record_list: [] })).toEqual([]);
  });
});
