import { describe, expect, it } from "vitest";
import { compare, scheduleEvent } from "../../src/integrations/providers/core-steps.js";
import { renderEmail } from "../../src/email/templates.js";
import { nextRun, scheduleConfig } from "../../src/workflows/schedule.js";

const next = (config: unknown, after: string) => nextRun(scheduleConfig.parse(config), new Date(after)).toISOString();

describe("nextRun", () => {
  it("daily in the chosen time zone, strictly after the given moment", () => {
    const c = { frequency: "daily", time: "09:00", timezone: "Asia/Baku" };
    expect(next(c, "2027-01-04T04:59:59Z")).toBe("2027-01-04T05:00:00.000Z");
    expect(next(c, "2027-01-04T05:00:00Z")).toBe("2027-01-05T05:00:00.000Z");
    expect(next(c, "2027-01-04T21:00:00Z")).toBe("2027-01-05T05:00:00.000Z"); // already the next day in Baku
  });
  it("keeps the local time across daylight-saving changes", () => {
    const c = { frequency: "daily", time: "09:00", timezone: "Europe/Berlin" };
    expect(next(c, "2027-03-27T12:00:00Z")).toBe("2027-03-28T07:00:00.000Z");
    expect(next(c, "2027-10-30T12:00:00Z")).toBe("2027-10-31T08:00:00.000Z");
  });
  it("always moves forward when the local time is skipped or repeated", () => {
    for (const time of ["02:30", "03:00", "01:59"]) {
      const c = { frequency: "daily", time, timezone: "Europe/Berlin" };
      let at = new Date("2027-03-26T00:00:00Z");
      for (let i = 0; i < 5; i++) {
        const n = nextRun(scheduleConfig.parse(c), at);
        expect(n.getTime()).toBeGreaterThan(at.getTime());
        expect(n.getTime() - at.getTime()).toBeLessThan(27 * 3600_000);
        at = n;
      }
    }
  });
  it("weekly, monthly and interval", () => {
    expect(next({ frequency: "weekly", weekday: "friday", time: "10:00", timezone: "UTC" }, "2027-01-01T10:00:00Z")).toBe("2027-01-08T10:00:00.000Z");
    expect(next({ frequency: "monthly", day_of_month: 28, time: "00:00", timezone: "UTC" }, "2027-01-28T00:00:00Z")).toBe("2027-02-28T00:00:00.000Z");
    expect(next({ frequency: "interval", every_minutes: 15 }, "2027-01-01T10:07:00Z")).toBe("2027-01-01T10:15:00.000Z");
  });
  it("rejects invalid settings", () => {
    for (const c of [{ time: "25:00" }, { timezone: "Mars/Base" }, { every_minutes: 0 }, { day_of_month: 31 }]) expect(scheduleConfig.safeParse(c).success).toBe(false);
  });
  it("describes the run in local time", () => {
    expect(scheduleEvent(scheduleConfig.parse({}), new Date("2027-01-04T21:30:00Z"))).toMatchObject({ date: "2027-01-05", time: "01:30" });
  });
});

describe("compare", () => {
  const c = (value: string, operator: string, compare_to = "") => compare({ value, operator, compare_to } as never);
  it("compares numbers as numbers and text without case", () => {
    expect(c("10", "greater_than", "9")).toBe(true);
    expect(c("5.0", "equals", "5")).toBe(true);
    expect(c("Hello", "equals", "hello")).toBe(true);
    expect(c("Hello world", "contains", "WORLD")).toBe(true);
    expect(c("2027-01-02", "less_than", "2027-01-10")).toBe(true);
    expect(c("  ", "is_empty")).toBe(true);
    expect(c("x", "is_not_empty")).toBe(true);
  });
  it("refuses an ordering of things that have no order", () => expect(() => c("abc", "greater_than", "5")).toThrow());
});

describe("renderEmail", () => {
  it("escapes values in HTML and keeps the subject on one line", () => {
    const m = renderEmail("workflowFailed", "az", { workflow: `<img src=x>\r\nBcc: a@b.c`, step: "s", code: "X" }, "https://telzyra.com/az/x");
    expect(m.html).not.toContain("<img");
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.subject).toContain("İş axını uğursuz oldu");
  });
  it("shows the link as text below the button, in every language", () => {
    for (const locale of ["en", "az", "ru", "tr"]) {
      const m = renderEmail("verify", locale, { name: "A" }, "https://telzyra.com/verify-email#token=abc");
      expect(m.html.match(/https:\/\/telzyra\.com\/verify-email#token=abc/g)).toHaveLength(3); // button, link, link text
      expect(m.html + m.subject + m.text).not.toMatch(/[{}]/);
    }
  });
  it("does not expand placeholders that come from values", () => {
    expect(renderEmail("message", "en", { subject: "{workspace}", text: "{subject}", workspace: "W" }).text).toContain("{subject}");
  });
});
