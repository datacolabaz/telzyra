import { z } from "zod";

/** Schedule trigger configuration and the calculation of the next run in the user's time zone. */
const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

const isTimezone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const scheduleConfig = z.object({
  frequency: z.enum(["interval", "daily", "weekly", "monthly"]).default("daily"),
  every_minutes: z.number().int().min(1).max(1440).default(60).describe("interval"),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM").default("09:00").describe("HH:MM"),
  weekday: z.enum(WEEKDAYS).default("monday"),
  day_of_month: z.number().int().min(1).max(28).default(1).describe("1–28"),
  timezone: z.string().refine(isTimezone, "unknown time zone").default("Asia/Baku").describe("Asia/Baku, Europe/Berlin, UTC…"),
});
export type ScheduleConfig = z.infer<typeof scheduleConfig>;

export const intervalMinutes = (c: ScheduleConfig) => ({ interval: c.every_minutes, daily: 1440, weekly: 10_080, monthly: 40_320 })[c.frequency];

/** Wall-clock parts of an instant in a time zone. */
function local(at: number, timeZone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(at)
      .map((x) => [x.type, Number(x.value)]),
  ) as Record<string, number>;
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
}

/** The instant at which the time zone's clock shows `wall` (ms, written as if it were UTC). */
function toInstant(wall: number, timeZone: string) {
  let t = wall - (local(wall, timeZone) - wall);
  // Second pass: the offset may differ at the computed instant (daylight-saving change).
  t = wall - (local(t, timeZone) - t);
  return t;
}

/** First run strictly after `after`. */
export function nextRun(c: ScheduleConfig, after: Date): Date {
  if (c.frequency === "interval") {
    const step = c.every_minutes * 60_000;
    return new Date((Math.floor(after.getTime() / step) + 1) * step);
  }
  const [h, m] = c.time.split(":").map(Number) as [number, number];
  const today = new Date(local(after.getTime(), c.timezone));
  for (let i = 0; i < 70; i++) {
    const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i, h, m));
    if (c.frequency === "weekly" && WEEKDAYS[(day.getUTCDay() + 6) % 7] !== c.weekday) continue;
    if (c.frequency === "monthly" && day.getUTCDate() !== c.day_of_month) continue;
    const at = toInstant(day.getTime(), c.timezone);
    if (at > after.getTime()) return new Date(at);
  }
  throw new Error("no next run");
}
