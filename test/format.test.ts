import { describe, expect, it } from "vitest";

import { formatCompact, formatDayLabel, formatHour, formatInt, formatPercent, formatUsd } from "../src/core/format";

describe("format helpers", () => {
  it("formats integers and compact values", () => {
    expect(formatInt(17_540)).toBe("17,540");
    expect(formatCompact(950)).toBe("950");
    expect(formatCompact(127_400)).toBe("127K");
    expect(formatCompact(4_200_000_000)).toBe("4.2B");
    expect(formatCompact(999_950)).toBe("1M");
  });

  it("formats currency, percentages, hours and day labels", () => {
    expect(formatUsd(1432.5)).toBe("$1.4K");
    expect(formatUsd(86.2)).toBe("$86");
    expect(formatUsd(0.42)).toBe("$0.42");
    expect(formatPercent(0.8905)).toBe("89%");
    expect(formatPercent(0.004)).toBe("0.4%");
    expect(formatHour(0)).toBe("12 AM");
    expect(formatHour(14)).toBe("2 PM");
    expect(formatDayLabel("2026-10-05")).toBe("Oct 5");
  });
});
