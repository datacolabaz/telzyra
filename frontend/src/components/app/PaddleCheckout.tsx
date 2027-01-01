"use client";

import { useState } from "react";
import Script from "next/script";

interface PaddleJs {
  Environment: { set(env: "sandbox"): void };
  Initialize(opts: { token: string; eventCallback?: (e: { name?: string }) => void }): void;
}

/**
 * Landing page of Paddle payment links (/pay?_ptxn=…): Paddle.js opens the checkout for the
 * transaction in the URL by itself. Card data goes only to Paddle. The client token is public.
 */
export function PaddleCheckout({ token, sandbox, returnTo, labels }: { token: string; sandbox: boolean; returnTo: string; labels: { opening: string; failed: string } }) {
  const [failed, setFailed] = useState(!token);
  return (
    <>
      <p role={failed ? "alert" : "status"} className="text-sm text-ink-700">{failed ? labels.failed : labels.opening}</p>
      {token && (
        <Script
          src="https://cdn.paddle.com/paddle/v2/paddle.js"
          onError={() => setFailed(true)}
          onReady={() => {
            const paddle = (window as unknown as { Paddle?: PaddleJs }).Paddle;
            if (!paddle || !new URLSearchParams(window.location.search).get("_ptxn")) return setFailed(true);
            if (sandbox) paddle.Environment.set("sandbox");
            paddle.Initialize({
              token,
              eventCallback: (e) => {
                if (e.name === "checkout.completed" || e.name === "checkout.closed") window.location.assign(returnTo);
                if (e.name === "checkout.error") setFailed(true);
              },
            });
          }}
        />
      )}
    </>
  );
}
