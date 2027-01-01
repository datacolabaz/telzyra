"use client";

import { formatDate } from "@/i18n/format";
import { useEffect, useState, type FormEvent } from "react";
import { googleButtonClass, GoogleMark } from "@/components/auth/GoogleButton";
import { Badge, buttonClass, Card } from "@/components/ui/primitives";
import { inputClass, Labeled, Loading, Note, useApp, useLoad, type AppProps } from "./shared";

interface Account {
  name: string;
  email: string;
  emailVerified: boolean;
  locale: string;
  emailNotifications: boolean;
  hasPassword: boolean;
  /** Address of the connected Google account, or null. */
  googleEmail: string | null;
  emailEnabled: boolean;
}
type Role = "OWNER" | "ADMIN" | "MEMBER";
interface Workspace {
  id: string;
  name: string;
  role: Role;
  memberLimit: number;
  members: Array<{ id: string; name: string; email: string; role: Role; you: boolean }>;
  invitations: Array<{ id: string; email: string; role: Role }>;
  workspaces: Array<{ id: string; name: string; current: boolean }>;
}
interface SessionRow {
  id: string;
  ip: string | null;
  userAgent: string | null;
  lastSeenAt: string;
  current: boolean;
}

interface Props extends AppProps {
  languages: Array<{ code: string; nativeName: string }>;
  loginHref: string;
  pageLocale: string;
}

const values = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
};

/** "Chrome · Windows" from a user agent string; empty when it is not recognised. */
function device(ua: string | null) {
  const browser = /Edg\//.test(ua ?? "") ? "Edge" : /OPR\//.test(ua ?? "") ? "Opera" : /Firefox\//.test(ua ?? "") ? "Firefox" : /Chrome\//.test(ua ?? "") ? "Chrome" : /Safari\//.test(ua ?? "") ? "Safari" : "";
  const os = /Android/.test(ua ?? "") ? "Android" : /iPhone|iPad/.test(ua ?? "") ? "iOS" : /Windows/.test(ua ?? "") ? "Windows" : /Mac OS/.test(ua ?? "") ? "macOS" : /Linux/.test(ua ?? "") ? "Linux" : "";
  return [browser, os].filter(Boolean).join(" · ");
}

export function SettingsView(props: Props) {
  const { api, errorText } = useApp(props);
  const [load] = useState(() => () => Promise.all([api.get<Account>("/account"), api.get<Workspace>("/workspace"), api.get<SessionRow[]>("/account/sessions"), api.get<{ google: boolean }>("/auth/providers")]));
  const { data, error, reload } = useLoad(load);
  if (!data) return error ? <Note note={{ ok: false, text: errorText(error) }} /> : <Loading />;
  const [account, workspace, sessions, providers] = data;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <div className="space-y-6">
        <Profile {...props} account={account} reload={reload} />
        {account.emailEnabled && account.hasPassword && <EmailAddress {...props} account={account} />}
        <Password {...props} account={account} reload={reload} />
        {(providers.google || account.googleEmail) && <Google {...props} account={account} reload={reload} />}
        <Sessions {...props} sessions={sessions} reload={reload} />
      </div>
      <div className="space-y-6">
        <WorkspaceCard key={workspace.id} {...props} workspace={workspace} />
        <Team {...props} workspace={workspace} reload={reload} />
        <Danger {...props} account={account} />
      </div>
    </div>
  );
}

function Title({ children }: { children: string }) {
  return <h2 className="text-base font-semibold text-ink-950">{children}</h2>;
}

function Profile({ account, reload, languages, ...app }: Props & { account: Account; reload: () => void }) {
  const { t, api, busy, note, run } = useApp(app);
  return (
    <Card testId="profile-card">
      <Title>{t("settings.profile")}</Title>
      <form
        className="mt-4 space-y-4"
        onSubmit={(e) => {
          const v = values(e);
          void run("save", async () => {
            await api.send("PATCH", "/account", { name: v.name, locale: v.locale, emailNotifications: v.emailNotifications === "on" });
            reload();
            return t("common.saved");
          });
        }}
      >
        <Labeled label={t("settings.name")}>
          <input name="name" defaultValue={account.name} autoComplete="name" maxLength={120} className={inputClass} />
        </Labeled>
        <div>
          <p className="text-sm font-medium text-ink-900">{t("settings.email")}</p>
          <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-ink-700">
            <span className="min-w-0 [overflow-wrap:anywhere]">{account.email}</span>
            <Badge tone={account.emailVerified ? "go" : "warn"}>{account.emailVerified ? t("settings.verified") : t("settings.notVerified")}</Badge>
          </p>
        </div>
        <Labeled label={t("settings.language")}>
          <select name="locale" defaultValue={account.locale} className={inputClass}>
            {languages.map((l) => (
              <option key={l.code} value={l.code}>{l.nativeName}</option>
            ))}
          </select>
        </Labeled>
        <label className="flex items-start gap-3 text-sm text-ink-700">
          <input type="checkbox" name="emailNotifications" defaultChecked={account.emailNotifications} className="mt-0.5 size-4 shrink-0 accent-ink-950" />
          {t("settings.emailNotifications")}
        </label>
        <button className={buttonClass()} disabled={!!busy}>{t("common.save")}</button>
        <Note note={note} />
      </form>
    </Card>
  );
}

