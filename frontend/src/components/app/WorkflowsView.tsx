"use client";

import { formatDate } from "@/i18n/format";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, CheckCircle2, ChevronDown, Copy, CopyPlus, Loader2, Pause, Play, Plus, RefreshCw, Save, Trash2, Webhook, Clock, XCircle, FlaskConical } from "lucide-react";
import { Badge, buttonClass, Card } from "@/components/ui/primitives";
import { createTranslator } from "@/i18n/translator";
import type { Messages } from "@/i18n/messages";
import { WORKFLOW_TEMPLATES, type WorkflowTemplate } from "@/config/workflow-templates";
import { dataPaths, type DataPath } from "@/lib/template-paths";
import { ApiError, createApi, type ConnectionInfo, type ConnectorInfo, type JsonSchema } from "@/lib/api/client";

type T = ReturnType<typeof createTranslator<Messages["app"]>>;

interface Step {
  id: string;
  connector: string;
  action: string;
  connectionId?: string | null;
  input: Record<string, unknown>;
  runIf?: { step: string; is: boolean } | null;
}
interface Definition {
  trigger: { connector: string; trigger: string; connectionId?: string | null; config: Record<string, unknown> };
  steps: Step[];
}
interface WorkflowSummary {
  id: string;
  name: string;
  status: "DRAFT" | "ACTIVE" | "PAUSED";
  steps: number;
  trigger: Definition["trigger"];
  updatedAt: string;
  /** Error code of the last check for new events, while the workflow is active. */
  triggerError: string | null;
}
interface Workflow {
  id: string;
  name: string;
  status: WorkflowSummary["status"];
  definition: Definition;
  triggerError?: string | null;
  nextRunAt?: string | null;
}
interface StepRecord {
  stepId: string;
  status: "succeeded" | "failed" | "skipped";
  output?: unknown;
  error?: { code: string; message: string };
  durationMs: number;
}
interface Execution {
  id: string;
  status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED";
  source: "manual" | "test" | "webhook" | "poll" | "schedule" | "retry";
  triggerData: unknown;
  steps: StepRecord[];
  error: string | null;
  createdAt: string;
}

/** Built-in blocks have localized names; app names and their actions come from the API. */
const CORE = new Set(["webhook", "schedule", "logic", "ai", "data_store", "email"]);
const coreName = (t: T, connector: string, key: string | null, fallback: string) => (CORE.has(connector) ? t(`workflows.core.${key ? `${connector}.${key}` : connector}` as never) : fallback);

const MANUAL = { connector: "manual", trigger: "manual" };
const STATUS_TONE = { DRAFT: "neutral", ACTIVE: "go", PAUSED: "warn" } as const;
const RUN_TONE = { QUEUED: "neutral", RUNNING: "brand", SUCCEEDED: "go", FAILED: "warn" } as const;

interface Props {
  apiUrl: string;
  csrfToken: string;
  messages: Messages["app"];
  dateLocale: string;
  integrationsHref: string;
  billingHref: string;
  /** Workflow to open from the URL (?id=…), so a reload keeps the builder open. */
  initialOpenId?: string;
}

