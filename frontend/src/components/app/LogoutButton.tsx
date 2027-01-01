"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";

/** Ends the session at the API (CSRF-protected), then returns to the login page. */
export function LogoutButton({ apiUrl, csrfToken, redirectTo, label, errorLabel }: { apiUrl: string; csrfToken: string; redirectTo: string; label: string; errorLabel: string }) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div>
      <button
        type="button"
        disabled={pending}
        className={buttonClass("secondary")}
        onClick={async () => {
          setPending(true);
          setFailed(false);
          try {
            const res = await fetch(`${apiUrl}/v1/auth/logout`, { method: "POST", credentials: "include", headers: { "x-csrf-token": csrfToken } });
            // 401: the session had already ended. Anything else means it is still active, so say so.
            if (!res.ok && res.status !== 401) throw new Error(`logout failed: ${res.status}`);
            window.location.assign(redirectTo);
          } catch {
            setFailed(true);
            setPending(false);
          }
        }}
      >
        <LogOut className="size-4" aria-hidden />
        {label}
      </button>
      {failed && <p role="alert" className="mt-2 max-w-60 text-xs text-red-600">{errorLabel}</p>}
    </div>
  );
}