/** The new address is used only after its confirmation link was opened. */
function EmailAddress({ account, ...app }: Props & { account: Account }) {
  const { t, api, busy, note, run } = useApp(app);
  return (
    <Card testId="email-card">
      <Title>{t("settings.changeEmail")}</Title>
      <form
        className="mt-4 space-y-4"
        onSubmit={(e) => {
          const form = e.currentTarget;
          const v = values(e);
          void run("email", async () => {
            await api.send("POST", "/account/email", v);
            form.reset();
            return t("settings.emailSent", { email: v.email! });
          });
        }}
      >
        <Labeled label={t("settings.newEmail")}>
          <input name="email" type="email" autoComplete="email" required maxLength={254} placeholder={account.email} className={inputClass} />
        </Labeled>
        <Labeled label={t("settings.confirmPassword")}>
          <input name="password" type="password" autoComplete="current-password" required maxLength={200} className={inputClass} />
        </Labeled>
        <button className={buttonClass()} disabled={!!busy}>{t("settings.sendLink")}</button>
        <Note note={note} />
      </form>
    </Card>
  );
}

function Password({ account, reload, ...app }: Props & { account: Account; reload: () => void }) {
  const { t, api, busy, note, run } = useApp(app);
  return (
    <Card testId="password-card">
      <Title>{t("settings.password")}</Title>
      {!account.hasPassword ? (
        <p className="mt-3 text-sm text-ink-500">{t("settings.noPassword")}</p>
      ) : (
        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            const form = e.currentTarget;
            const v = values(e);
            void run("save", async () => {
              await api.send("POST", "/account/password", v);
              form.reset();
              reload();
              return t("settings.passwordChanged");
            });
          }}
        >
          <Labeled label={t("settings.currentPassword")}>
            <input name="currentPassword" type="password" autoComplete="current-password" required className={inputClass} />
          </Labeled>
          <Labeled label={t("settings.newPassword")}>
            <input name="password" type="password" autoComplete="new-password" required maxLength={200} className={inputClass} />
          </Labeled>
          <button className={buttonClass()} disabled={!!busy}>{t("settings.changePassword")}</button>
          <Note note={note} />
        </form>
      )}
    </Card>
  );
}

/** Connects or disconnects "Continue with Google". Both need the password, like every change of a sign-in method. */
function Google({ account, reload, pageLocale, ...app }: Props & { account: Account; reload: () => void }) {
  const { t, api, busy, note, setNote, run } = useApp(app);
  const connected = account.googleEmail;
  const { messages } = app;

  // Result of the round trip to Google: ?google=connected or ?error=google_<code>.
  useEffect(() => {
    const timer = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const error = params.get("error");
      if (params.get("google") === "connected") setNote({ ok: true, text: t("settings.googleConnected") });
      else if (error?.startsWith("google_")) setNote({ ok: false, text: t(`errors.${error in messages.errors ? error : "generic"}` as never) });
      else return;
      window.history.replaceState(null, "", window.location.pathname);
    }, 0);
    return () => clearTimeout(timer);
  }, [messages, setNote, t]);

  return (
    <Card testId="google-card">
      <Title>{t("settings.google")}</Title>
      <p className="mt-2 text-sm leading-relaxed text-ink-500 [overflow-wrap:anywhere]">{connected ? t("settings.googleOn", { email: connected }) : t("settings.googleOff")}</p>
      {!account.hasPassword ? (
        <p className="mt-2 text-sm leading-relaxed text-ink-500">{t("settings.googleOnly")}</p>
      ) : (
        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            const form = e.currentTarget;
            const { password } = values(e);
            void run("google", async () => {
              if (!connected) {
                const { url } = await api.send<{ url: string }>("POST", "/auth/google/connect", { password, locale: pageLocale });
                window.location.assign(url);
                return;
              }
              await api.send("POST", "/auth/google/disconnect", { password });
              form.reset();
              reload();
              return t("settings.googleDisconnected");
            });
          }}
        >
          <Labeled label={t("settings.confirmPassword")}>
            <input name="password" type="password" autoComplete="current-password" required maxLength={200} className={inputClass} />
          </Labeled>
          {connected ? (
            <button className={buttonClass("secondary")} disabled={!!busy}>{t("settings.googleDisconnect")}</button>
          ) : (
            <button className={`${googleButtonClass} w-full sm:w-auto`} disabled={!!busy}>
              <GoogleMark />
              {t("settings.googleConnect")}
            </button>
          )}
        </form>
      )}
      <div className="mt-3"><Note note={note} /></div>
    </Card>
  );
}

