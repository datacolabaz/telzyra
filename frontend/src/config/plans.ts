import type { Currency } from "./currency";

/**
 * Subscription plans.
 *
 * Same values as GET /v1/plans on the Platform API (backend/src/plans.ts); a backend test fails
 * if the two drift apart. They are compiled in rather than fetched: fetching identical data would
 * wake the sleeping API on every cache refresh. Values are placeholders until billing is set up.
 * Plan names and descriptions are localized via messages/<locale>/pricing.json (plans.<id>).
 */
export type PlanId = "free" | "starter" | "pro" | "business";

export interface PlanLimits {
  /** Node executions per month. */
  operationsPerMonth: number;
  /** AI steps per month (they call a paid model, so they have their own cap). */
  aiStepsPerMonth: number;
  /** Simultaneously active workflows. null = unlimited. */
  activeWorkflows: number | null;
  /** Minimum interval between scheduled runs, in minutes. */
  minScheduleMinutes: number;
  /** Execution history retention, in days. */
  historyDays: number;
  /** Workspace members. */
  members: number;
}

export interface Plan {
  id: PlanId;
  /**
   * Monthly price per display currency. Fixed price points, not live conversions.
   * PLACEHOLDERS derived from USD (AZN 1.70 peg; ~48 TRY, ~80 RUB per USD, Nov 2026),
   * rounded to clean local price points. Final values come from the billing backend.
   */
  monthlyPrice: Record<Currency, number>;
  highlighted?: boolean;
  limits: PlanLimits;
  /** Feature flags rendered from pricing.json features.<key>. */
  features: Array<"webhooks" | "conditionalLogic" | "aiSteps" | "prioritySupport" | "teamRoles">;
}

/** Yearly price = monthlyPrice × yearlyMonths (10 = "2 months free"). */
export const BILLING = { yearlyMonths: 10 } as const;

export const PLANS: Plan[] = [
  {
    id: "free",
    monthlyPrice: { AZN: 0, USD: 0, TRY: 0, RUB: 0 },
    limits: { operationsPerMonth: 1000, aiStepsPerMonth: 0, activeWorkflows: 2, minScheduleMinutes: 15, historyDays: 7, members: 1 },
    features: ["webhooks"],
  },
  {
    id: "starter",
    monthlyPrice: { AZN: 15, USD: 9, TRY: 449, RUB: 749 },
    limits: { operationsPerMonth: 10000, aiStepsPerMonth: 0, activeWorkflows: 10, minScheduleMinutes: 5, historyDays: 30, members: 1 },
    features: ["webhooks", "conditionalLogic"],
  },
  {
    id: "pro",
    monthlyPrice: { AZN: 32, USD: 19, TRY: 949, RUB: 1549 },
    highlighted: true,
    limits: { operationsPerMonth: 40000, aiStepsPerMonth: 300, activeWorkflows: null, minScheduleMinutes: 1, historyDays: 30, members: 3 },
    features: ["webhooks", "conditionalLogic", "aiSteps"],
  },
  {
    id: "business",
    monthlyPrice: { AZN: 83, USD: 49, TRY: 2449, RUB: 3990 },
    limits: { operationsPerMonth: 150000, aiStepsPerMonth: 1000, activeWorkflows: null, minScheduleMinutes: 1, historyDays: 90, members: 10 },
    features: ["webhooks", "conditionalLogic", "aiSteps", "teamRoles", "prioritySupport"],
  },
];
