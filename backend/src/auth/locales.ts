export const LOCALES = ["en", "az", "ru", "tr"] as const;
export type Locale = (typeof LOCALES)[number];