function Sessions({ sessions, reload, ...app }: Props & { sessions: SessionRow[]; reload: () => void }) {
  const { t, api, busy, note, run } = useApp(app);
  return (
    <Card testId="sessions-card">
      <Title>{t("settings.sessions")}</Title>
      <ul className="mt-3 divide-y divide-ink-100">
        {sessions.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <span>
              <span className="font-medium text-ink-900">{device(s.userAgent) || t("settings.unknownDevice")}</span>
              <span className="mt-0.5 block text-xs text-ink-500">{[s.ip, formatDate(s.lastSeenAt, app.dateLocale, "dateTime")].filter(Boolean).join(" · ")}</span>
            </span>
            {s.current ? <Badge tone="go">{t("settings.thisDevice")}</Badge> : (
              <button type="button" disabled={!!busy} className={buttonClass("ghost")} onClick={() => void run("revoke", async () => { await api.send("DELETE", `/account/sessions/${s.id}`); reload(); })}>{t("settings.logoutDevice")}</button>
            )}
          </li>
        ))}
      </ul>
      {sessions.length > 1 && (
        <button type="button" disabled={!!busy} className={`${buttonClass("secondary")} mt-3`} onClick={() => void run("revoke", async () => { await api.send("POST", "/account/sessions/revoke-others"); reload(); })}>
          {t("settings.logoutOthers")}
        </button>
      )}
      <Note note={note} />
    </Card>
  );
}

