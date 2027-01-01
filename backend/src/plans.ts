/**
 * Plan catalogue: the source of truth served at GET /v1/plans.
 * The website compiles the same values in (frontend/src/config/plans.ts) so showing prices does not
 * wake this API; test/unit/plans.test.ts fails if the two drift apart.
 * Prices are fixed per-currency price points (placeholders until billing is set up).
 */
export type Currency = "AZN" | "USD" | "TRY" | "RUB";
export type PlanId = "free" | "starter" | "pro" | "business";

export interface Plan {
  id: PlanId;
  monthlyPrice: Record<Currency, number>;
  highlighted?: boolean;
  limits: {
    operationsPerMonth: number;
    /** AI steps call a paid model, so they have their own monthly cap. */
    aiStepsPerMonth: number;
    activeWorkflows: number | null;
    minScheduleMinutes: number;
    historyDays: number;
    members: number;
  };
  features: Array<"webhooks" | "conditionalLogic" | "aiSteps" | "prioritySupport" | "teamRoles">;
}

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

export const planOf = (id: string): Plan => PLANS.find((p) => p.id === id) ?? PLANS[0]!;
