"use client";

import { useEffect, useState } from "react";
import { buttonClass } from "@/components/ui/primitives";
import { Note, useApp, type AppProps } from "./shared";

/** E-mail confirmation reminder and pending team invitations. */
export function DashboardBanners({ email, emailVerified, ...app }: AppProps & { email: string; emailVerified: boolean }) {
  const { t, api, busy, note, run } = useApp(app);
  const [canSend, setCanSend] = useState(false);
  const [invites, setInvites] = useState<Array<{ id: string; workspace: string }>>([]);
  useEffect(() => {
    let active = true;
    if (emailVerified) api.get<Array<{ id: string; workspace: string }>>("/invitations").then((r) => active && setInvites(r), () => undefined);
    else api.get<{ emailEnabled: boolean }>("/account").then((a) => active && setCanSend(a.emailEnabled), () => undefined);
    return () => {
      active = false;
    };
  }, [api, emailVerified]);
  if (!canSend && !invites.length) return null;
  return (
    <div className="mt-6 space-y-3">
      {canSend && (
        <div className="rounded-xl border border-brand-100 bg-brand-50 p-4">
          <p className="text-sm font-semibold text-ink-950">{t("dashboard.verifyTitle")}</p>
          <p className="mt-1 text-sm text-ink-700 [overflow-wrap:anywhere]">{t("dashboard.verifyBody", { email })}</p>
          <button type="button" disabled={!!busy} className={`${buttonClass("secondary")} mt-3`} onClick={() => void run("send", async () => { await api.send("POST", "/account/verify-email"); return t("dashboard.verifySent"); })}>
            {t("dashboard.verifyResend")}
          </button>
        </div>
      )}
      {invites.map((i) => (
        <div key={i.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-100 bg-brand-50 p-4 text-sm text-ink-900">
          {t("dashboard.inviteText", { workspace: i.workspace })}
          <button type="button" disabled={!!busy} className={buttonClass()} onClick={() => void run(i.id, async () => { await api.send("POST", `/invitations/${i.id}/accept`); window.location.reload(); })}>{t("dashboard.inviteAccept")}</button>
        </div>
      ))}
      <Note note={note} />
    </div>
  );
}