function WorkspaceCard({ workspace, ...app }: Props & { workspace: Workspace }) {
  const { t, api, busy, note, run } = useApp(app);
  const others = workspace.workspaces.filter((w) => !w.current);
  return (
    <Card testId="workspace-card">
      <Title>{t("settings.workspace")}</Title>
      <form
        className="mt-4 space-y-4"
        onSubmit={(e) => {
          const v = values(e);
          void run("save", async () => {
            await api.send("PATCH", "/workspace", v);
            return t("common.saved");
          });
        }}
      >
        <Labeled label={t("settings.name")}>
          <input name="name" defaultValue={workspace.name} disabled={workspace.role === "MEMBER"} maxLength={120} className={`${inputClass} disabled:bg-ink-50`} />
        </Labeled>
        {workspace.role !== "MEMBER" && <button className={buttonClass()} disabled={!!busy}>{t("common.save")}</button>}
      </form>
      {others.length > 0 && (
        <ul className="mt-5 divide-y divide-ink-100 border-t border-ink-100">
          {others.map((w) => (
            <li key={w.id} className="flex items-center justify-between gap-3 py-3 text-sm">
              <span className="min-w-0 truncate font-medium text-ink-900">{w.name}</span>
              <button type="button" disabled={!!busy} className={buttonClass("secondary")} onClick={() => void run("switch", async () => { await api.send("POST", "/workspace/switch", { workspaceId: w.id }); window.location.reload(); })}>
                {t("settings.switchWorkspace")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3"><Note note={note} /></div>
    </Card>
  );
}

function Team({ workspace, reload, ...app }: Props & { workspace: Workspace; reload: () => void }) {
  const { t, api, busy, note, run } = useApp(app);
  const canManage = workspace.role !== "MEMBER";
  const act = (fn: () => Promise<unknown>) => void run("act", async () => { await fn(); reload(); });
  return (
    <Card testId="team-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Title>{t("settings.team")}</Title>
        <span className="text-xs text-ink-500">{t("settings.teamCount", { count: workspace.members.length + workspace.invitations.length, limit: workspace.memberLimit })}</span>
      </div>
      <ul className="mt-3 divide-y divide-ink-100">
        {workspace.members.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
            <span className="min-w-0">
              <span className="font-medium text-ink-900">{m.name}{m.you && ` (${t("settings.you")})`}</span>
              <span className="mt-0.5 block text-xs text-ink-500 [overflow-wrap:anywhere]">{m.email}</span>
            </span>
            <span className="flex items-center gap-2">
              {workspace.role === "OWNER" && !m.you ? (
                <select aria-label={`${t("settings.role")}: ${m.name}`} value={m.role} disabled={!!busy} onChange={(e) => act(() => api.send("PATCH", `/workspace/members/${m.id}`, { role: e.target.value }))} className="h-9 rounded-lg border border-ink-200 bg-white px-2 text-sm">
                  {(["OWNER", "ADMIN", "MEMBER"] as const).map((r) => <option key={r} value={r}>{t(`dashboard.roles.${r}`)}</option>)}
                </select>
              ) : (
                <Badge>{t(`dashboard.roles.${m.role}`)}</Badge>
              )}
              {workspace.members.length > 1 && (m.you || workspace.role === "OWNER" || (workspace.role === "ADMIN" && m.role === "MEMBER")) && (
                <button
                  type="button"
                  disabled={!!busy}
                  className={buttonClass("ghost")}
                  onClick={() => window.confirm(t("settings.confirmRemove", { name: m.name })) && void run("act", async () => { await api.send("DELETE", `/workspace/members/${m.id}`); if (m.you) window.location.reload(); else reload(); })}
                >
                  {m.you ? t("settings.leave") : t("settings.remove")}
                </button>
              )}
            </span>
          </li>
        ))}
        {workspace.invitations.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
            <span className="min-w-0 text-ink-700 [overflow-wrap:anywhere]">{i.email}</span>
            <span className="flex items-center gap-2">
              <Badge tone="brand">{t("settings.pending")}</Badge>
              <button type="button" disabled={!!busy} className={buttonClass("ghost")} onClick={() => act(() => api.send("DELETE", `/workspace/invitations/${i.id}`))}>{t("settings.cancelInvite")}</button>
            </span>
          </li>
        ))}
      </ul>
      {canManage && (
        <form
          className="mt-4 grid gap-3 border-t border-ink-100 pt-4 sm:grid-cols-[1fr_auto_auto] sm:items-end"
          onSubmit={(e) => {
            const form = e.currentTarget;
            const v = values(e);
            void run("invite", async () => {
              await api.send("POST", "/workspace/invitations", v);
              form.reset();
              reload();
              return t("settings.invited");
            });
          }}
        >
          <Labeled label={t("settings.inviteEmail")}>
            <input name="email" type="email" required maxLength={254} className={inputClass} />
          </Labeled>
          <Labeled label={t("settings.role")}>
            <select name="role" defaultValue="MEMBER" className={inputClass}>
              <option value="MEMBER">{t("dashboard.roles.MEMBER")}</option>
              <option value="ADMIN">{t("dashboard.roles.ADMIN")}</option>
            </select>
          </Labeled>
          <button className={`${buttonClass()} h-11 sm:h-10`} disabled={!!busy}>{t("settings.invite")}</button>
        </form>
      )}
      <div className="mt-3"><Note note={note} /></div>
    </Card>
  );
}

function Danger({ account, loginHref, ...app }: Props & { account: Account }) {
  const { t, api, busy, note, run } = useApp(app);
  const [open, setOpen] = useState(false);
  return (
    <Card testId="danger-card">
      <Title>{t("settings.danger")}</Title>
      <p className="mt-2 text-sm leading-relaxed text-ink-500">{t("settings.dangerBody")}</p>
      {!open ? (
        <button type="button" className={`${buttonClass("secondary")} mt-4`} onClick={() => setOpen(true)}>{t("settings.danger")}</button>
      ) : (
        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            const v = values(e);
            void run("delete", async () => {
              await api.send("POST", "/account/delete", v);
              window.location.assign(loginHref);
            });
          }}
        >
          <Labeled label={account.hasPassword ? t("settings.confirmPassword") : t("settings.confirmEmail")}>
            <input name="confirm" type={account.hasPassword ? "password" : "email"} autoComplete="off" required className={inputClass} />
          </Labeled>
          <div className="flex flex-wrap gap-2">
            <button disabled={!!busy} className="inline-flex h-9 items-center rounded-lg bg-red-700 px-4 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-60">{t("settings.deleteAccount")}</button>
            <button type="button" className={buttonClass("ghost")} onClick={() => setOpen(false)}>{t("common.cancel")}</button>
          </div>
          <Note note={note} />
        </form>
      )}
    </Card>
  );
}
