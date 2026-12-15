import { describe, expect, it } from "vitest";
import { fmtNum, shouldUseMobileVideo, timeAgo } from "./format";

describe("timeAgo", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  it("formats recent minutes", () => {
    expect(timeAgo("2026-12-15T11:59:30Z", now)).toBe("just now");
    expect(timeAgo("2026-12-15T11:45:00Z", now)).toBe("15 minutes ago");
    expect(timeAgo("2026-12-15T11:00:00Z", now)).toBe("1 hour ago");
    expect(timeAgo("2026-12-14T12:00:00Z", now)).toBe("yesterday");
  });
  it("handles missing values", () => {
    expect(timeAgo(null)).toBe("unknown time");
  });
});

describe("fmtNum", () => {
  it("formats numbers and fallbacks", () => {
    expect(fmtNum(155.4)).toBe("155");
    expect(fmtNum(155.4, 1)).toBe("155.4");
    expect(fmtNum(null)).toBe("—");
    expect(fmtNum(NaN)).toBe("—");
  });
});

describe("shouldUseMobileVideo", () => {
  it("is a boolean in jsdom", () => {
    expect(typeof shouldUseMobileVideo()).toBe("boolean");
  });
});
