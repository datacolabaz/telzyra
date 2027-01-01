"use client";

import { formatDate } from "@/i18n/format";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { Badge, buttonClass, Card } from "@/components/ui/primitives";
import { createApi } from "@/lib/api/client";
import { Loading, Note, useApp, useLoad, type AppProps } from "./shared";

interface Item {
  id: string;
  type: string;
  data: Record<string, string | number>;
  readAt: string | null;
  createdAt: string;
}

export function NotificationsView({ hrefs, ...app }: AppProps & { hrefs: { workflows: string; integrations: string; billing: string; settings: string } }) {
  const { t, api, busy, note, run, errorText } = useApp(app);
  const [load] = useState(() => () => api.get<{ items: Item[]; unread: number }>("/notifications"));
  const { data, error, reload } = useLoad(load);
  if (!data) return error ? <Note note={{ ok: false, text: errorText(error) }} /> : <Loading />;
  const link = (i: Item) => (i.type === "workflow.failed" || i.type === "trigger.failed" ? `${hrefs.workflows}?id=${i.data.workflowId}` : i.type.startsWith("connection") ? hrefs.integrations : i.type.startsWith("member") ? hrefs.settings : hrefs.billing);
  return (
    <Card>
      {data.unread > 0 && (
        <button type="button" disabled={!!busy} className={`${buttonClass("secondary")} mb-3`} onClick={() => void run("read", async () => { await api.send("POST", "/notifications/read"); window.dispatchEvent(new Event(READ)); reload(); })}>
          {t("notifications.markRead")}
        </button>
      )}
      <Note note={note} />
      {data.items.length === 0 ? <p className="text-sm text-ink-500">{t("notifications.empty")}</p> : (
        <ul className="divide-y divide-ink-100">
          {data.items.filter((i) => i.type in app.messages.notifications.types).map((i) => (
            <li key={i.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
              <Link href={link(i)} className={`min-w-0 [overflow-wrap:anywhere] hover:underline ${i.readAt ? "text-ink-500" : "font-medium text-ink-950"}`}>
                {t(`notifications.types.${i.type}` as never, i.data)} {!i.readAt && <Badge tone="brand">{t("notifications.new")}</Badge>}
              </Link>
              <span className="text-xs text-ink-500">{formatDate(i.createdAt, app.dateLocale, "dateTime")}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const READ = "telzyra:notifications-read";

/** Bell with the number of unread notifications. Checked when a page opens and when the tab is shown again. */
export function NotificationBell({ apiUrl, href, label }: { apiUrl: string; href: string; label: string }) {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let active = true;
    let last = 0;
    const check = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 60_000) return;
      last = Date.now();
      createApi(apiUrl, "").get<{ unread: number }>("/notifications/unread").then((r) => active && setUnread(r.unread), () => undefined);
    };
    const clear = () => setUnread(0);
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener(READ, clear);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener(READ, clear);
    };
  }, [apiUrl]);
  return (
    <Link href={href} aria-label={unread ? `${label}: ${unread}` : label} className="relative inline-flex size-10 items-center justify-center rounded-lg text-ink-700 hover:bg-ink-50 hover:text-ink-950">
      <Bell className="size-5" aria-hidden />
      {unread > 0 && <span className="absolute right-1 top-1 min-w-4 rounded-full bg-brand-600 px-1 text-center text-[10px] font-semibold leading-4 text-white" aria-hidden>{unread > 9 ? "9+" : unread}</span>}
    </Link>
  );
}