export function WorkflowsView({ apiUrl, csrfToken, messages, dateLocale, integrationsHref, billingHref, initialOpenId }: Props) {
  const t = useMemo(() => createTranslator(messages, "app"), [messages]);
  const api = useMemo(() => createApi(apiUrl, csrfToken), [apiUrl, csrfToken]);
  const [connectors, setConnectors] = useState<ConnectorInfo[]>([]);
  const [connections, setConnections] = useState<ConnectionInfo[]>([]);
  const [list, setList] = useState<WorkflowSummary[] | null>(null);
  const [openId, setOpenId] = useState<string | "new" | null>(initialOpenId ?? null);
  // Remount the builder only when the user opens a workflow, not when a new one gets its id on first save.
  const [openKey, setOpenKey] = useState(0);
  const syncUrl = (id: string | null) => {
    const u = new URL(window.location.href);
    if (id) u.searchParams.set("id", id);
    else u.searchParams.delete("id");
    window.history.replaceState(null, "", u);
  };
  const [template, setTemplate] = useState<WorkflowTemplate | null>(null);
  const open = (id: string | "new", from: WorkflowTemplate | null = null) => {
    setTemplate(from);
    setOpenId(id);
    setOpenKey((k) => k + 1);
    syncUrl(id === "new" ? null : id);
  };
  const [error, setError] = useState<string | null>(null);

  const errorText = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError) {
        if (err.code === "workflow.invalid") {
          const issues = (err.body.issues as Array<{ path: string; message: string }> | undefined)?.map((i) => `${i.path}: ${i.message}`).join("; ") ?? "";
          return t("workflows.errors.workflow.invalid", { issues });
        }
        if (err.code === "plan.feature_required") return t("errors.plan.feature_required" as never, { feature: t(`features.${String(err.body.feature)}` as never) });
        if (err.code in messages.errors) return t(`errors.${err.code}` as never, err.body as Record<string, string>);
        const wk = `workflows.errors.${err.code}`;
        const w = t(wk as never);
        if (w !== `app.${wk}`) return w;
        const ik = `integrations.errors.${err.code}`;
        const i = t(ik as never);
        if (i !== `app.${ik}`) return i;
      }
      return t("integrations.errors.generic");
    },
    [t, messages],
  );

  const load = useCallback(async () => {
    setError(null);
    try {
      const [cs, cn, wf] = await Promise.all([api.get<ConnectorInfo[]>("/integrations"), api.get<ConnectionInfo[]>("/connections"), api.get<WorkflowSummary[]>("/workflows")]);
      setConnectors(cs);
      setConnections(cn.filter((c) => c.status === "ACTIVE"));
      setList(wf);
    } catch (err) {
      setError(errorText(err));
    }
  }, [api, errorText]);

  useEffect(() => {
    // Initial load; setState happens asynchronously after the requests resolve.
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  if (openId) {
    return (
      <Builder
        key={openKey}
        id={openId === "new" ? null : openId}
        template={template}
        billingHref={billingHref}
        api={api}
        t={t}
        connectors={connectors}
        connections={connections}
        dateLocale={dateLocale}
        integrationsHref={integrationsHref}
        errorText={errorText}
        onOpen={(id) => open(id)}
        onBack={() => {
          setOpenId(null);
          syncUrl(null);
          void load();
        }}
        onCreated={(id) => {
          setOpenId(id);
          syncUrl(id);
        }}
      />
    );
  }

  const nameOf = (id: string) => (id === "manual" ? t("workflows.builder.manual") : coreName(t, id, null, connectors.find((c) => c.id === id)?.name ?? id));
  return (
    <div>
      <div className="mb-6 flex justify-end">
        <button type="button" className={buttonClass("primary")} onClick={() => open("new")}>
          <Plus className="size-4" aria-hidden />
          {t("workflows.new")}
        </button>
      </div>
      {error && <p role="alert" className="mb-4 text-sm text-warn-700">{error}</p>}
      {!list && error ? (
        <button type="button" className={buttonClass("secondary")} onClick={() => void load()}>
          <RefreshCw className="size-4" aria-hidden />
          {t("dashboard.retry")}
        </button>
      ) : !list ? (
        <Loader2 className="size-4 animate-spin text-ink-400" aria-label="…" />
      ) : list.length === 0 ? (
        <Card>
          <p className="text-sm text-ink-500">{t("workflows.empty")}</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {list.map((w) => (
            <button key={w.id} type="button" onClick={() => open(w.id)} className="block w-full text-left">
              <Card className="!p-5 transition-colors hover:border-ink-200">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-ink-950">{w.name}</h3>
                      <Badge tone={STATUS_TONE[w.status]}>{t(`workflows.status.${w.status}`)}</Badge>
                      {w.triggerError && <Badge tone="warn">{t("workflows.list.problem")}</Badge>}
                    </div>
                    <p className="mt-1 text-xs text-ink-500">
                      {nameOf(w.trigger.connector)} → {t("workflows.list.steps", { count: w.steps })}
                    </p>
                  </div>
                  <span className="text-sm font-medium text-ink-700">{t("workflows.list.open")}</span>
                </div>
              </Card>
            </button>
          ))}
        </div>
      )}
      {list && (
        <section className="mt-10" aria-labelledby="templates-title">
          <h2 id="templates-title" className="text-base font-semibold text-ink-950">{t("templates.title")}</h2>
          <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {WORKFLOW_TEMPLATES.map((x) => (
              <li key={x.id}>
                <button type="button" data-testid={`template-${x.id}`} onClick={() => open("new", x)} className="flex h-full w-full flex-col items-start rounded-2xl border border-ink-100 bg-white p-5 text-left transition-colors hover:border-ink-300">
                  <span className="block text-sm font-semibold text-ink-950">{t(`templates.items.${x.id}.name`)}</span>
                  <span className="mt-1.5 block text-sm leading-relaxed text-ink-500">{t(`templates.items.${x.id}.description`)}</span>
                  {x.plan && <span className="mt-3 block"><Badge tone="brand">{t("templates.needs", { plan: x.plan })}</Badge></span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// ── Builder ──────────────────────────────────────────────────────────────────

const emptyDefinition = (): Definition => ({ trigger: { ...MANUAL, connectionId: null, config: {} }, steps: [] });

function Builder({
  id: initialId,
  template,
  billingHref,
  api,
  t,
  connectors,
  connections,
  dateLocale,
  integrationsHref,
  errorText,
  onBack,
  onOpen,
  onCreated,
}: {
  id: string | null;
  template: WorkflowTemplate | null;
  billingHref: string;
  api: ReturnType<typeof createApi>;
  t: T;
  connectors: ConnectorInfo[];
  connections: ConnectionInfo[];
  dateLocale: string;
  integrationsHref: string;
  errorText: (err: unknown) => string;
  onBack: () => void;
  onOpen: (id: string) => void;
  onCreated: (id: string) => void;
}) {
  const [id, setId] = useState(initialId);
  const [name, setName] = useState(template ? t(`templates.items.${template.id}.name`) : "");
  const [status, setStatus] = useState<Workflow["status"]>("DRAFT");
  const [def, setDef] = useState<Definition>(() => {
    if (!template) return emptyDefinition();
    const connection = (provider: string) => {
      const own = connections.filter((c) => c.provider === provider);
      return own.length === 1 ? own[0]!.id : null;
    };
    const d = structuredClone(template.definition);
    return { trigger: { ...d.trigger, connectionId: connection(d.trigger.connector) }, steps: d.steps.map((s) => ({ ...s, connectionId: connection(s.connector) })) };
  });
  /** What the server has; anything else is an unsaved change. */
  const [saved, setSaved] = useState("");
  const [runs, setRuns] = useState<Execution[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "go" | "warn"; text: string; plan?: boolean } | null>(null);
  const [stepTests, setStepTests] = useState<Record<number, { ok: boolean; output?: unknown; error?: { code: string; message: string } }>>({});
  const [loading, setLoading] = useState(!!id);
  const [triggerState, setTriggerState] = useState<{ error: string | null; next: string | null }>({ error: null, next: null });

  /** Status, next planned run and the last problem of the trigger. */
  const refreshTrigger = useCallback(async (workflowId: string) => {
    const w = await api.get<Workflow>(`/workflows/${workflowId}`);
    setStatus(w.status);
    setTriggerState({ error: w.triggerError ?? null, next: w.nextRunAt ?? null });
  }, [api]);

  const loadRuns = useCallback(async () => {
    if (id) setRuns(await api.get<Execution[]>(`/workflows/${id}/executions`));
  }, [api, id]);

  // Load once for an existing workflow (a newly created one already has its state in memory).
  useEffect(() => {
    if (!initialId) return;
    void (async () => {
      try {
        const w = await api.get<Workflow>(`/workflows/${initialId}`);
        setName(w.name);
        setStatus(w.status);
        setDef(w.definition);
        setTriggerState({ error: w.triggerError ?? null, next: w.nextRunAt ?? null });
        setSaved(JSON.stringify([w.name, w.definition]));
        setRuns(await api.get<Execution[]>(`/workflows/${initialId}/executions`));
      } catch (err) {
        setMessage({ tone: "warn", text: errorText(err) });
      } finally {
        setLoading(false);
      }
    })();
  }, [api, initialId, errorText]);

  const withBusy = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setMessage({ tone: "warn", text: errorText(err), plan: err instanceof ApiError && err.code.startsWith("plan.") });
    } finally {
      setBusy(null);
    }
  };

  const persist = async () => {
    if (id && JSON.stringify([name, def]) === saved) return;
      const body = { name: name.trim() || t("workflows.untitled"), definition: def };
      if (id) {
        const w = await api.send<Workflow>("PATCH", `/workflows/${id}`, body);
        if (w.status === "ACTIVE") await refreshTrigger(id);
        else setStatus(w.status);
      } else {
        const w = await api.send<Workflow>("POST", "/workflows", body);
        setId(w.id);
        setStatus(w.status);
        onCreated(w.id);
      }
      setSaved(JSON.stringify([name, def]));
  };
  const save = () =>
    withBusy("save", async () => {
      await persist();
      setMessage({ tone: "go", text: t("workflows.builder.saved") });
    });

  const triggerConnector = connectors.find((c) => c.id === def.trigger.connector);
  const trigger = triggerConnector?.triggers.find((tr) => tr.key === def.trigger.trigger);
  const appsWithTriggers = connectors.filter((c) => c.triggers.length > 0);

  if (loading) return <Loader2 className="size-4 animate-spin text-ink-400" aria-label="…" />;

  const reasonText = (code: string) => {
    const key = `integrations.errors.${code}`;
    const text = t(key as never);
    return text === `app.${key}` ? code : text;
  };
  /** Data a step can use: the trigger and the steps above it, from tests, real runs or the sample. */
  const latest = runs.find((r) => r.source !== "test") ?? runs[0];
  const sourcesFor = (index: number): DataSource[] => [
    { label: t("workflows.builder.trigger"), paths: dataPaths("trigger", latest?.triggerData ?? trigger?.sample ?? {}) },
    ...def.steps.slice(0, index).map((s, j) => {
      const output = stepTests[j]?.ok ? stepTests[j]!.output : runs.flatMap((r) => r.steps).find((r) => r.stepId === s.id && r.status === "succeeded")?.output;
      return { label: s.id, paths: output === undefined ? [] : dataPaths(`steps.${s.id}`, output) };
    }),
  ].filter((s) => s.paths.length > 0);

  /** Pre-selects the connection when the app has exactly one. */
  const onlyConnection = (provider: string) => {
    const list = connections.filter((c) => c.provider === provider);
    return list.length === 1 ? list[0]!.id : null;
  };
  const setTrigger = (patch: Partial<Definition["trigger"]>) => setDef((d) => ({ ...d, trigger: { ...d.trigger, ...patch } }));
  const setStep = (i: number, patch: Partial<Step>, kindChanged = false) =>
    setDef((d) => {
      const steps = d.steps.map((s, j) => (j === i ? { ...s, ...patch } : s));
      return { ...d, steps: kindChanged ? withValidBranches(steps) : steps };
    });

  /** Only Condition steps above can decide whether a step runs; anything else is dropped. */
  const withValidBranches = (steps: Step[]) => steps.map((s, i) => (s.runIf && !steps.slice(0, i).some((c) => c.id === s.runIf!.step && c.connector === "logic" && c.action === "condition") ? { ...s, runIf: null } : s));
  const conditionsBefore = (i: number) => def.steps.slice(0, i).filter((s) => s.connector === "logic" && s.action === "condition");
  const editSteps = (fn: (steps: Step[]) => Step[]) => {
    setStepTests({});
    setDef((d) => ({ ...d, steps: withValidBranches(fn(d.steps)) }));
  };
  const move = (from: number, to: number) => editSteps((steps) => { const next = [...steps]; next.splice(to, 0, ...next.splice(from, 1)); return next; });
  const removeStep = (i: number) => editSteps((steps) => steps.filter((_, j) => j !== i));
  const renameStep = (i: number, id: string) => setDef((d) => ({ ...d, steps: d.steps.map((s, j) => (j === i ? { ...s, id } : s.runIf?.step === d.steps[i]!.id ? { ...s, runIf: { ...s.runIf, step: id } } : s)) }));

  return (
    <div>
      <button type="button" onClick={onBack} className={`${buttonClass("ghost")} -ml-3 mb-4`}>
        <ArrowLeft className="size-4" aria-hidden />
        {t("workflows.builder.back")}
      </button>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <label className="block min-w-64 flex-1">
          <span className="text-sm font-medium text-ink-900">{t("workflows.name")}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("workflows.untitled")} maxLength={200} className="mt-1.5 block h-10 w-full max-w-md rounded-lg border border-ink-200 bg-white px-3 text-sm outline-none focus:border-ink-400" />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          {id && <Badge tone={STATUS_TONE[status]}>{t(`workflows.status.${status}`)}</Badge>}
          <button type="button" disabled={!!busy} className={buttonClass("secondary")} onClick={save}>
            {busy === "save" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
            {t("workflows.builder.save")}
          </button>
          {id && (
            <>
              <button type="button" disabled={!!busy} className={buttonClass("secondary")} onClick={() => withBusy("run", async () => {
                await persist(); // test what is on the screen
                await api.send("POST", `/workflows/${id}/run`, { wait: true });
                await loadRuns();
              })}>
                {busy === "run" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FlaskConical className="size-4" aria-hidden />}
                {t("workflows.builder.run")}
              </button>
              {status === "ACTIVE" ? (
                <button type="button" disabled={!!busy} className={buttonClass("secondary")} onClick={() => withBusy("pause", async () => { await api.send("POST", `/workflows/${id}/pause`); await refreshTrigger(id); })}>
                  <Pause className="size-4" aria-hidden />
                  {t("workflows.builder.pause")}
                </button>
              ) : (
                <button type="button" disabled={!!busy} className={buttonClass("primary")} onClick={() => withBusy("activate", async () => {
                  await persist();
                  await api.send("POST", `/workflows/${id}/activate`);
                  await refreshTrigger(id);
                })}>
                  {busy === "activate" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Play className="size-4" aria-hidden />}
                  {t("workflows.builder.activate")}
                </button>
              )}
              <button type="button" disabled={!!busy} className={buttonClass("ghost")} aria-label={t("workflows.builder.duplicate")} title={t("workflows.builder.duplicate")} onClick={() => withBusy("duplicate", async () => {
                const copy = await api.send<Workflow>("POST", "/workflows", { name: t("workflows.copyName", { name: name.trim() || t("workflows.untitled") }).slice(0, 200), definition: def });
                onOpen(copy.id);
              })}>
                <CopyPlus className="size-4" aria-hidden />
              </button>
              <button type="button" disabled={!!busy} className={buttonClass("ghost")} aria-label={t("workflows.builder.delete")} onClick={() => window.confirm(t("workflows.builder.confirmDelete")) && withBusy("delete", async () => {
                await api.send("DELETE", `/workflows/${id}`);
                onBack();
              })}>
                <Trash2 className="size-4" aria-hidden />
              </button>
            </>
          )}
        </div>
      </div>

      {message && (
        <p role={message.tone === "go" ? "status" : "alert"} className={`mt-4 flex items-start gap-2 text-sm ${message.tone === "go" ? "text-go-700" : "text-warn-700"}`}>
          {message.tone === "go" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />}
          <span>
            {message.text} {message.plan && <a href={billingHref} className="font-medium underline underline-offset-2">{t("workflows.builder.viewPlans")}</a>}
          </span>
        </p>
      )}

      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="space-y-4">
          {/* Trigger */}
          <Card testId="trigger-card">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-400">{t("workflows.builder.when")}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Select label={t("workflows.builder.app")} value={def.trigger.connector} onChange={(v) => setTrigger(v === "manual" ? { ...MANUAL, connectionId: null, config: {} } : { connector: v, trigger: connectors.find((c) => c.id === v)!.triggers[0]!.key, connectionId: onlyConnection(v), config: {} })} options={[{ value: "manual", label: t("workflows.builder.manual") }, ...appsWithTriggers.map((c) => ({ value: c.id, label: coreName(t, c.id, null, c.name) }))]} />
              {triggerConnector && (
                <Select label={t("workflows.builder.event")} value={def.trigger.trigger} onChange={(v) => setTrigger({ trigger: v, config: {} })} options={triggerConnector.triggers.map((tr) => ({ value: tr.key, label: coreName(t, triggerConnector.id, tr.key, tr.name) }))} />
              )}
            </div>
            {trigger && (
              <>
                {trigger.mode !== "schedule" && <p className="mt-3 flex items-center gap-1.5 text-xs text-ink-500">
                  {trigger.mode === "webhook" ? <Webhook className="size-3.5" aria-hidden /> : <Clock className="size-3.5" aria-hidden />}
                  {def.trigger.connector === "webhook" ? t("workflows.builder.ownWebhookNote") : trigger.description} {def.trigger.connector === "webhook" ? "" : trigger.mode === "webhook" ? t("workflows.builder.webhookNote") : t("workflows.builder.pollingNote", { minutes: trigger.pollIntervalMinutes ?? 5 })}
                </p>}
                {def.trigger.connector === "webhook" ? (
                  <HookUrl t={t} api={api} workflowId={id ?? undefined} status={status} />
                ) : triggerConnector?.auth.type === "none" ? null : (
                  <ConnectionSelect t={t} provider={def.trigger.connector} connections={connections} value={def.trigger.connectionId ?? ""} onChange={(v) => setTrigger({ connectionId: v || null })} integrationsHref={integrationsHref} />
                )}
                <SchemaFields t={t} connector={def.trigger.connector} schema={trigger.configSchema} value={def.trigger.config} onChange={(config) => setTrigger({ config })} />
                {status === "ACTIVE" && triggerState.next && <p className="mt-3 text-xs text-ink-500">{t("workflows.builder.nextRun", { date: formatDate(triggerState.next, dateLocale, "dateTime") })}</p>}
                {status === "ACTIVE" && triggerState.error && <p role="alert" className="mt-3 rounded-lg bg-warn-50 p-3 text-xs text-warn-700">{t("workflows.builder.triggerProblem", { reason: reasonText(triggerState.error) })}</p>}
              </>
            )}
          </Card>

          {/* Steps */}
          {def.steps.map((step, i) => {
            const connector = connectors.find((c) => c.id === step.connector);
            const action = connector?.actions.find((a) => a.key === step.action);
            const test = stepTests[i];
            return (
              <Card key={i} testId={`step-card-${i}`}>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-400">
                    {i + 1}. {t("workflows.builder.steps")}
                  </p>
                  <span className="flex items-center gap-1">
                    {([[-1, "moveUp", ArrowUp], [1, "moveDown", ArrowDown]] as const).map(([by, label, Icon]) => (
                      <button key={label} type="button" aria-label={t(`workflows.builder.${label}`)} disabled={!def.steps[i + by]} className="inline-flex size-8 items-center justify-center rounded-md text-ink-500 hover:bg-ink-50 hover:text-ink-950 disabled:opacity-30" onClick={() => move(i, i + by)}>
                        <Icon className="size-4" aria-hidden />
                      </button>
                    ))}
                    <button type="button" className="h-8 px-2 text-xs font-medium text-ink-500 hover:text-warn-700" onClick={() => removeStep(i)}>
                      {t("workflows.builder.removeStep")}
                    </button>
                  </span>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <TextField label={t("workflows.builder.stepId")} value={step.id} onChange={(v) => renameStep(i, v.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 40))} mono />
                  <Select label={t("workflows.builder.app")} value={step.connector} onChange={(v) => setStep(i, { connector: v, action: connectors.find((c) => c.id === v)!.actions[0]!.key, connectionId: onlyConnection(v), input: {} }, true)} options={connectors.filter((c) => c.actions.length).map((c) => ({ value: c.id, label: coreName(t, c.id, null, c.name) }))} />
                  {connector && <Select label={t("workflows.builder.action")} value={step.action} onChange={(v) => setStep(i, { action: v, input: {} }, true)} options={connector.actions.map((a) => ({ value: a.key, label: coreName(t, connector.id, a.key, a.name) }))} />}
                </div>
                {action && !CORE.has(step.connector) && <p className="mt-2 text-xs text-ink-500">{action.description}</p>}
                {connector && !connector.configured && <p className="mt-2 text-xs text-warn-700">{t("integrations.card.notConfigured")}</p>}
                {conditionsBefore(i).length > 0 && (
                  <div className="mt-3 max-w-sm">
                    <Select
                      label={t("workflows.builder.runIf")}
                      value={step.runIf ? `${step.runIf.step}:${step.runIf.is}` : ""}
                      onChange={(v) => setStep(i, { runIf: v ? { step: v.split(":")[0]!, is: v.endsWith(":true") } : null })}
                      options={[{ value: "", label: t("workflows.builder.runAlways") }, ...conditionsBefore(i).flatMap((s) => [{ value: `${s.id}:true`, label: t("workflows.builder.runIfTrue", { step: s.id }) }, { value: `${s.id}:false`, label: t("workflows.builder.runIfFalse", { step: s.id }) }])]}
                    />
                  </div>
                )}
                {connector && connector.auth.type !== "none" && <ConnectionSelect t={t} provider={step.connector} connections={connections} value={step.connectionId ?? ""} onChange={(v) => setStep(i, { connectionId: v || null })} integrationsHref={integrationsHref} />}
                {action && <SchemaFields key={`${step.connector}.${step.action}`} t={t} connector={step.connector} schema={action.inputSchema} value={step.input} onChange={(input) => setStep(i, { input })} sources={sourcesFor(i)} />}
                <div className="mt-4 flex items-center gap-3">
                  <button type="button" disabled={busy === `step-${i}`} className={buttonClass("secondary")} onClick={() => withBusy(`step-${i}`, async () => {
                    // Earlier steps' test outputs and the trigger's sample data fill {{…}} templates, as in a real run.
                    const steps = Object.fromEntries(def.steps.slice(0, i).map((s, j) => [s.id, stepTests[j]?.ok ? stepTests[j]!.output : undefined]));
                    const r = await api.send<{ ok: boolean; output?: unknown; error?: { code: string; message: string } }>("POST", "/workflows/test-step", { connector: step.connector, action: step.action, connectionId: step.connectionId, input: step.input, triggerData: trigger?.sample ?? {}, steps });
                    setStepTests((s) => ({ ...s, [i]: r }));
                  })}>
                    {busy === `step-${i}` ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FlaskConical className="size-4" aria-hidden />}
                    {t("workflows.builder.testStep")}
                  </button>
                  {test && <Badge tone={test.ok ? "go" : "warn"}>{test.ok ? t("workflows.runs.status.SUCCEEDED") : t("workflows.runs.status.FAILED")}</Badge>}
                </div>
                {test && <pre className="mt-3 max-h-56 overflow-auto rounded-lg bg-ink-50 p-3 text-xs text-ink-800">{JSON.stringify(test.ok ? test.output : test.error, null, 2)}</pre>}
              </Card>
            );
          })}

          <button
            type="button"
            className={buttonClass("secondary")}
            onClick={() => {
              const first = connectors.find((c) => c.actions.length > 0);
              if (!first) return;
              let n = def.steps.length + 1;
              while (def.steps.some((s) => s.id === `step_${n}`)) n++;
              setDef((d) => ({ ...d, steps: [...d.steps, { id: `step_${n}`, connector: first.id, action: first.actions[0]!.key, connectionId: onlyConnection(first.id), input: {} }] }));
            }}
          >
            <Plus className="size-4" aria-hidden />
            {t("workflows.builder.addStep")}
          </button>
          <p className="text-xs text-ink-500">{t("workflows.builder.templatesHint")}</p>
        </div>

        {/* Runs */}
        <div>
          <Card className="!p-5" testId="runs-card">
            <h2 className="text-sm font-semibold text-ink-950">{t("workflows.runs.title")}</h2>
            {runs.length === 0 ? (
              <p className="mt-3 text-sm text-ink-500">{t("workflows.runs.empty")}</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {runs.map((r) => (
                  <li key={r.id}>
                    <details className="group rounded-lg border border-ink-100 p-3">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm">
                        <span className="flex items-center gap-2">
                          <Badge tone={RUN_TONE[r.status]}>{t(`workflows.runs.status.${r.status}`)}</Badge>
                          <span className="text-xs text-ink-500">{t(`workflows.runs.source.${r.source}`)}</span>
                        </span>
                        <span className="flex items-center gap-1 text-xs text-ink-400">
                          {formatDate(r.createdAt, dateLocale, "dateTimeSeconds")}
                          <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden />
                        </span>
                      </summary>
                      <div className="mt-3 space-y-2 text-xs">
                        <p className="font-medium text-ink-700">{t("workflows.runs.input")}</p>
                        <pre className="max-h-40 overflow-auto rounded bg-ink-50 p-2 text-ink-800">{JSON.stringify(r.triggerData, null, 2)}</pre>
                        {r.steps.map((s) => (
                          <div key={s.stepId}>
                            <p className="flex items-center justify-between font-medium text-ink-700">
                              <span>{s.stepId}</span>
                              <span className="text-ink-400">{s.status === "skipped" ? t("workflows.runs.skipped") : t("workflows.runs.duration", { ms: s.durationMs })}</span>
                            </p>
                            {s.status !== "skipped" && <pre className={`mt-1 max-h-40 overflow-auto rounded p-2 ${s.status === "failed" ? "bg-warn-50 text-warn-700" : "bg-ink-50 text-ink-800"}`}>{JSON.stringify(s.status === "failed" ? s.error : s.output, null, 2)}</pre>}
                          </div>
                        ))}
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

// ── Form helpers ─────────────────────────────────────────────────────────────

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string }> }) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-ink-700">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-ink-200 bg-white px-2.5 text-sm outline-none focus:border-ink-400">
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

interface DataSource {
  label: string;
  paths: DataPath[];
}
interface Insert {
  label: string;
  sources: DataSource[];
}

function TextField({ label, value, onChange, mono, multiline, hint, insert }: { label: string; value: string; onChange: (v: string) => void; mono?: boolean; multiline?: boolean; hint?: string; insert?: Insert }) {
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const remember = () => { caret.current = field.current?.selectionStart ?? null; };
  const cls = `mt-1 w-full rounded-lg border border-ink-200 bg-white px-2.5 text-sm outline-none focus:border-ink-400 ${mono ? "font-mono" : ""}`;
  return (
    <div>
    <label className="block">
      <span className="text-xs font-medium text-ink-700">{label}</span>
      {multiline ? <textarea ref={field} onBlur={remember} rows={3} value={value} onChange={(e) => onChange(e.target.value)} className={`${cls} py-2`} spellCheck={false} /> : <input ref={field} onBlur={remember} value={value} onChange={(e) => onChange(e.target.value)} className={`${cls} h-9`} />}
      {hint && <span className="mt-0.5 block text-[11px] text-ink-400">{hint}</span>}
    </label>
    {insert && insert.sources.length > 0 && (
      <select
        aria-label={`${insert.label}: ${label}`}
        value=""
        onChange={(e) => {
          const at = Math.min(caret.current ?? value.length, value.length);
          const text = `{{${e.target.value}}}`;
          caret.current = at + text.length;
          onChange(value.slice(0, at) + text + value.slice(at));
        }}
        className="mt-1 h-7 max-w-full rounded-md border-0 bg-transparent px-0 text-xs font-medium text-brand-600 outline-none focus:ring-2 focus:ring-brand-100"
      >
        <option value="">{insert.label}</option>
        {insert.sources.map((s) => (
          <optgroup key={s.label} label={s.label}>
            {s.paths.map((p) => <option key={p.path} value={p.path}>{p.path.replace(/^(trigger|steps\.[^.]+)\.?/, "") || p.path}{p.preview && ` — ${p.preview}`}</option>)}
          </optgroup>
        ))}
      </select>
    )}
    </div>
  );
}

function ConnectionSelect({ t, provider, connections, value, onChange, integrationsHref }: { t: T; provider: string; connections: ConnectionInfo[]; value: string; onChange: (v: string) => void; integrationsHref: string }) {
  const options = connections.filter((c) => c.provider === provider);
  if (options.length === 0) {
    return (
      <p className="mt-3 text-xs text-warn-700">
        <a href={integrationsHref} className="underline underline-offset-2">{t("workflows.builder.noConnection")}</a>
      </p>
    );
  }
  return (
    <div className="mt-3 max-w-sm">
      <Select label={t("workflows.builder.connection")} value={value} onChange={onChange} options={[{ value: "", label: t("workflows.builder.selectConnection") }, ...options.map((c) => ({ value: c.id, label: c.displayName }))]} />
    </div>
  );
}

const typeOf = (s: JsonSchema): string => {
  if (s.enum) return "enum";
  const ty = Array.isArray(s.type) ? s.type.find((x) => x !== "null") : s.type;
  if (ty) return ty;
  if (s.anyOf) {
    const kinds = s.anyOf.map(typeOf);
    return kinds.every((k) => ["string", "number", "integer"].includes(k)) ? "string" : "json";
  }
  return "json";
};

/**
 * Renders inputs from a JSON Schema (generated by the API from the connector's validation schema).
 * Scalars are text inputs (templates like {{trigger.x}} are allowed everywhere); objects and
 * arrays are JSON text areas.
 */
function SchemaFields({ t, connector, schema, value, onChange, sources }: { t: T; connector: string; schema: JsonSchema; value: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void; sources?: DataSource[] }) {
  const insert = sources && { label: t("workflows.builder.insertData"), sources };
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const core = CORE.has(connector);
  // Schedule: show only the fields that matter for the chosen frequency.
  const frequency = String(value.frequency ?? "daily");
  const hidden = connector !== "schedule" ? [] : frequency === "interval" ? ["time", "weekday", "day_of_month", "timezone"] : ["every_minutes", ...(frequency === "weekly" ? [] : ["weekday"]), ...(frequency === "monthly" ? [] : ["day_of_month"])];
  const props = Object.entries(schema.properties ?? {}).filter(([k]) => !hidden.includes(k));
  const optionName = (v: unknown) => (core ? t(`workflows.options.${String(v)}` as never) : String(v));
  if (!props.length) return null;
  const set = (k: string, v: unknown) => {
    const next = { ...value };
    if (v === "" || v === undefined) delete next[k];
    else next[k] = v;
    onChange(next);
  };
  return (
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      {props.map(([key, s]) => {
        const kind = typeOf(s);
        const label = `${core ? t(`workflows.fields.${key}` as never) : key}${schema.required?.includes(key) && s.default === undefined ? ` (${t("workflows.builder.required")})` : ""}`;
        const current = value[key];
        if (kind === "enum") {
          return <Select key={key} label={label} value={String(current ?? s.default ?? "")} onChange={(v) => set(key, v)} options={[...(s.default === undefined ? [{ value: "", label: "—" }] : []), ...(s.enum ?? []).map((e) => ({ value: String(e), label: optionName(e) }))]} />;
        }
        if (kind === "boolean") {
          return <Select key={key} label={label} value={current === undefined ? "" : String(current)} onChange={(v) => set(key, v === "" ? undefined : v === "true")} options={[{ value: "", label: "—" }, { value: "true", label: "true" }, { value: "false", label: "false" }]} />;
        }
        if (core && (key === "fields" || key === "categories")) {
          const list = Array.isArray(current) ? current.join(", ") : String(current ?? "");
          return <TextField key={key} label={label} value={list} hint={s.description} insert={insert} onChange={(v) => set(key, v)} />;
        }
        if (kind === "object" || kind === "array" || kind === "json") {
          const text = drafts[key] ?? (current === undefined ? "" : JSON.stringify(current, null, 2));
          return (
            <div key={key} className="sm:col-span-2">
              <TextField
                label={label}
                value={text}
                mono
                multiline
                hint={t("workflows.builder.json")}
                insert={insert}
                onChange={(v) => {
                  setDrafts((d) => ({ ...d, [key]: v }));
                  if (!v.trim()) return set(key, undefined);
                  try {
                    set(key, JSON.parse(v));
                  } catch {
                    // keep the draft until it is valid JSON
                  }
                }}
              />
            </div>
          );
        }
        return (
          <TextField
            key={key}
            label={label}
            value={current === undefined ? (core && s.default !== undefined ? String(s.default) : "") : String(current)}
            hint={s.description}
            insert={insert}
            multiline={key === "text" || key === "html" || key === "instructions" || (connector === "data_store" && key === "value")}
            onChange={(v) => set(key, (kind === "number" || kind === "integer") && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v)}
          />
        );
      })}
    </div>
  );
}

/** Inbound Webhook trigger: shows the workflow's secret URL (after activation) with copy and rotate. */
function HookUrl({ t, api, workflowId, status }: { t: T; api: ReturnType<typeof createApi>; workflowId?: string; status?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    if (!workflowId) return;
    api
      .get<{ url: string | null }>(`/workflows/${workflowId}/webhook`)
      .then((r) => active && setUrl(r.url))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [api, workflowId, status]);

  if (!workflowId || !url) return <p className="mt-3 rounded-lg bg-ink-50 p-3 text-xs text-ink-600">{t("workflows.builder.hookPending")}</p>;
  return (
    <div className="mt-3">
      <label className="block text-xs font-medium text-ink-700" htmlFor="hook-url">{t("workflows.builder.hookUrl")}</label>
      <div className="mt-1 flex gap-2">
        <input id="hook-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="h-9 min-w-0 flex-1 rounded-lg border border-ink-200 bg-ink-50 px-3 font-mono text-xs text-ink-900" />
        <button
          type="button"
          className={buttonClass("secondary")}
          onClick={async () => {
            await navigator.clipboard?.writeText(url).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          <Copy className="size-4" aria-hidden />
          {copied ? t("workflows.builder.hookCopied") : t("workflows.builder.hookCopy")}
        </button>
        <button
          type="button"
          disabled={busy}
          className={buttonClass("ghost")}
          onClick={async () => {
            if (!window.confirm(t("workflows.builder.hookRotateConfirm"))) return;
            setBusy(true);
            try {
              setUrl((await api.send<{ url: string }>("POST", `/workflows/${workflowId}/webhook/rotate`)).url);
            } finally {
              setBusy(false);
            }
          }}
        >
          <RefreshCw className="size-4" aria-hidden />
          {t("workflows.builder.hookRotate")}
        </button>
      </div>
      <p className="mt-1.5 text-xs text-ink-500">{t("workflows.builder.hookHelp")}</p>
    </div>
  );
}
