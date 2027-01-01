/**
 * Ready-made workflow structures. Names and descriptions: app.json templates.items.<id>.
 * Steps that need an app connection leave it empty; the builder asks for it.
 */
export interface WorkflowTemplate {
  id: "formTelegram" | "formStore" | "dailyCheck" | "bigOrders" | "aiSort" | "aiExtract";
  /** Lowest plan that can activate it; empty when the free plan is enough. */
  plan?: "Starter" | "Pro";
  definition: {
    trigger: { connector: string; trigger: string; connectionId?: string | null; config: Record<string, unknown> };
    steps: Array<{ id: string; connector: string; action: string; connectionId?: string | null; input: Record<string, unknown>; runIf?: { step: string; is: boolean } | null }>;
  };
}

const webhook = { connector: "webhook", trigger: "catch_hook", config: {} };

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: "formTelegram",
    definition: { trigger: webhook, steps: [{ id: "notify", connector: "telegram", action: "send_message", input: { text: "{{trigger.body.name}}\n{{trigger.body.phone}}\n{{trigger.body.message}}" } }] },
  },
  {
    id: "formStore",
    definition: {
      trigger: webhook,
      steps: [
        { id: "save", connector: "data_store", action: "set", input: { collection: "leads", key: "{{now}}", value: "{{trigger.body}}" } },
        { id: "email", connector: "email", action: "send_to_team", input: { subject: "{{trigger.body.name}}", text: "{{trigger.body}}" } },
      ],
    },
  },
  {
    id: "dailyCheck",
    definition: {
      trigger: { connector: "schedule", trigger: "on_schedule", config: { frequency: "daily", time: "09:00", timezone: "Asia/Baku" } },
      steps: [
        { id: "request", connector: "http", action: "request", input: { method: "GET", url: "https://telzyra.com" } },
        { id: "save", connector: "data_store", action: "set", input: { collection: "checks", key: "{{trigger.date}}", value: "{{steps.request.status}}" } },
      ],
    },
  },
  {
    id: "bigOrders",
    plan: "Starter",
    definition: {
      trigger: webhook,
      steps: [
        { id: "is_large", connector: "logic", action: "condition", input: { value: "{{trigger.body.amount}}", operator: "greater_than", compare_to: "500" } },
        { id: "notify", connector: "telegram", action: "send_message", input: { text: "{{trigger.body.customer}}: {{trigger.body.amount}}" }, runIf: { step: "is_large", is: true } },
      ],
    },
  },
  {
    id: "aiSort",
    plan: "Pro",
    definition: {
      trigger: { connector: "telegram", trigger: "new_message", config: {} },
      steps: [
        { id: "sort", connector: "ai", action: "classify", input: { text: "{{trigger.text}}", categories: ["sales", "support", "other"] } },
        { id: "is_sales", connector: "logic", action: "condition", input: { value: "{{steps.sort.category}}", operator: "equals", compare_to: "sales" } },
        { id: "save", connector: "data_store", action: "set", input: { collection: "sales", key: "{{trigger.message_id}}", value: "{{trigger.text}}" }, runIf: { step: "is_sales", is: true } },
      ],
    },
  },
  {
    id: "aiExtract",
    plan: "Pro",
    definition: {
      trigger: webhook,
      steps: [
        { id: "extract", connector: "ai", action: "extract", input: { text: "{{trigger.body.text}}", fields: ["name", "company", "amount"] } },
        { id: "save", connector: "data_store", action: "set", input: { collection: "documents", key: "{{now}}", value: "{{steps.extract}}" } },
      ],
    },
  },
];
