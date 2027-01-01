/**
 * Dates and numbers for client components. Chrome ships without Azerbaijani locale data and would
 * print "2027 M01 1", so those dates are composed here. Everything else uses Intl.
 */
const AZ_MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"];
const AZ_SHORT = ["yan", "fev", "mar", "apr", "may", "iyn", "iyl", "avq", "sen", "okt", "noy", "dek"];

export type DateStyle = "day" | "long" | "dateTime" | "dateTimeSeconds";

const OPTIONS: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  day: { day: "numeric", month: "short" },
  long: { dateStyle: "long" },
  dateTime: { dateStyle: "medium", timeStyle: "short" },
  dateTimeSeconds: { dateStyle: "medium", timeStyle: "medium" },
};

export function formatDate(value: string | Date, locale: string, style: DateStyle, timeZone?: string): string {
  const date = new Date(value);
  if (!locale.startsWith("az")) return new Intl.DateTimeFormat(locale, { ...OPTIONS[style], timeZone }).format(date);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone }).formatToParts(date).map((p) => [p.type, p.value]),
  );
  const month = Number(parts.month) - 1;
  parts.day = String(Number(parts.day));
  if (style === "day") return `${parts.day} ${AZ_SHORT[month]}`;
  if (style === "long") return `${parts.day} ${AZ_MONTHS[month]} ${parts.year}`;
  return `${parts.day} ${AZ_SHORT[month]} ${parts.year}, ${parts.hour}:${parts.minute}${style === "dateTimeSeconds" ? `:${parts.second}` : ""}`;
}

/** Azerbaijani writes numbers like German: 10.000 and 1,5. */
export function numberFormat(locale: string, options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  return new Intl.NumberFormat(locale.startsWith("az") ? "de-DE" : locale, options);
}
